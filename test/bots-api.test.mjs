import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { Chess } from 'chess.js';
import { BOTS, createBot, createAnalyzer, planTime } from '../public/js/bots/bots.js';
import { PERSONAS } from '../public/js/bots/personas.js';
import { thinkBot, drain } from '../public/js/bots/brain.js';
import { loadBook } from '../public/js/bots/book.js';

const play = (c, u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const isLegal = (fen, u) => { try { play(new Chess(fen), u); return true; } catch { return false; } };

// Browser-Worker mit worker_threads nachbilden, damit auch der Worker-Weg in Node geprueft wird
const live = new Set();
class ShimWorker {
  constructor(url) {
    ShimWorker.count++;
    const boot = `import { parentPort } from 'node:worker_threads';
      globalThis.self = { postMessage: (m) => parentPort.postMessage(m), onmessage: null };
      await import(${JSON.stringify(ShimWorker.breakNext-- > 0 ? 'data:text/javascript,throw new Error("kaputt")' : String(url))});
      parentPort.on('message', (data) => self.onmessage({ data }));`;
    this.w = new NodeWorker(new URL('data:text/javascript,' + encodeURIComponent(boot)));
    live.add(this.w);
    this.w.on('message', (data) => this.onmessage && this.onmessage({ data }));
    this.w.on('error', (e) => this.onerror && this.onerror({ message: e.message }));
  }
  postMessage(m) { this.w.postMessage(m); }
  terminate() { live.delete(this.w); this.w.terminate(); }
}
ShimWorker.count = 0; ShimWorker.breakNext = 0;
test.afterEach(() => { delete globalThis.Worker; for (const w of live) w.terminate(); live.clear(); });

test('Bot-Liste entspricht dem Vertrag', () => {
  assert.ok(BOTS.length >= 7);
  assert.equal(new Set(BOTS.map((b) => b.id)).size, BOTS.length);
  BOTS.forEach((b, i) => {
    for (const k of ['id', 'name', 'beschreibung', 'stil']) assert.equal(typeof b[k], 'string');
    if (i) assert.ok(b.elo > BOTS[i - 1].elo);
  });
  assert.throws(() => createBot('gibtsnicht'));
});

test('Eroeffnungsbuch ist fehlerfrei', () => {
  const b = loadBook();
  assert.ok(b.lines > 50 && b.positions > 400);
});

test('Alle Bots spielen ganze Partien mit legalen Zuegen', () => {
  for (let i = 0; i < PERSONAS.length; i++) {
    const a = PERSONAS[i].id, b = PERSONAS[(i + 3) % PERSONAS.length].id, c = new Chess(), moves = [];
    while (!c.isGameOver() && moves.length < 100) {
      const r = drain(thinkBot(c.turn() === 'w' ? a : b, { fen: c.fen(), moves }, { softMs: 15, hardMs: 30 }));
      assert.ok(isLegal(c.fen(), r.uci), `${a}/${b} ${r.uci} in ${c.fen()}`);
      play(c, r.uci); moves.push(r.uci);
    }
  }
});

test('Bots finden Matt in 1 und nehmen haengende Figuren entsprechend ihrem Niveau', () => {
  const rate = (id, fen, ok, n = 40) => { let k = 0; for (let i = 0; i < n; i++) if (ok(drain(thinkBot(id, { fen }, { softMs: 30, hardMs: 60 })).uci)) k++; return k / n; };
  const mate = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30';
  assert.ok(rate('emil', mate, (u) => u === 'd1d8') > 0.3);
  assert.equal(rate('anton', mate, (u) => u === 'd1d8'), 1);
  const queen = 'rnb1kbnr/ppp1pppp/8/3q4/8/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 3';
  assert.ok(rate('emil', queen, (u) => u === 'c3d5') > 0.6);
  assert.ok(rate('jonas', queen, (u) => u === 'c3d5') > 0.85);
  assert.equal(rate('viktor', queen, (u) => u === 'c3d5', 8), 1);
});

test('Zeitplanung: natuerlich ohne Druck, schnell bei knapper Uhr', () => {
  for (const p of PERSONAS) for (let i = 0; i < 200; i++) {
    const a = planTime(p, { fen: 'x w', moves: [] });
    assert.ok(a.showMs >= 400 && a.showMs <= 3000 && a.hardMs <= 3000);
    const b = planTime(p, { fen: 'x w', moves: [], wtime: 3000, btime: 60000, winc: 0, binc: 0 });
    assert.ok(b.showMs <= 100 && b.hardMs <= 130, JSON.stringify(b));
    const c = planTime(p, { fen: 'x b - -', moves: [], wtime: 1, btime: 300000, winc: 0, binc: 0 });
    assert.ok(c.showMs >= 400);
  }
});

test('getMove ohne Worker (Notbetrieb) und bei widerspruechlicher Geschichte', async () => {
  const bot = createBot('jonas');
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const r = await bot.getMove({ fen, moves: ['a2a4', 'quatsch'], wtime: 2000, btime: 2000, winc: 0, binc: 0 });
  assert.ok(isLegal(fen, r.uci));
  for (const k of ['uci', 'evalCp', 'depth', 'pv']) assert.ok(k in r);
  await assert.rejects(bot.getMove({ fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', moves: [] }));
  bot.dispose();
  await assert.rejects(bot.getMove({ fen }));
});

test('Worker: Zug, schneller Abbruch, Weiterarbeit, Neustart nach Fehler', async () => {
  globalThis.Worker = ShimWorker;
  const bot = createBot('theodora');
  const fen = 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10';
  const p = bot.getMove({ fen, moves: [] });
  await new Promise((r) => setTimeout(r, 250));
  let t = performance.now();
  bot.stop();
  const a = await p;
  assert.ok(performance.now() - t < 60, 'stop() wirkt sofort');
  assert.equal(a.aborted, true);
  assert.ok(isLegal(fen, a.uci));
  t = performance.now();
  const b = await bot.getMove({ fen, moves: [], wtime: 9000, btime: 9000, winc: 0, binc: 0 });
  assert.ok(isLegal(fen, b.uci) && !b.aborted && b.depth >= 3);
  assert.ok(performance.now() - t < 2000);
  // Ein neuer Auftrag loest den alten ab
  const old = bot.getMove({ fen, moves: [] });
  const neu = bot.getMove({ fen, moves: [], wtime: 5000, btime: 5000, winc: 0, binc: 0 });
  assert.equal((await old).aborted, true);
  assert.ok(isLegal(fen, (await neu).uci));
  bot.dispose();
  // Erster Worker stuerzt ab: der zweite uebernimmt
  ShimWorker.breakNext = 1;
  const before = ShimWorker.count, bot2 = createBot('emil');
  const c = await bot2.getMove({ fen, moves: [], wtime: 60000, btime: 60000, winc: 0, binc: 0 });
  assert.ok(isLegal(fen, c.uci));
  assert.equal(ShimWorker.count - before, 2);
  bot2.dispose();
  // Kein Worker startet je: Notbetrieb liefert trotzdem
  ShimWorker.breakNext = 5;
  const bot3 = createBot('clara');
  assert.ok(isLegal(fen, (await bot3.getMove({ fen, moves: [], wtime: 60000, btime: 60000 })).uci));
  bot3.dispose();
  ShimWorker.breakNext = 0;
});

test('Analyse: Sicht von Weiss, Matt, Spielende, Abbruch', async () => {
  globalThis.Worker = ShimWorker;
  const an = createAnalyzer();
  const up = await an.analyse({ fen: 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1', movetimeMs: 100 });
  assert.ok(up.evalCp > 500);
  assert.equal((await an.analyse({ fen: '6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1', depth: 5 })).mate, 1);
  const bm = await an.analyse({ fen: 'k3r3/8/8/8/8/8/5PPP/6K1 b - - 0 1', depth: 5 });
  assert.equal(bm.mate, -1); assert.equal(bm.bestUci, 'e8e1'); assert.ok(bm.evalCp < -9000);
  const over = await an.analyse({ fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', depth: 5 });
  assert.deepEqual([over.bestUci, over.mate, over.evalCp], [null, 0, -10000]);
  const slow = an.analyse({ fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', movetimeMs: 5000 });
  await new Promise((r) => setTimeout(r, 300));
  const t = performance.now();
  an.stop();
  const s = await slow;
  assert.ok(performance.now() - t < 60 && s.aborted && s.bestUci);
  an.dispose();
});
