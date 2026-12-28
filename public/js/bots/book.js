// Kleines eigenes Eroeffnungsbuch: gaengige Hauptvarianten als Zugfolgen in englischer Kurznotation.
// Jede Zeile: [Gewicht, Merkmale, Zugfolge]. Merkmale steuern, welche Bots die Variante bevorzugen:
//   s = solide, a = angriffslustig/scharf, g = Gambit, p = positionell
import { setFen, START_FEN, legalMoves, pieceAt, playUci, positionKey } from './engine.js';

const LINES = [
  // Offene Spiele
  [10, 'sp', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3'],
  [6, 'sp', 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8'],
  [4, 'p', 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5'],
  [8, 's', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O a6 a4 Ba7'],
  [6, 's', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6'],
  [4, 'a', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6 Nf3 e4'],
  [5, 'ag', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O Nge7'],
  [4, 'ag', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Be7 d4 Na5 Nxe5 Nxc4 Nxc4 d5'],
  [6, 'a', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4'],
  [5, 'a', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4'],
  [4, 'ag', 'e4 e5 Nf3 Nc6 d4 exd4 Bc4 Nf6 e5 d5 Bb5 Ne4 Nxd4 Bd7'],
  [4, 'ag', 'e4 e5 Nf3 Nc6 d4 exd4 c3 dxc3 Nxc3 Bb4 Bc4 d6 O-O'],
  [5, 's', 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6'],
  [6, 's', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7'],
  [3, 's', 'e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Bf4 O-O'],
  [4, 'ag', 'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 d4 d6 Nd3 Nxe4 Bxf4'],
  [4, 'ag', 'e4 e5 f4 exf4 Nf3 d5 exd5 Nf6 Bc4 Nxd5 O-O Be7'],
  [3, 'ag', 'e4 e5 f4 exf4 Bc4 Nf6 Nc3 c6 Bb3 d5 exd5 cxd5 d4'],
  [2, 's', 'e4 e5 f4 Bc5 Nf3 d6 Nc3 Nf6 Bc4 Nc6 d3'],
  [4, 'ag', 'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O'],
  [3, 'a', 'e4 e5 Bc4 Nf6 d3 c6 Nf3 d5 Bb3 Bd6 Nc3'],
  [3, 'ag', 'e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 d5 Bxd5 Nf6'],
  // Sizilianisch
  [9, 'a', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O'],
  [6, 'a', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7'],
  [6, 'sp', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O'],
  [5, 'a', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7'],
  [5, 'a', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5'],
  [5, 'p', 'e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 e5 Bxc6 dxc6 d3 Qe7'],
  [4, 'p', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O Qc7 Qe2 d6'],
  [5, 's', 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6 Bc4'],
  [4, 'ag', 'e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6 Qe2'],
  [3, 'p', 'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 e5'],
  // Franzoesisch, Caro-Kann und weitere halboffene Spiele
  [6, 'sp', 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5'],
  [5, 'a', 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 Qc7'],
  [5, 'p', 'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2 cxd4 cxd4 f6'],
  [5, 'sp', 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 Nh6 b4 cxd4 cxd4 Nf5'],
  [3, 's', 'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6 O-O O-O'],
  [6, 's', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3'],
  [6, 'sp', 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 cxd4 Nxd4 Ne7'],
  [4, 'a', 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Bb4 cxd5 Nxd5'],
  [4, 's', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6'],
  [3, 'ag', 'e4 d5 exd5 Nf6 c4 e6 dxe6 Bxe6 Nf3 Nc6'],
  [4, 'a', 'e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3 Na6'],
  [3, 'a', 'e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7'],
  [3, 'a', 'e4 g6 d4 Bg7 Nc3 d6 Be3 a6 Qd2 b5 f3 Nd7'],
  // Damenbauernspiele
  [8, 'sp', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5'],
  [6, 'p', 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Qc2 Nbd7 Bd3 O-O'],
  [7, 'sp', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O'],
  [6, 'sp', 'd4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6 Nxg6 hxg6'],
  [5, 'p', 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 dxc5 Qxd1 Rxd1 Bxc5'],
  [5, 'p', 'd4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4 Qc2 a6'],
  [3, 'ag', 'd4 d5 c4 e5 dxe5 d4 Nf3 Nc6 g3 Bg4 Bg2 Qd7'],
  [3, 'ag', 'd4 d5 e4 dxe4 Nc3 Nf6 f3 exf3 Nxf3 e6 Bg5 Be7 Bd3'],
  [6, 's', 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3'],
  [5, 's', 'd4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6 Bg3 O-O Bd3 c5 c3'],
  [5, 's', 'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6 Nbd2 Bd6 O-O O-O'],
  // Indische Verteidigungen
  [7, 'sp', 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6 a3 Bxc3 bxc3'],
  [5, 'p', 'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 d5 Nf3 dxc4 Qxc4 b6'],
  [5, 'p', 'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7 Bg2 c6 O-O d5'],
  [7, 'a', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7'],
  [4, 'a', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5 Nh5 Qd2 f5'],
  [5, 'a', 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O Be2'],
  [4, 'ag', 'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 g6 Nc3 Bxa6 Nf3 d6 g3 Bg7'],
  [3, 'ag', 'd4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+ Nbd2 Qe7 e3 Ngxe5'],
  [3, 'a', 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7 Be2 O-O'],
  [4, 's', 'd4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O Be2 d6 h3 Nbd7 O-O'],
  [3, 'a', 'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6'],
  // Flankeneroeffnungen
  [5, 'p', 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 d3 O-O'],
  [4, 'p', 'c4 c5 Nf3 Nf6 Nc3 Nc6 g3 g6 Bg2 Bg7 O-O O-O d4 cxd4 Nxd4'],
  [4, 'p', 'c4 e6 Nc3 d5 d4 Nf6 Nf3 Be7 Bg5 O-O e3 h6'],
  [5, 'p', 'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7 Nbd2 e5 e4'],
  [4, 'p', 'Nf3 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 Qa4+ Bd7 Qh4'],
  [2, 'p', 'b3 e5 Bb2 Nc6 e3 Nf6 Bb5 Bd6 Na3 Na5'],
];

let table = null;

function sanToUci(san) {
  const t = san.replace(/[+#]/g, '');
  const legal = legalMoves();
  if (t === 'O-O' || t === 'O-O-O') {
    return legal.find((u) => 'Kk'.includes(pieceAt(u.slice(0, 2))) && u[0] === 'e' && u[2] === (t === 'O-O' ? 'g' : 'c')) || null;
  }
  const x = /^([NBRQK]?)([a-h]?)([1-8]?)x?([a-h][1-8])(?:=([NBRQ]))?$/.exec(t);
  if (!x) return null;
  const piece = x[1] || 'P';
  const hits = legal.filter((u) => u.slice(2, 4) === x[4] && pieceAt(u.slice(0, 2)).toUpperCase() === piece &&
    (!x[2] || u[0] === x[2]) && (!x[3] || u[1] === x[3]) && (u[4] || '') === (x[5] || '').toLowerCase());
  return hits.length === 1 ? hits[0] : null;
}

function build() {
  table = new Map();
  for (const [weight, tags, line] of LINES) {
    setFen(START_FEN);
    for (const san of line.split(' ')) {
      const uci = sanToUci(san);
      if (!uci) throw new Error('Fehler im Eroeffnungsbuch: ' + san + ' in ' + line);
      const key = positionKey();
      let list = table.get(key);
      if (!list) table.set(key, (list = []));
      let e = list.find((m) => m.uci === uci);
      if (!e) list.push((e = { uci, weight: 0, s: 0, a: 0, g: 0, p: 0 }));
      e.weight += weight;
      for (const c of tags) e[c] += weight;
      playUci(uci);
    }
  }
}

/** Buch vorbereiten. Veraendert die Stellung der Engine! */
export function loadBook() { if (!table) build(); return { lines: LINES.length, positions: table.size }; }

/**
 * Buchzug fuer die aktuelle Stellung der Engine (loadBook muss vorher gelaufen sein) oder null.
 * taste: z. B. { g: 4, a: 2 } verstaerkt Varianten mit diesen Merkmalen.
 */
export function bookMove(random, taste = {}) {
  if (!table) return null;
  const list = table.get(positionKey());
  if (!list) return null;
  const legal = new Set(legalMoves());
  const ok = list.filter((e) => legal.has(e.uci));
  const w = ok.map((e) => {
    let v = e.weight;
    for (const k of ['s', 'a', 'g', 'p']) if (taste[k]) v += e[k] * (taste[k] - 1);
    return Math.max(0.2, v);
  });
  let r = random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ok.length; i++) { r -= w[i]; if (r <= 0) return ok[i].uci; }
  return ok.length ? ok[ok.length - 1].uci : null;
}
