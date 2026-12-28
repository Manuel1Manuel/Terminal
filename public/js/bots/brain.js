// Zugwahl der Bots: verbindet Engine, Eroeffnungsbuch und Persoenlichkeit. Ohne DOM, laeuft im Worker und in Node.
// Alle Rechenfunktionen sind Generatoren: nach jeder Iteration geben sie kurz die Kontrolle ab, damit
// der Worker Nachrichten (Abbruch) lesen kann.
import * as E from './engine.js';
import { loadBook, bookMove } from './book.js';
import { personaById } from './personas.js';

let lastOwner = null, lastPlies = -1;

function prepare(req, owner, persona) {
  loadBook();
  const withHistory = E.setGame(req);
  const plies = Array.isArray(req.moves) ? req.moves.length : 0;
  // neue Partie oder anderer Bewertungsstil: alte Tabellenwerte waeren falsch
  if (owner !== lastOwner || plies < lastPlies || (persona && persona.noise)) E.clearTables();
  lastOwner = owner; lastPlies = plies;
  if (persona && persona.eval) {
    const us = E.turn() === 'w' ? 0 : 1, attack = [100, 100];
    attack[us] = persona.eval.own; attack[us ^ 1] = persona.eval.opp;
    E.setStyle({ attack, mobility: persona.eval.mobility, structure: persona.eval.structure, noise: persona.noise || 0, seed: (Math.random() * 1e9) | 0 });
  } else E.setStyle();
  return withHistory;
}

/** Wert der Seite am Zug in die Sicht von Weiss umrechnen; Matt wird als +-(10000 - Zuege) ausgedrueckt. */
function whiteView(score, turn) {
  const s = turn === 'w' ? 1 : -1, m = E.scoreToMate(score);
  if (m === null) return { evalCp: s * score || 0, mate: null };
  return { evalCp: s * (m > 0 ? 10000 - m : -10000 - m), mate: s * m || 0 };
}

function mateInOne(legal) {
  for (const u of legal) {
    const undo = E.tryUci(u);
    const mate = E.inCheck() && E.legalMoves().length === 0;
    undo();
    if (mate) return u;
  }
  return null;
}

function styleBonus(f, p, ctx) {
  const b = p.bonus || {};
  let v = 0;
  if (f.check && b.check) v += b.check;
  if (f.capture && b.capture) v += b.capture;
  if (f.castle && b.castle) v += b.castle;
  if (b.toward && f.piece !== 6) v += b.toward * f.towardsKing;
  if (b.center) v += b.center * f.center;
  if (b.queen && f.piece === 5) v += b.queen;
  if (b.pawnPush && f.piece === 1 && f.forward === 2) v += b.pawnPush;
  if (b.trade && f.capture && f.capture >= f.piece - 1 && ctx.best > 80) v += b.trade;
  if (b.sacrifice && f.see <= -80 && f.see >= -350 && ctx.ply < 40) v += b.sacrifice;
  // schwache Spieler ziehen den Koenig nicht grundlos heraus und wiederholen keine Turmzuege
  if (p.temp >= 20 && ctx.ply < 30) {
    if (f.piece === 6 && !f.castle && !ctx.inCheck) v -= 40;
    if (f.piece === 4 && !f.capture) v -= 14;
    if ((f.piece === 2 || f.piece === 3) && f.fromRank === 0) v += 14;
    if ((f.piece === 2 || f.piece === 3) && f.toRank === 0) v -= 40;
    if (f.piece === 1 && (ctx.uci[0] === 'a' || ctx.uci[0] === 'h') && !f.capture) v -= 8;
  }
  return v;
}

/** Uebersieht der Bot diesen eigenen Zug? Auffaelliges (Zurueckschlagen, kurze Wege) sieht er fast immer. */
function missesOwn(c, p, lastTo) {
  if (!p.miss) return false;
  const u = c.uci, f = c.features;
  const df = Math.abs(u.charCodeAt(0) - u.charCodeAt(2)), dr = Math.abs(u.charCodeAt(1) - u.charCodeAt(3));
  let q = p.miss;
  if (f.piece === 3 || f.piece === 5) q *= df === dr && df >= 4 ? 1.8 : 1;
  if (f.forward < 0 && f.piece > 1) q *= 1.3;
  if (f.capture) q *= Math.max(df, dr) <= 2 ? 0.35 : 0.6;
  if (f.capture === 5) q *= 0.4;
  if (lastTo && u.slice(2, 4) === lastTo) q *= 0.25;
  return Math.random() < q;
}

function pick(list, p, ctx) {
  let seen = list.filter((c) => !missesOwn(c, p, ctx.lastTo));
  if (!seen.length) seen = list.slice(0, 1);
  const best = seen[0].score;
  if (best >= E.MATE_BOUND) return { choice: seen[0], close: 1 };
  ctx.best = best;
  let cand = seen.filter((c) => c.score >= best - p.window);
  const val = cand.map((c) => { ctx.uci = c.uci; return c.score + styleBonus(c.features, p, ctx); });
  const top = Math.max(...val);
  const w = val.map((v) => Math.exp((v - top) / p.temp));
  let r = Math.random() * w.reduce((a, b) => a + b, 0), choice = cand[0];
  for (let i = 0; i < cand.length; i++) { r -= w[i]; if (r <= 0) { choice = cand[i]; break; } }
  return { choice, close: w.filter((x) => x > 0.3).length };
}

