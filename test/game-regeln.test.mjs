import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import * as r from '../public/js/game/regeln.js';
import { istCode, neuerCode, pruefeZeit, gastName, saubererText, leseNachricht, neuesToken, gleichesToken } from '../worker/helfer.js';

test('zieheUci prüft streng', () => {
  const c = new Chess();
  assert.equal(r.zieheUci(c, 'e2e5'), null);
  assert.equal(r.zieheUci(c, 'e2e4q'), null);
  assert.equal(r.zieheUci(c, 'Unsinn'), null);
  assert.equal(r.zieheUci(c, null), null);
  assert.equal(r.zieheUci(c, 'e2e4').san, 'e4');
  const u = new Chess('8/P6k/8/8/8/8/8/K7 w - - 0 1');
  assert.equal(r.zieheUci(u, 'a7a8'), null);
  assert.equal(r.zieheUci(u, 'a7a8n').promotion, 'n');
});

test('Ende durch Stellung', () => {
  const ende = (fen) => r.endeDurchStellung(new Chess(fen));
  assert.equal(ende('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), null);
  assert.deepEqual(ende('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'), { ergebnis: '0-1', grund: 'matt' });
  assert.equal(ende('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').grund, 'patt');
  assert.equal(ende('7k/8/6K1/8/8/8/8/8 b - - 0 1').grund, 'material');
  assert.equal(ende('7k/8/6K1/8/8/8/8/R7 b - - 100 90').grund, 'fuenfzig');
  const c = new Chess();
  for (const u of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) r.zieheUci(c, u);
  assert.equal(r.endeDurchStellung(c).grund, 'dreifach');
});

test('Mattmaterial entscheidet bei Zeitüberschreitung', () => {
  const kann = (fen, f) => r.kannMattsetzen(new Chess(fen), f);
  assert.equal(kann('k7/8/8/8/8/8/8/K6R w - - 0 1', 'w'), true);
  assert.equal(kann('k7/8/8/8/8/8/8/K6R w - - 0 1', 'b'), false);
  assert.equal(kann('kq6/8/8/8/8/8/8/K6N w - - 0 1', 'w'), false); // Springer gegen Dame
  assert.equal(kann('kr6/8/8/8/8/8/8/K6N w - - 0 1', 'w'), true); // Springer gegen Turm: Hilfsmatt möglich
  assert.equal(kann('kq6/8/8/8/8/8/8/K5NN w - - 0 1', 'w'), true);
  assert.equal(kann('kr6/8/8/8/8/8/8/K6B w - - 0 1', 'w'), false);
  assert.equal(kann('k7/p7/8/8/8/8/8/K6B w - - 0 1', 'w'), true);
  assert.deepEqual(r.endeDurchAusfall(new Chess('k7/8/8/8/8/8/8/K6R w - - 0 1'), 'w', 'zeit'), { ergebnis: '1/2-1/2', grund: 'zeit-material' });
  assert.deepEqual(r.endeDurchAusfall(new Chess('k7/8/8/8/8/8/8/K6R w - - 0 1'), 'b', 'zeit'), { ergebnis: '1-0', grund: 'zeit' });
});

test('Material, geschlagene Figuren, Schachfeld', () => {
  const c = new Chess();
  const z = ['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5e5'].map((u) => r.zieheUci(c, u));
  assert.deepEqual(r.geschlagene(z), { w: ['p'], b: ['p'] });
  assert.equal(r.materialVorteil(c.fen()), 0);
  assert.equal(r.schachFeld(c.fen()), 'e1');
});

test('Vorauszüge: Geometrie, Rochade, Umwandlung', () => {
  const c = new Chess('r3k2r/P7/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const k = r.vorauszuege(c, 'e1').map((z) => z.to);
  assert.ok(k.includes('g1') && k.includes('c1') && k.includes('d2'));
  assert.ok(r.vorauszuege(c, 'a7').every((z) => z.promotion === 'q'));
  assert.deepEqual(r.vorauszuege(c, 'd4'), []);
});

test('PGN lässt sich wieder einlesen, Namen können den Kopf nicht aufbrechen', () => {
  const pgn = r.pgnText({ zuege: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], weiss: 'A"]\n[X "1', schwarz: 'Bot', ergebnis: '0-1', grund: 'matt', zeit: { baseMs: 180000, incMs: 2000 } });
  const c = new Chess();
  c.loadPgn(pgn);
  assert.equal(c.isCheckmate(), true);
  assert.equal(c.getHeaders().Result, '0-1');
  assert.equal(c.getHeaders().TimeControl, '180+2');
  assert.match(pgn.trim(), /0-1$/);
});

test('Texte zum Ergebnis', () => {
  assert.equal(r.grundText('matt', '0-1'), 'Schachmatt – Schwarz gewinnt');
  assert.equal(r.grundText('aufgabe', '1-0'), 'Schwarz gibt auf – Weiß gewinnt');
  assert.equal(r.meinErgebnis('0-1', 'b'), 'sieg');
  assert.equal(r.meinErgebnis('*', 'b'), null);
});

test('Server-Eingabeprüfung', () => {
  for (let i = 0; i < 300; i++) assert.ok(istCode(neuerCode()));
  assert.equal(istCode('O0I1LL'), false);
  assert.equal(pruefeZeit(null), null);
  for (const z of [5, [], {}, { baseMs: 1 }, { baseMs: 1e12 }, { baseMs: 60000.5 }, { baseMs: 60000, incMs: -1 }, { baseMs: '60000' }]) assert.equal(pruefeZeit(z), undefined);
  assert.equal(gastName('  A\u0000\u202Eb\n\u200Bc  '), 'Ab c (Gast)');
  assert.equal(gastName(5), 'Gast');
  assert.equal(gastName('Eva (Gast) (gast)'), 'Eva (Gast)');
  assert.equal(Array.from(gastName('x'.repeat(99))).length, 24);
  assert.equal(Array.from(saubererText('😀'.repeat(500), 200)).length, 200);
  assert.equal(leseNachricht('[]', 99), null);
  assert.equal(leseNachricht('{"t":1}', 99), null);
  assert.equal(leseNachricht('x'.repeat(100), 99), null);
  const t = neuesToken();
  assert.ok(gleichesToken(t, t) && !gleichesToken(t, neuesToken()) && !gleichesToken(undefined, undefined));
});
