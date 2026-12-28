// Startet den echten Worker lokal und spielt mit echten WebSockets dagegen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OnlineRaum, Suche, erstelleRaum } from '../public/js/net/online.js';

const PORT = 8791;
const BASIS = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;
const wurzel = fileURLToPath(new URL('..', import.meta.url));
const projekt = mkdtempSync(join(tmpdir(), 'schach-'));
const offen = new Set();
let server;
let ausgabe = '';

before(async () => {
  // Eigene Kopie: wrangler dev startet bei jeder Dateiänderung neu und trennt dabei alle Verbindungen.
  for (const teil of ['worker', 'public', 'wrangler.toml', 'package.json']) cpSync(join(wurzel, teil), join(projekt, teil), { recursive: true });
  symlinkSync(join(wurzel, 'node_modules'), join(projekt, 'node_modules'));
  server = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', join(projekt, 'zustand'), '--inspector-port', '0', '--show-interactive-dev-session=false'], {
    cwd: projekt, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { ausgabe = (ausgabe + d).slice(-8000); });
  const ende = Date.now() + 90_000;
  for (;;) {
    if (server.exitCode !== null || Date.now() > ende) throw new Error(`wrangler dev startet nicht:\n${ausgabe}`);
    try { if ((await fetch(`${BASIS}/api/raum`)).status === 405) return; } catch { /* noch nicht bereit */ }
    await ruhe(300);
  }
});

after(async () => {
  for (const s of offen) s.close();
  const beendet = new Promise((r) => server.once('exit', r));
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* schon weg */ }
  await Promise.race([beendet, ruhe(5000)]);
  try { process.kill(-server.pid, 'SIGKILL'); } catch { /* sauber beendet */ }
  rmSync(projekt, { recursive: true, force: true });
});

const ruhe = (ms) => new Promise((r) => setTimeout(r, ms));

/** Schlanker Protokoll-Client ohne die Komfortschicht der App. */
class Client {
  constructor(pfad, optionen) {
    this.post = [];
    this.wartende = [];
    this.roh = '';
    this.ws = new WebSocket(WS + pfad, optionen);
    offen.add(this);
    this.offen = new Promise((ok, nein) => { this.ws.onopen = ok; this.ws.onerror = () => nein(new Error('Verbindung abgelehnt')); });
    this.offen.catch(() => {});
    this.zu = new Promise((r) => { this.ws.onclose = (e) => { offen.delete(this); r(e.code); }; });
    this.ws.onmessage = ({ data }) => {
      this.roh += data;
      if (data === 'pong') return;
      const n = JSON.parse(data);
      if (n.t === 'stand') this.stand = n;
      this.post.push(n);
      this.pruefe();
    };
  }

  pruefe() {
    this.wartende = this.wartende.filter((w) => {
      const i = this.post.findIndex(w.passt);
      if (i < 0) return true;
      clearTimeout(w.uhr);
      w.ok(this.post[i]);
      this.post.splice(0, i + 1);
      return false;
    });
  }

  /** Nächste passende Nachricht; frühere werden verworfen. */
  warte(t, passt = () => true, ms = 8000) {
    return new Promise((ok, nein) => {
      const w = { ok, passt: (n) => n.t === t && passt(n) };
      w.uhr = setTimeout(() => {
        this.wartende = this.wartende.filter((x) => x !== w);
        nein(new Error(`Keine passende Nachricht '${t}'. Letzter Stand: ${JSON.stringify(this.stand)}`));
      }, ms);
      this.wartende.push(w);
      this.pruefe();
    });
  }

  sende(n) { this.ws.send(typeof n === 'string' ? n : JSON.stringify(n)); }
  zug(ply, uci, partie = 1) { this.sende({ t: 'zug', partie, ply, uci }); }
  fehler(code) { return this.warte('fehler', (n) => n.code === code); }
  close() { this.ws.close(); }
}

