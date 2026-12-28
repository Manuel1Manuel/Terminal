// Gemeinsame Regelhilfen für Browser und Cloudflare Worker. chess.js ist die einzige Regelquelle.
import { Chess } from 'chess.js';

export const FIGURENWERT = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export const gegner = (farbe) => (farbe === 'w' ? 'b' : 'w');
export const siegFuer = (farbe) => (farbe === 'w' ? '1-0' : '0-1');
export const istUci = (s) => typeof s === 'string' && UCI.test(s);
export const alsUci = (zug) => zug.from + zug.to + (zug.promotion || '');

/** Führt einen UCI-Zug aus. Liefert den ausführlichen Zug oder null, wenn er unzulässig ist. */
export function zieheUci(chess, uci) {
  if (!istUci(uci)) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const umwandlung = uci[4];
  // Streng: fehlendes oder überzähliges Umwandlungszeichen ist ungültig.
  const passt = chess
    .moves({ square: from, verbose: true })
    .some((z) => z.to === to && (z.promotion || undefined) === umwandlung);
  if (!passt) return null;
  return chess.move({ from, to, promotion: umwandlung });
}

/** Partieende durch die Stellung selbst: { ergebnis, grund } oder null. */
export function endeDurchStellung(chess) {
  if (chess.isCheckmate()) return { ergebnis: siegFuer(gegner(chess.turn())), grund: 'matt' };
  if (chess.isStalemate()) return { ergebnis: '1/2-1/2', grund: 'patt' };
  if (chess.isInsufficientMaterial()) return { ergebnis: '1/2-1/2', grund: 'material' };
  if (chess.isThreefoldRepetition()) return { ergebnis: '1/2-1/2', grund: 'dreifach' };
  if (chess.isDrawByFiftyMoves()) return { ergebnis: '1/2-1/2', grund: 'fuenfzig' };
  return null;
}

/** Kann `farbe` mit ihrem Material überhaupt noch mattsetzen (auch mit Hilfe des Gegners)? */
export function kannMattsetzen(chess, farbe) {
  const eigene = [];
  const fremde = [];
  const laeufer = [];
  for (const reihe of chess.board()) {
    for (const feld of reihe) {
      if (!feld || feld.type === 'k') continue;
      (feld.color === farbe ? eigene : fremde).push(feld.type);
      if (feld.type === 'b') laeufer.push(chess.squareColor(feld.square));
    }
  }
  if (eigene.length === 0) return false;
  if (eigene.some((t) => t === 'p' || t === 'r' || t === 'q')) return true;
  if (eigene.includes('n')) return eigene.length > 1 || fremde.some((t) => t !== 'q');
  const gleichfarbig = laeufer.every((f) => f === laeufer[0]);
  return !gleichfarbig || fremde.includes('p') || fremde.includes('n');
}

/** Ergebnis, wenn `verlierer` Zeit überschreitet ('zeit') oder verschwindet ('abwesend'). */
export function endeDurchAusfall(chess, verlierer, grund) {
  const sieger = gegner(verlierer);
  return kannMattsetzen(chess, sieger)
    ? { ergebnis: siegFuer(sieger), grund }
    : { ergebnis: '1/2-1/2', grund: `${grund}-material` };
}

const GRUND = {
  matt: 'Schachmatt',
  patt: 'Patt',
  material: 'Ungenügendes Material',
  dreifach: 'Dreifache Stellungswiederholung',
  fuenfzig: '50-Züge-Regel',
  laenge: 'Maximale Partielänge erreicht',
  zeit: 'Zeitüberschreitung',
  'zeit-material': 'Zeit abgelaufen, aber kein Mattmaterial beim Gegner',
  aufgabe: 'Aufgabe',
  einigung: 'Remis durch Einigung',
  abwesend: 'Partie verlassen',
  'abwesend-material': 'Partie verlassen, aber kein Mattmaterial beim Gegner',
  abbruch: 'Partie abgebrochen',
};

/** Deutscher Text zum Partieende, z. B. "Schachmatt – Weiß gewinnt". */
export function grundText(grund, ergebnis) {
  let text = GRUND[grund] || 'Partie beendet';
  const sieger = ergebnis === '1-0' ? 'Weiß' : ergebnis === '0-1' ? 'Schwarz' : null;
  if (!sieger) return text;
  const verlierer = sieger === 'Weiß' ? 'Schwarz' : 'Weiß';
  if (grund === 'aufgabe') text = `${verlierer} gibt auf`;
  if (grund === 'abwesend') text = `${verlierer} hat die Partie verlassen`;
  return `${text} – ${sieger} gewinnt`;
}

