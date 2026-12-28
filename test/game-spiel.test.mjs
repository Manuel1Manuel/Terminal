import test from 'node:test';
import assert from 'node:assert/strict';
import { Uhr } from '../public/js/game/uhr.js';
import { Ansichten, Brett } from '../public/js/game/brett.js';

const speicher = new Map();
globalThis.localStorage = { getItem: (k) => speicher.get(k) ?? null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: (k) => speicher.delete(k) };
const { Spiel } = await import('../public/js/game/spiel.js');

const ruhe = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function bis(pruefung, ms = 5000) {
  const ende = Date.now() + ms;
  while (!pruefung()) {
    if (Date.now() > ende) throw new Error(`Zeit abgelaufen: ${pruefung}`);
    await ruhe(10);
  }
}

class Attrappe extends EventTarget {
  constructor(namen) {
    super();
    this.rufe = [];
    for (const n of namen) this[n] = (...a) => { this.rufe.push([n, ...a]); };
  }
  sende(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  letzter(name) { return this.rufe.findLast((r) => r[0] === name); }
  anzahl(name) { return this.rufe.filter((r) => r[0] === name).length; }
}
const brettAttrappe = () => new Attrappe(['setPosition', 'setOrientation', 'setInteractive', 'setHighlights', 'setClock', 'setPaused', 'rejectMove', 'playMove', 'undoMove', 'toppleKing']);

class RaumAttrappe extends Attrappe {
  constructor(daten) {
    super(['antworte', 'chat', 'sync', 'schliesse']);
    this.code = daten.code;
    this.latenz = 0;
    for (const n of ['zug', 'aufgeben', 'remis', 'zuruecknehmen', 'revanche']) this[n] = (...a) => { this.rufe.push([n, ...a]); return true; };
    RaumAttrappe.letzte = this;
  }
}

function aufbau(extra = {}) {
  const stage = brettAttrappe();
  const overlay = new Attrappe(['showGame', 'update', 'showResult', 'hideResult', 'showOffer', 'hideOffer', 'showMenu', 'showLobby', 'showSearching', 'toast', 'setConnection', 'setOpponentPresence', 'addChat', 'setSetting']);
  overlay.settings = { playerName: 'Ich' };
  overlay.askPromotion = async () => extra.umwandlung ?? 'q';
  const antworten = [...(extra.botZuege ?? [])];
  const analysen = [];
  const toene = [];
  const spiel = new Spiel({
    brett: extra.brett ?? stage, overlay, bots: [{ id: 'x', name: 'Botto', elo: 800 }],
    createBot: () => ({ getMove: async (f) => { extra.fragen?.push(f); return { uci: antworten.shift() }; }, stop() {}, dispose() {} }),
    createAnalyzer: () => ({ analyse: async (a) => { analysen.push(a); return { bestUci: 'e2e4', evalCp: 20, mate: null, depth: 5, pv: [] }; }, stop() {}, dispose() {} }),
    netz: { OnlineRaum: RaumAttrappe, vergissToken() {} }, ton: (k) => toene.push(k), ...extra.optionen,
  });
  const ziehe = (from, to) => { stage.sende('move', { from, to }); return ruhe(5); };
  return { spiel, stage, overlay, ziehe, analysen, toene };
}

const stand = (zuege, mehr = {}) => ({
  t: 'stand', code: 'ACDEFG', partie: 1, status: 'laeuft', du: 'w', zeit: { baseMs: 60000, incMs: 0 }, zuege,
  spieler: { w: { name: 'Ich', da: true, fristMs: null }, b: { name: 'Er', da: true, fristMs: null } },
  uhr: { w: 60000, b: 60000, laeuft: zuege.length ? (zuege.length % 2 ? 'b' : 'w') : null }, ergebnis: null, grund: null,
  angebote: { remis: null, zuruecknehmen: null, revanche: null }, zuschauer: 0, ...mehr,
});

test('Uhr: Start nach dem ersten Zug, Zuschlag, Ablauf', () => {
  let t = 0;
  const u = new Uhr({ baseMs: 10_000, incMs: 1000 }, () => t);
  t = 5000;
  u.druecke('w', true);
  assert.deepEqual(u.zeiten(), { w: 10_000, b: 10_000 });
  t = 7000;
  assert.equal(u.rest('b'), 8000);
  u.druecke('b', false);
  assert.equal(u.rest('b'), 9000);
  t = 16_999;
  assert.equal(u.abgelaufen(), null);
  t = 17_000;
  assert.equal(u.abgelaufen(), 'w');
  u.setze({ w: 5000, b: 5000, laeuft: 'b' }, 200);
  assert.equal(u.rest('b'), 4800);
});

test('Lokalpartie bis Matt, Blättern, Zurücknehmen, Fortsetzen', async (t) => {
  speicher.clear();
  const a = aufbau();
  t.after(() => a.spiel.dispose());
  a.overlay.sende('start-local', { time: null });
  await a.ziehe('e2', 'e5');
  assert.equal(a.stage.anzahl('rejectMove'), 1);
  await a.ziehe('f2', 'f3');
  await a.ziehe('e7', 'e5');
  await a.ziehe('g2', 'g4');
  a.overlay.sende('undo');
  assert.equal(a.spiel.zuege.length, 2);
  await ruhe(5);
  assert.equal(a.stage.anzahl('undoMove'), 1);
  await a.ziehe('g2', 'g4');

  a.overlay.sende('goto-ply', { ply: 1 });
  assert.equal(a.overlay.letzter('update')[1].viewPly, 1);
  assert.deepEqual(a.stage.letzter('setInteractive')[1].colors, []);
  await a.ziehe('d8', 'h4');
  assert.equal(a.spiel.zuege.length, 3, 'beim Blättern kein Zug möglich');
  a.overlay.sende('goto-ply', { ply: 3 });

  const b = aufbau();
  t.after(() => b.spiel.dispose());
  assert.equal(b.spiel.setzeFort(), true);
  assert.equal(b.spiel.zuege.length, 3);

  await a.ziehe('d8', 'h4');
  await bis(() => a.overlay.anzahl('showResult'));
  const [, erg] = a.overlay.letzter('showResult');
  assert.equal(erg.result, '0-1');
  assert.match(erg.reason, /Schachmatt/);
  assert.deepEqual(a.stage.letzter('toppleKing'), ['toppleKing', 'w']);
  assert.match(erg.pgn, /Qh4# 0-1/);
  assert.ok(a.toene.includes('check') && a.toene.includes('end'));
  assert.equal(speicher.has('schach.partie'), false);
  assert.equal(a.spiel.setzeFort(), false);
});

test('Defekter Spielstand wird verworfen', (t) => {
  const a = aufbau();
  t.after(() => a.spiel.dispose());
  for (const kaputt of ['{', '[]', '{"v":1,"zuege":["e2e5"],"zeit":null,"uhr":{"w":0,"b":0},"modus":"lokal"}', '{"v":1,"zuege":["e2e4"],"zeit":5}']) {
    speicher.set('schach.partie', kaputt);
    assert.equal(a.spiel.setzeFort(), false);
  }
});

test('Botpartie: Antwortzug, zwei Halbzüge zurück, Tipp, ungültiger Botzug', async (t) => {
  speicher.clear();
  const fragen = [];
  const a = aufbau({ botZuege: ['e7e5', 'a1a1'], fragen });
  t.after(() => a.spiel.dispose());
  a.overlay.sende('start-bot', { botId: 'x', color: 'w', time: { baseMs: 60000, incMs: 1000 } });
  await a.ziehe('e2', 'e4');
  assert.deepEqual(a.stage.letzter('setInteractive')[1].colors, ['w'], 'eigene Figuren bleiben für Vorauszüge frei');
  await bis(() => a.spiel.zuege.length === 2);
  assert.deepEqual(fragen[0].moves, ['e2e4']);
  assert.equal(fragen[0].winc, 1000);
  a.overlay.sende('hint');
  await ruhe(10);
  assert.deepEqual(a.stage.letzter('setHighlights')[1].hint, { from: 'e2', to: 'e4' });
  a.overlay.sende('undo');
  assert.equal(a.spiel.zuege.length, 0);
  assert.equal(a.spiel.uhr.laeuft, null);
  await a.ziehe('d2', 'd4');
  await bis(() => a.spiel.zuege.length === 2); // Ersatzzug statt Hänger
  a.overlay.sende('resign');
  await bis(() => a.overlay.anzahl('showResult'));
  assert.equal(a.overlay.letzter('showResult')[1].myResult, 'niederlage');
});

test('Zurücknehmen während der Bot rechnet verwirft dessen Antwort', async (t) => {
  const a = aufbau({ botZuege: ['e7e5'] });
  t.after(() => a.spiel.dispose());
  a.overlay.sende('start-bot', { botId: 'x', color: 'w', time: null });
  await a.ziehe('e2', 'e4');
  a.overlay.sende('undo');
  await ruhe(800);
  assert.equal(a.spiel.zuege.length, 0);
});

test('Umwandlung: Auswahl und Abbruch', async (t) => {
  for (const [umwandlung, laenge] of [['n', 9], [null, 8]]) {
    const a = aufbau();
    t.after(() => a.spiel.dispose());
    a.overlay.askPromotion = async () => umwandlung;
    a.overlay.sende('start-local', { time: null });
    for (const z of ['a2a4', 'h7h6', 'a4a5', 'h6h5', 'a5a6', 'h5h4', 'a6b7', 'h4h3', 'b7a8']) await a.ziehe(z.slice(0, 2), z.slice(2));
    assert.equal(a.spiel.zuege.length, laenge);
    if (umwandlung) assert.equal(a.spiel.zuege.at(-1).promotion, 'n');
  }
});

test('Online: Bestätigung, Vorauszug, Engine-Sperre, Rücknahme, Nachsenden, Ergebnis', async (t) => {
  const a = aufbau({ optionen: { bewertungAn: true } });
  t.after(() => a.spiel.dispose());
  a.overlay.sende('join-room', { code: 'ac-de fg', name: 'Ich' });
  const raum = RaumAttrappe.letzte;
  assert.equal(raum.code, 'ACDEFG');
  raum.sende('willkommen', { chat: [{ name: 'Er', text: 'Hallo', eigen: false }] });
  raum.sende('stand', stand([]));
  assert.equal(a.overlay.anzahl('addChat'), 1);
  await a.ziehe('e2', 'e4');
  assert.deepEqual(raum.letzter('zug'), ['zug', 1, 0, 'e2e4']);
  raum.sende('zug', { partie: 1, ply: 0, uci: 'e2e4', uhr: { w: 60000, b: 60000, laeuft: 'b' } });
  assert.equal(a.spiel.unbestaetigt, null);
  assert.equal(a.stage.anzahl('playMove'), 1);

  await a.ziehe('g1', 'f3'); // Vorauszug
  assert.equal(raum.anzahl('zug'), 1);
  assert.deepEqual(a.stage.letzter('setHighlights')[1].premove, { from: 'g1', to: 'f3' });
  raum.sende('zug', { partie: 1, ply: 1, uci: 'e7e5', uhr: { w: 60000, b: 59000, laeuft: 'w' } });
  assert.deepEqual(raum.letzter('zug'), ['zug', 1, 2, 'g1f3']);

  a.overlay.sende('hint');
  a.overlay.sende('analyse');
  await ruhe(10);
  assert.equal(a.analysen.length, 0, 'während der Online-Partie rechnet keine Engine');

  // Verbindung weg, Server kennt den letzten Zug nicht: erneut senden, lokal behalten.
  raum.sende('stand', stand(['e2e4', 'e7e5']));
  assert.equal(raum.anzahl('zug'), 3);
  assert.equal(a.spiel.zuege.length, 3);
  raum.sende('stand', stand(['e2e4', 'e7e5', 'g1f3']));
  // Zurücknehmen angenommen
  raum.sende('stand', stand(['e2e4', 'e7e5'], { angebote: { remis: 'b', zuruecknehmen: null, revanche: null } }));
  assert.equal(a.spiel.zuege.length, 2);
  assert.deepEqual(a.overlay.letzter('showOffer')[1], { kind: 'remis', from: 'b' });
  // Lücke
  raum.sende('zug', { partie: 1, ply: 5, uci: 'a2a3', uhr: { w: 1, b: 1, laeuft: 'b' } });
  assert.equal(raum.anzahl('sync'), 1);

  raum.sende('stand', stand(['e2e4', 'e7e5'], { status: 'ende', ergebnis: '1-0', grund: 'zeit' }));
  await bis(() => a.overlay.anzahl('showResult'));
  assert.equal(a.overlay.letzter('showResult')[1].myResult, 'sieg');
  await ruhe(10);
  assert.ok(a.analysen.length > 0, 'nach der Partie ist die Analyse frei');

  // Revanche mit vertauschten Farben
  raum.sende('stand', stand([], { partie: 2, du: 'b' }));
  assert.equal(a.overlay.letzter('showGame')[1].myColor, 'b');
  assert.equal(a.spiel.ende, null);
});

test('Online: Abbruch und unbekannter Raum führen mit Erklärung ins Menü', async (t) => {
  const a = aufbau();
  t.after(() => a.spiel.dispose());
  a.overlay.sende('join-room', { code: 'ACDEFG' });
  RaumAttrappe.letzte.sende('stand', stand([], { status: 'ende', ergebnis: '*', grund: 'abbruch' }));
  assert.match(a.overlay.letzter('showMenu')[1].message, /abgebrochen/);
  a.overlay.sende('join-room', { code: 'ACDEFH' });
  RaumAttrappe.letzte.sende('beendet', { code: 'raum-unbekannt', text: 'Diese Partie gibt es nicht (mehr).' });
  assert.match(a.overlay.letzter('showMenu')[1].message, /gibt es nicht/);
  assert.equal(a.spiel.raum, null);
});

test('Zeitüberschreitung lokal', async (t) => {
  const a = aufbau();
  t.after(() => a.spiel.dispose());
  a.overlay.sende('start-local', { time: { baseMs: 250, incMs: 0 } });
  await a.ziehe('e2', 'e4');
  await bis(() => a.overlay.anzahl('showResult'));
  assert.match(a.overlay.letzter('showResult')[1].reason, /Zeitüberschreitung – Weiß/);
});

test('Ansicht wechseln: Zustand wandert mit, altes Brett schweigt, hängende Animation löst sich', async (t) => {
  const brett = new Brett();
  const flach = brettAttrappe();
  const raum = brettAttrappe();
  let raumFertig;
  const ansichten = new Ansichten(brett, { '2d': async () => flach, '3d': () => new Promise((r) => { raumFertig = r; }) });
  await ansichten.zeige('2d');
  const a = aufbau({ brett });
  t.after(() => a.spiel.dispose());
  a.overlay.sende('start-local', { time: null });
  await ruhe(5);
  flach.playMove = () => new Promise(() => {}); // Animation, die nie endet
  flach.sende('move', { from: 'e2', to: 'e4' });
  await ruhe(5);

  // 3D antippen, sofort zurück, wieder 3D: nur der letzte Wunsch zählt, geladen wird einmal.
  const erster = ansichten.zeige('3d');
  const zweiter = ansichten.zeige('2d');
  const dritter = ansichten.zeige('3d');
  assert.equal(await zweiter, false);
  raumFertig(raum);
  assert.deepEqual([await erster, await dritter], [false, true]);
  assert.equal(brett.aktiv, raum);
  assert.match(raum.letzter('setPosition')[1], /^rnbqkbnr\/pppppppp\/8\/8\/4P3\//);
  assert.deepEqual(raum.letzter('setHighlights')[1].lastMove, { from: 'e2', to: 'e4' });
  assert.deepEqual(raum.letzter('setInteractive')[1].colors, ['b']);
  assert.deepEqual(flach.letzter('setPaused'), ['setPaused', true]);

  flach.sende('move', { from: 'e7', to: 'e5' });
  assert.equal(a.spiel.zuege.length, 1, 'inaktives Brett wird ignoriert');
  raum.sende('move', { from: 'e7', to: 'e5' });
  await ruhe(5);
  assert.equal(raum.anzahl('playMove'), 1);
});

test('Ansicht, die nicht lädt, lässt die alte stehen und darf erneut versucht werden', async () => {
  const brett = new Brett();
  const flach = brettAttrappe();
  let versuche = 0;
  const ansichten = new Ansichten(brett, { '2d': async () => flach, '3d': async () => { versuche++; throw new Error('kein WebGL'); } });
  await ansichten.zeige('2d');
  await assert.rejects(ansichten.zeige('3d'));
  await assert.rejects(ansichten.zeige('3d'));
  assert.equal(versuche, 2);
  assert.equal(brett.aktiv, flach);
});

test('Vorauszug gegen Bot: gesetzt, während der Bot denkt, danach ausgeführt; Schalter verwirft und sperrt', async () => {
  const { spiel, stage, ziehe } = aufbau({ botZuege: ['e7e5', 'b8c6', 'g8f6'] });
  await spiel.starteBot({ botId: 'x', color: 'w', time: null });
  await ziehe('e2', 'e4');
  await ziehe('g1', 'f3'); // Bot denkt noch
  assert.deepEqual(spiel.vorauszug, { from: 'g1', to: 'f3', promotion: undefined });
  await bis(() => spiel.zuege.length >= 3);
  assert.equal(spiel.zuege[2].san, 'Nf3');
  assert.equal(spiel.vorauszug, null);
  await ziehe('f1', 'c4');
  assert.ok(spiel.vorauszug);
  spiel.schalteVorauszug(false);
  assert.equal(spiel.vorauszug, null);
  assert.deepEqual(stage.letzter('setInteractive')[1].colors, []);
  await ziehe('f1', 'c4');
  assert.equal(spiel.vorauszug, null);
  await bis(() => spiel.zuege.length === 4);
  await ruhe(30);
  assert.equal(spiel.zuege.length, 4);
  assert.deepEqual(stage.letzter('setInteractive')[1].colors, ['w']);
  spiel.dispose();
});

/** Weiß schlägt sich mit dem h-Bauern bis g7 durch; danach darf er auf h8 umwandeln. */
async function bisVorUmwandlung(umwandlung) {
  const a = aufbau({ botZuege: ['g7g6', 'g8f6', 'f6g8', 'a7a6', 'b7b6'] });
  await a.spiel.starteBot({ botId: 'x', color: 'w', time: null });
  for (const [von, nach, n] of [['h2', 'h4', 2], ['h4', 'h5', 4], ['h5', 'g6', 6]]) {
    await a.ziehe(von, nach);
    await bis(() => a.spiel.zuege.length === n);
  }
  await a.ziehe('g6', 'g7');
  assert.equal(a.spiel.zuege.length, 7);
  a.overlay.askPromotion = umwandlung;
  return a;
}

test('Vorauszug mit Umwandlung: gewählte Figur wird gespielt', async () => {
  const a = await bisVorUmwandlung(async () => 'n');
  await a.ziehe('g7', 'h8');
  assert.deepEqual(a.spiel.vorauszug, { from: 'g7', to: 'h8', promotion: 'n' });
  await bis(() => a.spiel.zuege.length >= 9);
  assert.equal(a.spiel.zuege[8].san, 'gxh8=N');
  a.spiel.dispose();
});

test('Vorauszug mit Umwandlung: Auswahl erst nach dem Gegnerzug, und Abbruch', async () => {
  let waehle;
  const a = await bisVorUmwandlung(() => new Promise((r) => { waehle = r; }));
  await a.ziehe('g7', 'h8');
  await bis(() => a.spiel.zuege.length === 8);
  waehle('r');
  await bis(() => a.spiel.zuege.length >= 9);
  assert.equal(a.spiel.zuege[8].san, 'gxh8=R');
  a.spiel.dispose();

  const c = await bisVorUmwandlung(async () => null);
  await c.ziehe('g7', 'h8');
  assert.equal(c.spiel.vorauszug, null);
  c.spiel.dispose();
});