/**
 * Zug eines Bots waehlen.
 * req: { fen, moves, startFen }, limits: { softMs, hardMs }
 * Liefert zwischendurch { uci } (bester Stand) und am Ende { uci, evalCp, mate, depth, pv, close, quelle }.
 */
export function* thinkBot(botId, req, limits) {
  const p = personaById(botId);
  if (!p) throw new Error('Unbekannter Bot: ' + botId);
  prepare(req, 'bot:' + botId, p);
  const turn = E.turn(), legal = E.legalMoves();
  if (!legal.length) return { uci: null, evalCp: 0, mate: null, depth: 0, pv: [], close: 0, quelle: 'ende' };
  const plies = Array.isArray(req.moves) ? req.moves.length : 0;
  if (plies < p.book[0] && Math.random() < p.book[1]) {
    const u = bookMove(Math.random, p.taste);
    if (u) return { uci: u, evalCp: whiteView(E.staticEval(), turn).evalCp, mate: null, depth: 0, pv: [u], close: 1, quelle: 'buch' };
  }
  if (legal.length === 1) return { uci: legal[0], evalCp: whiteView(E.staticEval(), turn).evalCp, mate: null, depth: 0, pv: [legal[0]], close: 0, quelle: 'einzig' };

  if (p.full) {
    const s = E.startSearch({ softMs: limits.softMs, hardMs: limits.hardMs, depth: limits.depth });
    let last = null, r;
    while ((r = s.next())) { last = r; yield { uci: r.uci }; }
    return { uci: last.uci, ...whiteView(last.score, turn), depth: last.depth, pv: last.pv, close: 2, quelle: 'suche', nodes: last.nodes, ms: last.ms };
  }

  const m1 = mateInOne(legal);
  if (m1 && Math.random() < p.mate1) return { uci: m1, ...whiteView(E.MATE - 1, turn), depth: 1, pv: [m1], close: 1, quelle: 'matt' };

  let depth = p.depth[0] + Math.floor(Math.random() * (p.depth[1] - p.depth[0] + 1));
  const ph = E.gamePhase();
  if (depth >= 2 && ph <= 8) depth++;
  if (depth >= 3 && ph <= 3) depth++;
  const seed = (Math.random() * 0x7FFFFFFF) | 0;
  const s = E.startCandidates({
    depth, qMax: p.qMax, blind: p.blind, seed, hardMs: limits.hardMs,
    windowCp: p.window + (p.miss > 0.05 ? 260 : 40),
  });
  let r;
  while ((r = s.next())) yield { uci: s.result().list[0].uci };
  const res = s.result();
  let list = res.list;
  if (m1 && list.length > 1) list = list.filter((c) => c.uci !== m1);   // das Matt wurde uebersehen
  const lastTo = plies ? req.moves[plies - 1].slice(2, 4) : null;
  const { choice, close } = pick(list, p, { ply: plies || 20, lastTo, inCheck: E.inCheck(), best: 0, uci: '' });
  return { uci: choice.uci, ...whiteView(choice.score, turn), depth: res.depth, pv: choice.pv, close, quelle: 'suche', nodes: res.nodes, ms: res.ms };
}

/** Stellung mit voller Staerke analysieren. req: { fen, moves?, startFen?, depth?, movetimeMs? } */
export function* thinkAnalyse(req) {
  prepare(req, 'analyse', null);
  const turn = E.turn(), status = E.gameStatus();
  if (status === 'matt') return { bestUci: null, evalCp: turn === 'w' ? -10000 : 10000, mate: 0, depth: 0, pv: [] };
  if (status === 'patt' || status === 'material') return { bestUci: null, evalCp: 0, mate: null, depth: 0, pv: [] };
  const depth = req.depth > 0 ? req.depth : undefined;
  const hardMs = req.movetimeMs > 0 ? req.movetimeMs : depth ? 20000 : 800;
  const s = E.startSearch({ depth, hardMs });
  let last = null, r;
  const shape = (x) => ({ bestUci: x.uci, ...whiteView(x.score, turn), depth: x.depth, pv: x.pv });
  while ((r = s.next())) { last = r; yield shape(r); }
  return { ...shape(last), nodes: last.nodes, ms: last.ms };
}

/** Generator ohne Pausen zu Ende rechnen. */
export function drain(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

/** Notfallzug: billig, aber legal und nicht voellig unvernuenftig. null, wenn es keinen legalen Zug gibt. */
export function emergencyMove(req) {
  E.setGame(req);
  const legal = E.legalMoves();
  if (!legal.length) return null;
  const m1 = mateInOne(legal);
  if (m1) return m1;
  let best = legal[0], bestV = -Infinity;
  for (const u of legal) {
    const v = E.seeUci(u) + Math.random() * 20 + (u[4] === 'q' ? 50 : 0);
    if (v > bestV) { bestV = v; best = u; }
  }
  lastOwner = null;
  return best;
}