const raumAnlegen = async (daten = {}) => {
  const a = await fetch(`${BASIS}/api/raum`, { method: 'POST', body: JSON.stringify({ farbe: 'w', zeit: null, name: 'Anna', ...daten }) });
  assert.equal(a.status, 201);
  return a.json();
};

async function verbinde(code, hallo = {}, headers = {}) {
  const c = new Client(`/api/raum/${code}/ws`, { headers });
  await c.offen;
  c.sende({ t: 'hallo', ...hallo });
  return c;
}

/** Raum mit zwei verbundenen Spielern, Weiß zuerst. */
async function paar(daten) {
  const raum = await raumAnlegen(daten);
  const w = await verbinde(raum.code, { token: raum.token });
  await w.warte('stand', (s) => s.status === 'wartet');
  const b = await verbinde(raum.code, { name: 'Bernd' });
  const { token } = await b.warte('willkommen');
  await Promise.all([w, b].map((c) => c.warte('stand', (s) => s.status === 'laeuft')));
  return { w, b, code: raum.code, tokenW: raum.token, tokenB: token };
}

async function spiele(w, b, zuege, ab = 0, partie = 1) {
  for (const [i, uci] of zuege.entries()) {
    const ply = ab + i;
    (ply % 2 ? b : w).zug(ply, uci, partie);
    await Promise.all([w, b].map((c) => c.warte('zug', (z) => z.ply === ply && z.uci === uci)));
  }
}

test('Statische Dateien mit Sicherheits- und Cache-Kopf', async () => {
  const seite = await fetch(`${BASIS}/`);
  assert.equal(seite.status, 200);
  assert.match(seite.headers.get('content-security-policy'), /worker-src 'self' blob:/);
  assert.equal(seite.headers.get('cache-control'), 'no-cache');
  const skript = await fetch(`${BASIS}/js/main.js`);
  assert.equal(skript.headers.get('cache-control'), 'no-cache');
  assert.match(skript.headers.get('content-type'), /javascript/);
  await seite.arrayBuffer();
  await skript.arrayBuffer();
});

test('HTTP-API prüft Eingaben und Herkunft', async () => {
  const post = (body, headers) => fetch(`${BASIS}/api/raum`, { method: 'POST', body, headers }).then((r) => r.status);
  assert.equal(await post('{kaputt'), 400);
  assert.equal(await post('[]'), 400);
  assert.equal(await post('{"zeit":{"baseMs":1}}'), 400);
  assert.equal(await post('{"farbe":"lila"}'), 400);
  assert.equal(await post(JSON.stringify({ name: 'x'.repeat(5000) })), 413);
  assert.equal(await post('{}', { origin: 'https://fremd.example' }), 403);
  assert.equal(await post('{}', { origin: BASIS }), 201);
  assert.equal((await fetch(`${BASIS}/api/raum/ACDEFG/ws`)).status, 426);
  assert.equal((await fetch(`${BASIS}/api/gibtsnicht`)).status, 404);
  await assert.rejects(new Client('/api/raum/ACDEFG/ws', { headers: { origin: 'https://fremd.example' } }).offen);
});

test('Unbekannter und ungültiger Raum werden endgültig geschlossen', async () => {
  for (const code of ['ACDEFG', 'O0']) assert.equal(await new Client(`/api/raum/${code}/ws`).zu, 4404);
});

