import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import * as E from '../public/js/bots/engine.js';

// Bekannte Perft-Werte
const PERFT = [
  ['Grundstellung', E.START_FEN, [20, 400, 8902, 197281, 4865609]],
  ['Kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862, 4085603]],
  ['Endspiel mit En-passant-Fesselung', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624]],
  ['Umwandlungen', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['Stellung 5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379, 2103487]],
  ['Stellung 6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890, 3894594]],
];
for (const [name, fen, counts] of PERFT) {
  test('Perft: ' + name, () => {
    E.setFen(fen);
    counts.forEach((n, i) => assert.equal(E.perft(i + 1), n, `Tiefe ${i + 1}`));
    assert.ok(E.selfCheck());
  });
}

const uciOf = (m) => m.from + m.to + (m.promotion || '');

test('Zufallspartien stimmen mit chess.js ueberein', () => {
  let seed = 12345;
  const rand = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let g = 0; g < 25; g++) {
    const c = new Chess();
    E.setFen(E.START_FEN);
    for (let ply = 0; ply < 160; ply++) {
      const theirs = c.moves({ verbose: true }).map(uciOf).sort();
      assert.deepEqual(E.legalMoves().sort(), theirs, c.fen());
      assert.equal(E.inCheck(), c.isCheck());
      assert.equal(E.getFen(), c.fen());
      assert.ok(E.selfCheck(), 'inkrementelle Schluessel und Werte: ' + c.fen());
      const st = E.gameStatus();
      assert.equal(st === 'matt', c.isCheckmate());
      assert.equal(st === 'patt', c.isStalemate());
      assert.equal(st === 'material', c.isInsufficientMaterial());
      if (!theirs.length) break;
      if (st !== 'matt' && st !== 'patt') assert.equal(E.repetitionCount() >= 3, c.isThreefoldRepetition());
      const u = theirs[Math.floor(rand() * theirs.length)];
      c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      assert.ok(E.playUci(u));
    }
  }
});

test('Farbsymmetrie der Bewertung', () => {
  const flip = (fen) => {
    const [b, t, cr, ep] = fen.split(' ');
    const swap = (s) => s.replace(/[a-z]/gi, (x) => (x === x.toLowerCase() ? x.toUpperCase() : x.toLowerCase()));
    return [swap(b.split('/').reverse().join('/')), t === 'w' ? 'b' : 'w', cr === '-' ? '-' : swap(cr), ep === '-' ? '-' : ep[0] + (ep[1] === '3' ? '6' : '3'), '0', '1'].join(' ');
  };
  const extra = ['8/5k2/3p4/1p1Pp3/pP2Pp2/P4P2/8/6K1 w - - 0 1', '8/8/1P4k1/8/8/8/6p1/1K2R3 b - - 0 1', '4k3/8/8/8/8/8/8/4KBN1 w - - 0 1', 'r2q1rk1/ppp2ppp/2n1bn2/3p4/3P4/2N1BN2/PPP2PPP/R2Q1RK1 w - - 0 1'];
  for (const f of [...PERFT.map((x) => x[1]), ...extra]) {
    E.setFen(f); const a = E.staticEval();
    E.setFen(flip(f)); assert.equal(E.staticEval(), a, f);
  }
});

test('Schlagabtausch (SEE)', () => {
  const cases = [
    ['1k1r4/1pp4p/p7/4p3/8/P5P1/1PP4P/2K1R3 w - - 0 1', 'e1e5', 100],
    ['1k1r3q/1ppn3p/p4b2/4p3/8/P2N2P1/1PP1R1BP/2K1Q3 w - - 0 1', 'd3e5', 100 - 325],
    ['4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1', 'd1d5', 100],
    ['4k3/8/4p3/3p4/8/8/8/3QK3 w - - 0 1', 'd1d5', 100 - 975],
    ['4k3/8/8/3r4/8/2N5/8/4K3 w - - 0 1', 'c3d5', 500],
  ];
  for (const [fen, u, v] of cases) { E.setFen(fen); assert.equal(E.seeUci(u), v, fen); assert.ok(E.selfCheck()); }
});

function think(fen, limits) { E.setFen(fen); E.clearTables(); E.setStyle(); return E.searchBest(limits); }

test('Mattaufgaben', () => {
  const mates = [
    ['6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1', 1],
    ['7k/5ppp/8/8/8/8/r4PPP/1r4K1 w - - 0 1', null],
    ['kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1', 2],
    ['r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 1],
    ['r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 1', 2],
    ['8/8/8/8/8/3k4/3q4/3K4 w - - 0 1', null],
    ['1k6/8/1K6/8/8/8/8/7R w - - 0 1', 1],
  ];
  for (const [fen, n] of mates) {
    if (n === null) continue;
    const r = think(fen, { depth: 10, hardMs: 4000 });
    assert.equal(E.scoreToMate(r.score), n, fen + ' -> ' + r.pv.join(' '));
    // die gemeldete Variante muss tatsaechlich matt setzen
    const c = new Chess(fen);
    for (const u of r.pv) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    assert.ok(c.isCheckmate(), fen + ' ' + r.pv.join(' '));
  }
  // Verteidiger erkennt das Matt gegen sich
  assert.ok(E.scoreToMate(think('8/8/8/8/8/2k5/1q6/3K4 w - - 0 1', { depth: 6 }).score) < 0);
});

test('Elementare Mattfuehrung mit Dame und Turm', () => {
  for (const fen of ['8/8/8/4k3/8/8/8/KQ6 w - - 0 1', '8/8/8/4k3/8/8/8/K6R w - - 0 1']) {
    const c = new Chess(fen), moves = [];
    E.clearTables();
    for (let i = 0; i < 70 && !c.isGameOver(); i++) {
      E.setGame({ startFen: fen, moves });
      const r = E.searchBest({ nodes: 60000 });
      moves.push(r.uci);
      c.move({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] });
    }
    assert.ok(c.isCheckmate(), fen + ' ' + c.fen());
  }
});

test('Wiederholung, 50-Zuege-Regel und Material', () => {
  const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  assert.ok(E.setGame({ moves: [...shuffle, ...shuffle] }));
  assert.equal(E.repetitionCount(), 3);
  assert.equal(E.gameStatus(), 'wiederholung');
  // Schwarz ist hoffnungslos im Rueckstand, haelt aber Dauerschach
  const fen = '6k1/5ppp/8/8/8/6q1/QR6/R6K b - - 0 1';
  const r = think(fen, { depth: 8, hardMs: 3000 });
  assert.equal(r.score, 0, 'Dauerschach: ' + r.pv.join(' '));
  // Die dritte Wiederholung wird mit Partiegeschichte als Remis erkannt: Weiss mit Mehrdame vermeidet sie
  const start = '6k1/8/8/8/8/8/Q7/K7 b - - 0 1';
  const hist = ['g8h8', 'a2b2', 'h8g8', 'b2a2', 'g8h8', 'a2b2', 'h8g8'];
  assert.ok(E.setGame({ startFen: start, moves: hist }));
  const w = E.searchBest({ depth: 7 });
  assert.notEqual(w.uci, 'b2a2');
  assert.ok(w.score > 500);
  E.setFen('7k/8/8/8/8/8/R7/K7 w - - 99 80');
  const f = E.searchBest({ depth: 6 });
  assert.equal(f.score, 0);
  for (const [m, d] of [['8/8/4k3/8/8/3NK3/8/8 w - - 0 1', true], ['8/8/4k3/2b5/8/2B1K3/8/8 w - - 0 1', true], ['8/8/4k3/2b5/8/3BK3/8/8 w - - 0 1', false], ['8/8/4k3/8/8/2NNK3/8/8 w - - 0 1', false]]) {
    E.setFen(m);
    assert.equal(E.gameStatus() === 'material', d, m);
    assert.equal(new Chess(m).isInsufficientMaterial(), d, m);
  }
});

test('Zeit- und Knotengrenzen werden eingehalten', () => {
  for (const f of PERFT) for (const ms of [30, 150]) {
    E.setFen(f[1]); E.clearTables();
    const t = performance.now();
    const r = E.searchBest({ hardMs: ms });
    const used = performance.now() - t;
    assert.ok(used < ms + 60, `${used.toFixed(0)} ms statt ${ms} ms`);
    assert.ok(E.legalMoves().includes(r.uci));
    assert.equal(E.getFen(), (E.setFen(f[1]), E.getFen()), 'Stellung nach Abbruch unveraendert');
  }
  E.setFen(E.START_FEN);
  assert.ok(E.searchBest({ nodes: 5000 }).nodes < 7000);
});

test('Unbrauchbare FEN wird abgelehnt', () => {
  for (const f of ['', 'xyz', '8/8/8/8/8/8/8/8 w - - 0 1', 'P7/8/4k3/8/8/4K3/8/8 w - - 0 1', '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1']) assert.throws(() => E.setFen(f), undefined, f);
});