/** 'sieg' | 'niederlage' | 'remis' | null aus Sicht von `farbe`. */
export function meinErgebnis(ergebnis, farbe) {
  if (!farbe || !ergebnis || ergebnis === '*') return null;
  if (ergebnis === '1/2-1/2') return 'remis';
  return ergebnis === siegFuer(farbe) ? 'sieg' : 'niederlage';
}

/** Geschlagene Figuren nach Figurenfarbe: `w` enthält die verlorenen weißen Figuren. */
export function geschlagene(zuege) {
  const liste = { w: [], b: [] };
  for (const z of zuege) if (z.captured) liste[gegner(z.color)].push(z.captured);
  for (const f of ['w', 'b']) liste[f].sort((a, b) => FIGURENWERT[b] - FIGURENWERT[a] || a.localeCompare(b));
  return liste;
}

/** Materialvorteil von Weiß in Bauerneinheiten, direkt aus der FEN (berücksichtigt Umwandlungen). */
export function materialVorteil(fen) {
  let summe = 0;
  for (const c of fen.split(' ')[0]) {
    const wert = FIGURENWERT[c.toLowerCase()];
    if (wert) summe += c === c.toLowerCase() ? -wert : wert;
  }
  return summe;
}

/** Feld des Königs, der in der Stellung im Schach steht, sonst null. */
export function schachFeld(fen) {
  const chess = new Chess(fen);
  return chess.inCheck() ? chess.findPiece({ type: 'k', color: chess.turn() })[0] : null;
}

/**
 * Mögliche Vorauszüge: alles, was die Figur geometrisch könnte. Blockaden zählen nicht,
 * weil der Gegner vorher noch zieht; geprüft wird erst bei der Ausführung.
 */
export function vorauszuege(chess, feld) {
  const figur = chess.get(feld);
  if (!figur) return [];
  const d = feld.charCodeAt(0) - 97;
  const r = Number(feld[1]) - 1;
  const ziele = [];
  const nimm = (dd, rr) => {
    if (dd >= 0 && dd < 8 && rr >= 0 && rr < 8) ziele.push(String.fromCharCode(97 + dd) + (rr + 1));
  };
  const strahlen = (richtungen) => {
    for (const [x, y] of richtungen) for (let n = 1; n < 8; n++) nimm(d + x * n, r + y * n);
  };
  const gerade = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const schraeg = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  switch (figur.type) {
    case 'p': {
      const v = figur.color === 'w' ? 1 : -1;
      nimm(d, r + v);
      if (r === (figur.color === 'w' ? 1 : 6)) nimm(d, r + 2 * v);
      nimm(d - 1, r + v);
      nimm(d + 1, r + v);
      break;
    }
    case 'n':
      for (const [x, y] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) nimm(d + x, r + y);
      break;
    case 'b': strahlen(schraeg); break;
    case 'r': strahlen(gerade); break;
    case 'q': strahlen([...gerade, ...schraeg]); break;
    default: {
      for (const [x, y] of [...gerade, ...schraeg]) nimm(d + x, r + y);
      const rechte = chess.getCastlingRights(figur.color);
      if (rechte.k) nimm(d + 2, r);
      if (rechte.q) nimm(d - 2, r);
    }
  }
  return ziele.map((to) => {
    const umwandlung = figur.type === 'p' && (to[1] === '8' || to[1] === '1');
    return { from: feld, to, color: figur.color, piece: figur.type, flags: umwandlung ? 'np' : 'n', ...(umwandlung && { promotion: 'q' }) };
  });
}

/** PGN mit vollständigem Kopf. */
export function pgnText({ zuege, weiss, schwarz, ergebnis, grund, zeit, anlass, ort, datum = new Date() }) {
  const chess = new Chess();
  const rein = (s) => String(s ?? '?').replace(/["\\[\]\r\n]/g, ' ').trim() || '?';
  const zwei = (n) => String(n).padStart(2, '0');
  chess.setHeader('Event', rein(anlass || 'Freie Partie'));
  chess.setHeader('Site', rein(ort || 'Schach online'));
  chess.setHeader('Date', `${datum.getFullYear()}.${zwei(datum.getMonth() + 1)}.${zwei(datum.getDate())}`);
  chess.setHeader('Round', '-');
  chess.setHeader('White', rein(weiss));
  chess.setHeader('Black', rein(schwarz));
  chess.setHeader('Result', ergebnis || '*');
  chess.setHeader('TimeControl', zeit ? `${Math.round(zeit.baseMs / 1000)}+${Math.round(zeit.incMs / 1000)}` : '-');
  if (grund) chess.setHeader('Termination', rein(grundText(grund, ergebnis)));
  for (const uci of zuege) if (!zieheUci(chess, uci)) break;
  return chess.pgn({ maxWidth: 80 });
}