test('Partie bis Matt, falsche Farbe, illegaler und veralteter Zug', async () => {
  const { w, b, tokenW, tokenB } = await paar();
  assert.equal(w.stand.du, 'w');
  assert.equal(b.stand.du, 'b');
  assert.deepEqual([w.stand.spieler.w.name, w.stand.spieler.b.name], ['Anna (Gast)', 'Bernd (Gast)']);
  assert.equal(w.stand.spieler.w.konto, false);
  b.zug(0, 'e7e5');
  await b.fehler('nicht-am-zug');
  w.zug(0, 'e2e5');
  await w.fehler('illegal');
  w.zug(3, 'e2e4');
  await w.fehler('veraltet');
  await spiele(w, b, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  for (const c of [w, b]) {
    const s = await c.warte('stand', (x) => x.status === 'ende');
    assert.deepEqual([s.ergebnis, s.grund, s.zuege.length], ['0-1', 'matt', 4]);
  }
  w.zug(4, 'a2a3');
  await w.fehler('nicht-laufend');
  // Tokens bleiben geheim
  assert.ok(!w.roh.includes(tokenB) && !w.roh.includes(tokenW) && !b.roh.includes(tokenW));
});

test('Dreifache Wiederholung beendet automatisch', async () => {
  const { w, b } = await paar();
  await spiele(w, b, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
  assert.equal((await w.warte('stand', (s) => s.status === 'ende')).grund, 'dreifach');
});

test('Zeitüberschreitung per Alarm, Uhr startet erst nach dem ersten Zug', async () => {
  const { w, b } = await paar({ zeit: { baseMs: 5000, incMs: 0 } });
  await ruhe(1500);
  await spiele(w, b, ['e2e4']);
  const start = Date.now();
  w.sende({ t: 'sync' });
  const s0 = await w.warte('stand');
  assert.equal(s0.uhr.w, 5000);
  assert.equal(s0.uhr.laeuft, 'b');
  const s = await w.warte('stand', (x) => x.status === 'ende', 9000);
  assert.deepEqual([s.ergebnis, s.grund, s.uhr.b], ['1-0', 'zeit', 0]);
  const dauer = Date.now() - start;
  assert.ok(dauer > 4500 && dauer < 7500, `Dauer ${dauer}`);
});

test('Zuschlag wird gutgeschrieben', async () => {
  const { w, b } = await paar({ zeit: { baseMs: 60000, incMs: 5000 } });
  await spiele(w, b, ['e2e4', 'e7e5']);
  w.sende({ t: 'sync' });
  const { uhr } = await w.warte('stand');
  assert.ok(uhr.b > 63000 && uhr.b <= 65000, `Uhr ${uhr.b}`);
  assert.equal(uhr.laeuft, 'w');
});

test('Remis: zu früh, ablehnen, Sperre, annehmen', async () => {
  const { w, b } = await paar();
  w.sende({ t: 'remis' });
  await w.fehler('zu-frueh');
  await spiele(w, b, ['e2e4', 'e7e5']);
  w.sende({ t: 'remis' });
  await b.warte('stand', (s) => s.angebote.remis === 'w');
  w.sende({ t: 'antwort', art: 'remis', ja: true }); // eigenes Angebot kann man nicht annehmen
  await w.fehler('kein-angebot');
  b.sende({ t: 'antwort', art: 'remis', ja: false });
  assert.equal((await w.warte('hinweis')).code, 'abgelehnt');
  w.sende({ t: 'remis' });
  await w.fehler('zu-frueh');
  b.sende({ t: 'remis' });
  await w.warte('stand', (s) => s.angebote.remis === 'b');
  w.sende({ t: 'antwort', art: 'remis', ja: true });
  assert.equal((await b.warte('stand', (s) => s.status === 'ende')).grund, 'einigung');
});

test('Zurücknehmen auf Anfrage: ein und zwei Halbzüge', async () => {
  const { w, b } = await paar();
  w.sende({ t: 'zuruecknehmen' });
  await w.fehler('zu-frueh');
  await spiele(w, b, ['e2e4']);
  w.sende({ t: 'zuruecknehmen' });
  await b.warte('stand', (s) => s.angebote.zuruecknehmen === 'w');
  b.sende({ t: 'antwort', art: 'zuruecknehmen', ja: true });
  assert.deepEqual((await w.warte('stand', (s) => !s.angebote.zuruecknehmen)).zuege, []);
  await b.warte('stand', (s) => !s.zuege.length);
  await spiele(w, b, ['d2d4', 'd7d5']);
  w.sende({ t: 'zuruecknehmen' });
  await b.warte('stand', (s) => s.angebote.zuruecknehmen === 'w');
  b.sende({ t: 'antwort', art: 'zuruecknehmen', ja: true });
  await w.warte('stand', (s) => s.zuege.length === 0);
  await b.warte('stand', (s) => s.zuege.length === 0);
  await spiele(w, b, ['c2c4']);
});

test('Aufgabe, dann Revanche mit Farbwechsel, Chat', async () => {
  const { w, b } = await paar();
  await spiele(w, b, ['e2e4', 'e7e5']);
  b.sende({ t: 'chat', text: '  Gut\u0000 <b>gespielt</b>\u202E ' });
  const c = await w.warte('chat');
  assert.deepEqual([c.von, c.name, c.text, c.eigen], ['b', 'Bernd (Gast)', 'Gut <b>gespielt</b>', false]);
  b.sende({ t: 'revanche' });
  await b.fehler('laeuft-noch');
  b.sende({ t: 'aufgeben' });
  const s = await w.warte('stand', (x) => x.status === 'ende');
  assert.deepEqual([s.ergebnis, s.grund], ['1-0', 'aufgabe']);
  w.sende({ t: 'revanche' });
  await b.warte('stand', (x) => x.angebote.revanche === 'w');
  b.sende({ t: 'antwort', art: 'revanche', ja: true });
  const neu = await w.warte('stand', (x) => x.partie === 2);
  assert.deepEqual([neu.du, neu.status, neu.zuege.length], ['b', 'laeuft', 0]);
  await b.warte('stand', (x) => x.partie === 2);
  b.zug(0, 'e2e4', 1);
  await b.fehler('veraltet'); // Nachzügler der alten Partie
  await spiele(b, w, ['e2e4', 'c7c5'], 0, 2);
});

test('Aufgabe vor dem ersten eigenen Zug ist ein Abbruch', async () => {
  const { w, b } = await paar();
  b.sende({ t: 'aufgeben' });
  assert.deepEqual((({ ergebnis, grund }) => [ergebnis, grund])(await w.warte('stand', (s) => s.status === 'ende')), ['*', 'abbruch']);
});

test('Wiederverbindung mit Token, Anwesenheit, Verdrängen des alten Fensters', async () => {
  const { w, b, code, tokenW } = await paar();
  await spiele(w, b, ['e2e4']);
  w.close();
  const weg = await b.warte('stand', (s) => !s.spieler.w.da);
  assert.ok(weg.spieler.w.fristMs > 290_000);
  const w2 = await verbinde(code, { token: tokenW });
  const s = await w2.warte('stand');
  assert.deepEqual([s.du, s.zuege], ['w', ['e2e4']]);
  await b.warte('stand', (x) => x.spieler.w.da);
  const w3 = await verbinde(code, { token: tokenW });
  assert.equal(await w2.zu, 4001);
  await w3.warte('stand', (x) => x.du === 'w' && x.spieler.w.da);
  await spiele(w3, b, ['e7e5'], 1);
});

test('Zweiter Tab mit gemeinsamem Token bekommt den freien Platz', async () => {
  const raum = await raumAnlegen();
  const w = await verbinde(raum.code, { token: raum.token });
  await w.warte('stand');
  const b = await verbinde(raum.code, { token: raum.token, weich: true, name: 'Ich auch' });
  assert.equal((await b.warte('willkommen')).du, 'b');
  assert.equal((await w.warte('stand', (s) => s.status === 'laeuft')).du, 'w');
});

test('Zuschauer sehen alles, können aber nichts', async () => {
  const { w, b, code } = await paar();
  const z = await verbinde(code, { name: 'Zoe', token: 'f'.repeat(48) });
  assert.equal((await z.warte('willkommen')).du, null);
  await w.warte('stand', (s) => s.zuschauer === 1);
  z.zug(0, 'e2e4');
  await z.fehler('zuschauer');
  for (const t of ['aufgeben', 'remis', 'zuruecknehmen', 'revanche']) { z.sende({ t }); await z.fehler('zuschauer'); }
  z.sende({ t: 'chat', text: 'Dame nach h5!' });
  await z.fehler('zuschauer');
  w.zug(0, 'e2e4');
  await z.warte('zug', (n) => n.uci === 'e2e4');
  z.close();
  await b.warte('stand', (s) => s.zuschauer === 0);
});

test('Kontoname kommt vom Server, Vortäuschen misslingt', async () => {
  const antwort = await fetch(`${BASIS}/api/konto/registrieren`, {
    method: 'POST', headers: { origin: BASIS, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Magnolia', passwort: 'korrekt-pferd-batterie' }),
  });
  assert.ok(antwort.ok, `${antwort.status} ${await antwort.clone().text()}`);
  const cookie = antwort.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  const raum = await raumAnlegen({ name: 'Magnolia' });
  const luegner = await verbinde(raum.code, { token: raum.token });
  await luegner.warte('stand');
  const echt = await verbinde(raum.code, { name: 'Jemand anders' }, { cookie });
  const s = await echt.warte('stand', (x) => x.status === 'laeuft');
  assert.deepEqual([s.spieler.w.name, s.spieler.w.konto], ['Magnolia (Gast)', false]);
  assert.deepEqual([s.spieler.b.name, s.spieler.b.konto], ['Magnolia', true]);

  // Der interne Kopf darf von außen nichts bewirken.
  const kopf = { 'x-schach-konto': encodeURIComponent('{"id":"1","name":"Magnolia"}') };
  const raum2 = await raumAnlegen();
  const w = await verbinde(raum2.code, { token: raum2.token });
  await w.warte('stand');
  const falsch = await verbinde(raum2.code, { name: 'Magnolia' }, kopf);
  const t = await falsch.warte('stand', (x) => x.status === 'laeuft');
  assert.deepEqual([t.spieler.b.name, t.spieler.b.konto], ['Magnolia (Gast)', false]);
});

test('Zurückgezogene Einladung löscht den Raum', async () => {
  const raum = await raumAnlegen();
  const w = await verbinde(raum.code, { token: raum.token });
  await w.warte('stand');
  w.sende({ t: 'aufgeben' });
  assert.equal(await w.zu, 4404);
  assert.equal(await new Client(`/api/raum/${raum.code}/ws`).zu, 4404);
});

test('Defekte und riesige Nachrichten schaden der Partie nicht', async () => {
  const { w, b, code } = await paar();
  const boese = ['', '{', 'null', '[]', '"zug"', '{"t":5}', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"zug"}',
    '{"t":"zug","partie":1,"ply":0,"uci":{"a":1}}', '{"t":"zug","partie":1,"ply":"0","uci":"e2e4"}', '{"t":"antwort","art":"__proto__","ja":true}',
    '{"t":"chat","text":{"x":1}}', 'x'.repeat(3000), 'x'.repeat(900_000)];
  for (const n of boese) {
    w.sende(n);
    await w.warte('fehler');
    await ruhe(60);
  }
  w.ws.send(new Uint8Array([1, 2, 3]));
  await w.fehler('ungueltig');
  const fremd = new Client(`/api/raum/${code}/ws`);
  await fremd.offen;
  fremd.sende({ t: 'zug', partie: 1, ply: 0, uci: 'e2e4' });
  await fremd.fehler('nicht-angemeldet');
  for (let i = 0; i < 90; i++) fremd.sende({ t: 'unfug' });
  assert.equal(await fremd.zu, 4429, 'Dauerfeuer wird getrennt');
  await spiele(w, b, ['e2e4', 'e7e5']);
});

test('Schnellpartie paart zwei Spieler gleicher Zeitkontrolle', async () => {
  const suche = async (abfrage, name) => {
    const c = new Client(`/api/schnell/ws${abfrage}`);
    await c.offen;
    c.sende({ t: 'hallo', name });
    return c;
  };
  const allein = await suche('?base=60000&inc=0', 'Allein');
  assert.equal((await allein.warte('warte')).anzahl, 1);
  const getrennt = await suche('?base=300000&inc=0', 'Weg');
  await getrennt.warte('warte');
  getrennt.close();
  await getrennt.zu;
  await ruhe(200);
  const x = await suche('?base=300000&inc=0', 'Xaver');
  assert.equal((await x.warte('warte')).anzahl, 1, 'getrennte Spieler warten nicht mehr');
  const y = await suche('?base=300000&inc=0', 'Yvonne');
  const [px, py] = await Promise.all([x.warte('gepaart'), y.warte('gepaart')]);
  assert.equal(px.code, py.code);
  assert.notEqual(px.farbe, py.farbe);
  assert.notEqual(px.token, py.token);
  const [cx, cy] = await Promise.all([px, py].map((p) => verbinde(p.code, { token: p.token })));
  const s = await cx.warte('stand', (n) => n.spieler.w.da && n.spieler.b.da);
  assert.equal(s.du, px.farbe);
  assert.deepEqual(s.zeit, { baseMs: 300000, incMs: 0 });
  await cy.warte('stand');
  await (px.farbe === 'w' ? spiele(cx, cy, ['e2e4']) : spiele(cy, cx, ['e2e4']));
  await assert.rejects(new Client('/api/schnell/ws?base=1').offen);
  allein.close();
});

test('Client der App: Partie über Abriss hinweg, Suche', async (t) => {
  const optionen = { basis: BASIS, WebSocketKlasse: WebSocket };
  const naechstes = (ziel, name, passt = () => true) => new Promise((ok, nein) => {
    const uhr = setTimeout(() => nein(new Error(`Ereignis ${name} blieb aus`)), 8000);
    ziel.addEventListener(name, function horche({ detail }) {
      if (!passt(detail)) return;
      clearTimeout(uhr);
      ziel.removeEventListener(name, horche);
      ok(detail);
    });
  });
  const raum = await erstelleRaum({ farbe: 'w', zeit: { baseMs: 60000, incMs: 0 }, name: 'App' }, optionen);
  const a = new OnlineRaum({ code: raum.code, token: raum.token }, optionen);
  t.after(() => a.schliesse());
  await naechstes(a, 'stand');
  const b = new OnlineRaum({ code: raum.code, name: 'Gegner' }, optionen);
  t.after(() => b.schliesse());
  await naechstes(a, 'stand', (s) => s.status === 'laeuft');
  const zug = naechstes(b, 'zug');
  assert.equal(a.zug(1, 0, 'e2e4'), true);
  assert.equal((await zug).uci, 'e2e4');
  const wieder = naechstes(b, 'stand', (s) => s.du === 'b' && s.zuege.length === 1);
  b.leitung.ws.close(); // Abriss: muss sich mit dem Token von selbst wieder an denselben Platz setzen
  await wieder;
  assert.ok(a.latenz >= 0 && a.latenz < 500);

  const suchen = ['S1', 'S2'].map((name) => new Suche({ zeit: { baseMs: 900000, incMs: 10000 }, name }, optionen));
  const [p, q] = await Promise.all(suchen.map((s) => naechstes(s, 'gepaart')));
  assert.equal(p.code, q.code);

  const falsch = new OnlineRaum({ code: 'ACDEFG' }, optionen);
  assert.equal((await naechstes(falsch, 'beendet')).code, 'raum-unbekannt');
});

test('Abwesenheit: Verlust nach 60 s, auch wenn der Raum zwischendurch ruht', { timeout: 100_000 }, async () => {
  const { w, b } = await paar({ zeit: { baseMs: 600000, incMs: 0 } });
  await spiele(w, b, ['e2e4', 'e7e5']);
  w.close();
  const start = Date.now();
  const weg = await b.warte('stand', (s) => !s.spieler.w.da);
  assert.ok(weg.spieler.w.fristMs > 55_000 && weg.spieler.w.fristMs <= 60_000);
  const s = await b.warte('stand', (x) => x.status === 'ende', 75_000);
  assert.deepEqual([s.ergebnis, s.grund], ['0-1', 'abwesend']);
  assert.ok(Date.now() - start > 58_000);
});
