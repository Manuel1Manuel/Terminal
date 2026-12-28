// Startet das Kontensystem lokal in workerd und prüft es über HTTP. Nur erfundene Testdaten.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.KONTEN_PORT ?? 8793);
const BASIS = `http://127.0.0.1:${PORT}`;
const wurzel = fileURLToPath(new URL('..', import.meta.url));
const projekt = mkdtempSync(join(tmpdir(), 'konten-'));
const ruhe = (ms) => new Promise((r) => setTimeout(r, ms));
const geheimes = []; // alles, was weder in der Datenbank noch im Protokoll auftauchen darf
let server;
let ausgabe = '';

// Eigene Einstiegsdatei: Nur der Test darf in die Datenbank sehen, IPs vorgeben und HTTPS nachstellen.
const EINSTIEG = `
import { Konten as Echt, behandleKonto, leseSitzung, istNameVergeben, ipMerkmal } from './worker/konten.js';
import { pruefeName, pruefePasswort, vergleichsform } from './worker/konten-regeln.js';
import { PERSONAS } from './public/js/bots/personas.js';
export class Konten extends Echt {
  async testSql(befehl, werte) { return JSON.parse(JSON.stringify(this.ctx.storage.sql.exec(befehl, ...werte).toArray(), (k, v) => v instanceof ArrayBuffer ? 'hex:' + new Uint8Array(v).toHex() : v)); }
  async testAlarm() { await this.alarm(); return this.ctx.storage.getAlarm(); }
}
export default { async fetch(request, env, ctx) {
  const url = new URL(request.url);
  const objekt = env.KONTEN.get(env.KONTEN.idFromName('alle'));
  if (url.pathname === '/test/sql') { const { befehl, werte } = await request.json(); return Response.json(await objekt.testSql(befehl, werte)); }
  if (url.pathname === '/test/alarm') return Response.json(await objekt.testAlarm());
  if (url.pathname === '/test/wer') return Response.json(await leseSitzung(request, env));
  if (url.pathname === '/test/vergeben') return Response.json(await istNameVergeben(url.searchParams.get('name'), env));
  if (url.pathname === '/test/regeln') {
    const { namen = [], passwoerter = [], ips = [] } = await request.json();
    return Response.json({ namen: namen.map((n) => pruefeName(n)), formen: namen.map(vergleichsform), passwoerter: passwoerter.map(([p, n]) => pruefePasswort(p, n)), ips: ips.map(ipMerkmal), bots: PERSONAS.map((p) => pruefeName(p.name)) });
  }
  const kopf = new Headers(request.headers);
  if (kopf.has('x-test-ip')) kopf.set('cf-connecting-ip', kopf.get('x-test-ip'));
  const ziel = kopf.has('x-test-https') ? 'https://schach.example.com' + url.pathname : request.url;
  return behandleKonto(new Request(ziel, new Request(request, { headers: kopf })), env, ctx);
} };`;

const CONFIG = `
name = "konten-test"
main = "einstieg.js"
compatibility_date = "2026-12-17"
[[durable_objects.bindings]]
name = "KONTEN"
class_name = "Konten"
[[migrations]]
tag = "v1"
new_sqlite_classes = ["Konten"]
`;

before(async () => {
  for (const teil of ['worker', 'public/js/bots/personas.js', 'package.json']) {
    mkdirSync(dirname(join(projekt, teil)), { recursive: true });
    cpSync(join(wurzel, teil), join(projekt, teil), { recursive: true });
  }
  symlinkSync(join(wurzel, 'node_modules'), join(projekt, 'node_modules'));
  writeFileSync(join(projekt, 'einstieg.js'), EINSTIEG);
  writeFileSync(join(projekt, 'wrangler.toml'), CONFIG);
  server = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', join(projekt, 'zustand'), '--inspector-port', '0', '--show-interactive-dev-session=false'], {
    cwd: projekt, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { ausgabe += d; });
  const ende = Date.now() + 90_000;
  for (;;) {
    if (server.exitCode !== null || Date.now() > ende) throw new Error(`wrangler dev startet nicht:\n${ausgabe}`);
    try { if ((await fetch(`${BASIS}/api/konto/status`)).status === 200) return; } catch { /* noch nicht bereit */ }
    await ruhe(300);
  }
});

after(async () => {
  const beendet = new Promise((r) => server.once('exit', r));
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* schon weg */ }
  await Promise.race([beendet, ruhe(5000)]);
  try { process.kill(-server.pid, 'SIGKILL'); } catch { /* sauber beendet */ }
  rmSync(projekt, { recursive: true, force: true });
});

let ipZaehler = 0;
const neueIp = () => `198.51.${100 + Math.floor(ipZaehler / 250)}.${1 + (ipZaehler++ % 250)}`;

/** Ein Browser: merkt sich Cookies und hat eine eigene IP. */
class Browser {
  constructor(ip = neueIp()) { this.ip = ip; this.kekse = {}; }

  get cookie() { return Object.entries(this.kekse).map(([k, v]) => `${k}=${v}`).join('; '); }

  async roh(weg, optionen = {}) {
    const r = await fetch(`${BASIS}/api/konto/${weg}`, { ...optionen, headers: { 'x-test-ip': this.ip, ...(this.cookie ? { cookie: this.cookie } : {}), ...optionen.headers } });
    this.gesetzt = r.headers.getSetCookie();
    for (const zeile of this.gesetzt) {
      const [, name, wert] = /^([^=]+)=([^;]*)/.exec(zeile);
      if (wert) { this.kekse[name] = wert; geheimes.push(wert); } else delete this.kekse[name];
    }
    return { status: r.status, kopf: r.headers, ...(await r.json()) };
  }

  post(weg, daten = {}, kopf = {}) {
    return this.roh(weg, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASIS, ...kopf }, body: typeof daten === 'string' ? daten : JSON.stringify(daten) });
  }

  status() { return this.roh('status'); }
}

const sql = async (befehl, ...werte) => (await fetch(`${BASIS}/test/sql`, { method: 'POST', body: JSON.stringify({ befehl, werte }) })).json();
const wer = async (b) => (await fetch(`${BASIS}/test/wer`, { headers: { cookie: b.cookie } })).json();
const PASSWORT = 'Laterne-Moos-Kiesel-41';
geheimes.push(PASSWORT);

async function neuesKonto(name, passwort = PASSWORT) {
  const b = new Browser();
  const r = await b.post('registrieren', { name, passwort });
  assert.equal(r.status, 201, JSON.stringify(r));
  geheimes.push(passwort, r.code, r.code.replaceAll('-', ''));
  return { b, code: r.code, name };
}

test('Namens- und Passwortregeln', async () => {
  const namen = ['Jürgen_7', 'ab', 'a'.repeat(21), 'mit leer', '_vorn', 'Аdam', 'Admin', 'admin_1', '4dm1n', 'GAST', 'emil', 'Em1l', 'Emil_88', 'Badminton', '<b>x</b>', 'ﬁnn'];
  const passwoerter = [['kurz', 'Mia'], ['1234567890', 'Mia'], ['Passwort123', 'Mia'], ['Passwort123!', 'Mia'], ['aaaaaaaaaaaaaa', 'Mia'], ['MaxMustermann12', 'MaxMustermann'], ['x'.repeat(100) + 'abc'.repeat(60), 'Mia'], ['laterne moos kiesel', 'Mia'], ['äöüßäöüß12', 'Mia'], ['ghijklmnopq', 'Mia']];
  const ips = ['203.0.113.9', '2001:db8:0:1:aaaa::1', '2001:0db8:0000:0001:bbbb:1:2:3', '2001:db8::1', '::1', null, '::ffff:203.0.113.9'];
  const r = await (await fetch(`${BASIS}/test/regeln`, { method: 'POST', body: JSON.stringify({ namen, passwoerter, ips }) })).json();
  assert.deepEqual(r.namen.map((n) => n.fehler?.code ?? 'ok'), ['ok', 'name-kurz', 'name-lang', 'name-zeichen', 'name-zeichen', 'name-zeichen', 'name-gesperrt', 'name-gesperrt', 'name-gesperrt', 'name-gesperrt', 'name-gesperrt', 'name-gesperrt', 'ok', 'ok', 'name-zeichen', 'ok']);
  assert.equal(r.formen[0], 'jürgen_7');
  assert.deepEqual(r.passwoerter.map((p) => p?.code ?? 'ok'), ['passwort-kurz', 'passwort-haeufig', 'passwort-haeufig', 'passwort-haeufig', 'passwort-haeufig', 'passwort-name', 'passwort-lang', 'ok', 'ok', 'passwort-haeufig']);
  assert.ok(r.bots.length >= 8 && r.bots.every((b) => b.fehler?.code === 'name-gesperrt'), 'alle Botnamen gesperrt');
  assert.equal(r.ips[1], r.ips[2]);
  assert.notEqual(r.ips[1], r.ips[3]);
  assert.deepEqual([r.ips[0], r.ips[5], r.ips[6]], ['203.0.113.9', 'lokal', '203.0.113.9']);
});

test('Registrieren, Sitzung, Abmelden, Anmelden', async () => {
  const { b, code } = await neuesKonto('Mira');
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(b.gesetzt.length, 2);
  for (const z of b.gesetzt) assert.match(z, /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  assert.match(b.gesetzt[0], /^sitzung=[\w-]{43}; .*Max-Age=2592000$/);

  const s = await b.status();
  assert.deepEqual(s.nutzer, { name: 'Mira' });
  assert.equal(s.kopf.get('cache-control'), 'no-store');
  const w = await wer(b);
  assert.equal(w.name, 'Mira');
  assert.deepEqual(Object.keys(w), ['id', 'name']);

  const alt = { ...b.kekse };
  assert.equal((await b.post('abmelden')).status, 200);
  assert.equal(b.kekse.sitzung, undefined);
  b.kekse = alt; // der alte Token darf auch von Hand nicht mehr gehen
  assert.equal((await b.status()).nutzer, null);
  assert.equal(await wer(b), null);

  const neu = new Browser();
  const falsch = await neu.post('anmelden', { name: 'Mira', passwort: 'ganz falsches Passwort' });
  const unbekannt = await neu.post('anmelden', { name: 'NiemandDa', passwort: 'ganz falsches Passwort' });
  assert.equal(falsch.status, 401);
  assert.deepEqual([falsch.fehler, falsch.text], [unbekannt.fehler, unbekannt.text]);
  assert.deepEqual(neu.kekse, {});
  const richtig = await neu.post('anmelden', { name: 'MIRA', passwort: PASSWORT });
  assert.deepEqual(richtig.nutzer, { name: 'Mira' });
  assert.deepEqual(Object.keys(await wer({ cookie: 'sitzung=quatsch' }) ?? {}), []);
});

test('Umlaute im Passwort: zerlegte und zusammengesetzte Form gelten gleich', async () => {
  const p = 'Grüne Käsebröter';
  await neuesKonto('Umlaut', p.normalize('NFC'));
  geheimes.push(p.normalize('NFD'));
  assert.equal((await new Browser().post('anmelden', { name: 'Umlaut', passwort: p.normalize('NFD') })).status, 200);
});

test('Namenskollision: Varianten und gleichzeitig', async () => {
  await neuesKonto('Nils_Olin');
  const b = new Browser();
  for (const name of ['nils_olin', 'NILS_OLIN', 'N1ls-0lin', 'Nlls_Olin', 'Níls_Olin']) {
    const r = await b.post('registrieren', { name, passwort: PASSWORT });
    assert.deepEqual([r.status, r.fehler, r.feld], [409, 'name-vergeben', 'name'], name);
    assert.equal((await b.post('name-pruefen', { name })).frei, false);
  }
  assert.deepEqual((({ frei }) => ({ frei }))(await b.post('name-pruefen', { name: 'Nils_Olaf' })), { frei: true });
  assert.equal((await b.post('name-pruefen', { name: 'Theodora' })).grund, 'name-gesperrt');

  const rennen = await Promise.all(['Rennfahrer', 'rennfahrer', 'RENNFAHRER', 'Rennfahrer', 'renn-fahrer'].map((name) => new Browser().post('registrieren', { name, passwort: PASSWORT })));
  for (const r of rennen) if (r.code) geheimes.push(r.code);
  assert.deepEqual(rennen.slice(0, 4).map((r) => r.status).sort(), [201, 409, 409, 409]);
  assert.equal(rennen[4].status, 201, 'mit Strich ist es ein anderer Name');
  assert.equal((await sql("SELECT COUNT(*) AS n FROM konten WHERE form = 'rennfahrer'"))[0].n, 1);

  assert.equal(await (await fetch(`${BASIS}/test/vergeben?name=nils_0lin`)).json(), true);
  assert.equal(await (await fetch(`${BASIS}/test/vergeben?name=Unbenutzt`)).json(), false);
});

test('Fremde Herkunft und falsches Format', async () => {
  const { b } = await neuesKonto('Herkunft');
  for (const origin of ['https://boese.example.com', 'null', `http://127.0.0.1:${PORT + 1}`, `${BASIS}.example.com`]) {
    assert.equal((await b.post('abmelden', {}, { origin })).status, 403, origin);
  }
  // wrangler dev schreibt Origin bei gleichem Host um, deshalb das falsche Schema am nachgestellten HTTPS-Host prüfen.
  assert.equal((await b.post('abmelden', {}, { 'x-test-https': '1', origin: 'http://schach.example.com' })).status, 403);
  assert.equal((await b.roh('abmelden', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, 'ohne Origin');
  assert.equal((await b.post('abmelden', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  for (const typ of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp']) assert.equal((await b.post('abmelden', {}, { 'content-type': typ })).status, 415);
  assert.equal((await b.status()).nutzer.name, 'Herkunft', 'noch angemeldet');
  assert.equal((await b.roh('abmelden')).status, 405);
  assert.equal((await b.post('gibtsnicht')).status, 404);
});

test('Kaputte und riesige Anfragen', async () => {
  const b = new Browser();
  for (const k of ['', '{', 'null', '[]', '"x"', '{}', '{"name":"Abc"}', '{"name":1,"passwort":"x"}', '{"name":{"a":1},"passwort":"xxxxxxxxxxxx"}', '{"name":"Abcd","passwort":"xxxxxxxxxxxx","rolle":"admin"}', '{"name":"Abcd","__proto__":{"passwort":"xxxxxxxxxxxx"}}', `{"name":"Abcd","passwort":"${'x'.repeat(1025)}"}`, '{"name":"Abcd","passwort":"\\ud800xxxxxxxxxxx"}']) {
    const r = await b.post('registrieren', k);
    assert.deepEqual([r.status, r.fehler], [400, 'ungueltig'], k.slice(0, 60));
  }
  assert.equal((await b.post('registrieren', JSON.stringify({ name: 'Abcd', passwort: 'x'.repeat(9000) }))).status, 413);
  const ohneLaenge = await new Promise((ok, nein) => {
    const r = httpRequest(`${BASIS}/api/konto/registrieren`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASIS, 'transfer-encoding': 'chunked' } }, (a) => { a.resume(); ok(a.statusCode); });
    r.on('error', nein);
    for (let i = 0; i < 20; i++) r.write(' '.repeat(1000));
    r.end();
  });
  assert.equal(ohneLaenge, 413);
  const ungueltigesUtf8 = await b.roh('anmelden', { method: 'POST', headers: { 'content-type': 'application/json', origin: BASIS }, body: new Uint8Array([0x22, 0xff, 0xfe, 0x22]) });
  assert.equal(ungueltigesUtf8.status, 400);
  const einschleusung = await b.post('anmelden', { name: "x' OR 1=1 --", passwort: "' OR '1'='1" });
  assert.equal(einschleusung.status, 401);
  assert.equal((await b.post('anmelden', { name: 'Mira', passwort: '😀'.repeat(400) })).status, 401);
});

test('Ratenbegrenzung: bremst Rater, sperrt den Besitzer nicht aus', async () => {
  const { b: besitzer, name } = await neuesKonto('Zielperson');
  await besitzer.post('abmelden');
  const rater = new Browser();
  const antworten = await Promise.all(Array.from({ length: 12 }, (_, i) => rater.post('anmelden', { name, passwort: `geratenes Wort ${i}` })));
  assert.equal(antworten.filter((r) => r.status === 401).length, 8, 'auch gleichzeitige Versuche zählen');
  const zu = antworten.find((r) => r.status === 429);
  assert.equal(zu.fehler, 'zu-viele');
  assert.ok(Number(zu.kopf.get('retry-after')) > 0);
  assert.equal((await rater.post('anmelden', { name, passwort: PASSWORT })).status, 429);
  assert.equal((await rater.post('anmelden', { name: 'ZIELPERS0N', passwort: PASSWORT })).status, 429, 'Schreibweise umgeht nichts');

  // Viele IPs zusammen erschöpfen den Zähler des Kontos: neue Geräte warten, das bekannte nicht.
  await sql("UPDATE zaehler SET anzahl = 100 WHERE schluessel LIKE 'anmeldenKonto:%'");
  assert.equal((await new Browser().post('anmelden', { name, passwort: PASSWORT })).status, 429);
  assert.equal((await besitzer.post('anmelden', { name, passwort: PASSWORT })).status, 200);
  const gefaelscht = new Browser();
  gefaelscht.kekse.geraet = `${besitzer.kekse.geraet.slice(0, -4)}AAAA`;
  assert.equal((await gefaelscht.post('anmelden', { name, passwort: PASSWORT })).status, 429);

  // Nach Ablauf des Fensters geht es wieder.
  await sql('UPDATE zaehler SET ablauf = 1');
  assert.equal((await rater.post('anmelden', { name, passwort: PASSWORT })).status, 200);
});

test('Ratenbegrenzung: Registrierung und Bestätigung', async () => {
  const b = new Browser();
  await neuesKonto('Vielfach');
  let letzte;
  for (let i = 0; i < 31; i++) letzte = await b.post('registrieren', { name: 'Vielfach', passwort: PASSWORT });
  assert.equal(letzte.status, 429);
  const { b: c } = await neuesKonto('Bestaetiger');
  for (let i = 0; i < 10; i++) assert.equal((await c.post('loeschen', { passwort: 'falsches Passwort' })).fehler, 'passwort-falsch');
  assert.equal((await c.post('loeschen', { passwort: PASSWORT })).status, 429);
  assert.equal((await c.status()).nutzer.name, 'Bestaetiger');
});

test('Passwort ändern und überall abmelden beenden andere Sitzungen', async () => {
  const { b, name } = await neuesKonto('Wechsler');
  const zweit = new Browser();
  await zweit.post('anmelden', { name, passwort: PASSWORT });
  assert.equal((await zweit.post('passwort', { passwort: 'falsches Passwort', neu: 'Neues Wort 2026 Birke' })).status, 403);
  assert.equal((await zweit.post('passwort', { passwort: PASSWORT, neu: 'kurz' })).fehler, 'passwort-kurz');
  const neu = 'Neues Wort 2026 Birke';
  geheimes.push(neu);
  const alterToken = zweit.kekse.sitzung;
  assert.equal((await zweit.post('passwort', { passwort: PASSWORT, neu })).status, 200);
  assert.notEqual(zweit.kekse.sitzung, alterToken);
  assert.equal((await zweit.status()).nutzer.name, name);
  assert.equal((await b.status()).nutzer, null);
  assert.equal((await new Browser().post('anmelden', { name, passwort: PASSWORT })).status, 401);
  const dritt = new Browser();
  assert.equal((await dritt.post('anmelden', { name, passwort: neu })).status, 200);
  assert.equal((await dritt.post('ueberall-abmelden')).status, 200);
  assert.deepEqual(dritt.kekse, {});
  assert.equal((await zweit.status()).nutzer, null);
  assert.equal((await zweit.post('passwort', { passwort: neu, neu: PASSWORT })).fehler, 'nicht-angemeldet');
});

test('Wiederherstellungscode: einmal gültig, danach ein neuer', async () => {
  const { b, code, name } = await neuesKonto('Vergesslich');
  const neu = 'Endlich gemerkt: Ahorn';
  geheimes.push(neu);
  const fremd = new Browser();
  const falsch = await fremd.post('zuruecksetzen', { name, code: '0000-0000-0000-0000-0000-0000', neu });
  const ohneKonto = await fremd.post('zuruecksetzen', { name: 'GibtEsNicht', code, neu });
  const unsinn = await fremd.post('zuruecksetzen', { name, code: 'abc', neu });
  assert.equal(falsch.status, 401);
  assert.deepEqual([falsch.text, falsch.text], [ohneKonto.text, unsinn.text]);
  assert.equal((await fremd.post('zuruecksetzen', { name, code, neu: 'kurz' })).fehler, 'passwort-kurz');

  // Zwei gleichzeitige Einlösungen, abgetippt mit Kleinbuchstaben, Leerzeichen, O statt 0 und l statt 1
  const getippt = code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l');
  const [x, y] = [new Browser(), new Browser()];
  const beide = await Promise.all([x, y].map((g) => g.post('zuruecksetzen', { name, code: getippt, neu })));
  assert.deepEqual(beide.map((r) => r.status).sort(), [200, 401]);
  const sieger = beide.find((r) => r.status === 200);
  geheimes.push(sieger.code);
  assert.notEqual(sieger.code, code);
  assert.equal((await (beide[0] === sieger ? x : y).status()).nutzer.name, name);
  assert.equal((await b.status()).nutzer, null, 'alte Sitzung beendet');
  assert.equal((await fremd.post('zuruecksetzen', { name, code, neu })).status, 401, 'alter Code verbraucht');
  assert.equal((await new Browser().post('anmelden', { name, passwort: PASSWORT })).status, 401);
  assert.equal((await new Browser().post('anmelden', { name, passwort: neu })).status, 200);
  assert.equal((await new Browser().post('zuruecksetzen', { name, code: sieger.code, neu: PASSWORT })).status, 200, 'neuer Code gilt');
});

test('Neuer Code nur mit Passwort, alter wird ungültig; Code-Versuche sind begrenzt', async () => {
  const { b, code, name } = await neuesKonto('Codewechsel');
  assert.equal((await new Browser().post('code-neu', { passwort: PASSWORT })).fehler, 'nicht-angemeldet');
  assert.equal((await b.post('code-neu', { passwort: 'falsches Passwort' })).status, 403);
  const r = await b.post('code-neu', { passwort: PASSWORT });
  assert.equal(r.status, 200);
  geheimes.push(r.code);
  const fremd = new Browser();
  for (let i = 0; i < 8; i++) assert.equal((await fremd.post('zuruecksetzen', { name, code, neu: PASSWORT })).status, 401);
  assert.equal((await fremd.post('zuruecksetzen', { name, code: r.code, neu: PASSWORT })).status, 429);
  assert.equal((await new Browser().post('zuruecksetzen', { name, code: r.code, neu: PASSWORT })).status, 200, 'andere IP bleibt frei');
});

test('Ablauf, gleitende Verlängerung, Aufräumen', async () => {
  const { b, name } = await neuesKonto('Ablaeufer');
  const [{ id }] = await sql('SELECT id FROM konten WHERE name = ?', name);
  const TAG = 86_400_000;
  await sql('UPDATE sitzungen SET zuletzt = ?, ablauf = ? WHERE konto = ?', Date.now() - 2 * TAG, Date.now() + 28 * TAG, id);
  await b.status();
  assert.match(b.gesetzt[0] ?? '', /^sitzung=.*Max-Age=2592000/);
  assert.ok((await sql('SELECT ablauf FROM sitzungen WHERE konto = ?', id))[0].ablauf > Date.now() + 29.9 * TAG);
  await b.status();
  assert.equal(b.gesetzt.length, 0, 'höchstens einmal am Tag');

  await sql('UPDATE sitzungen SET ablauf = ? WHERE konto = ?', Date.now() - 1, id);
  assert.equal((await b.status()).nutzer, null);
  await sql('UPDATE zaehler SET ablauf = 1');
  const naechster = await (await fetch(`${BASIS}/test/alarm`)).json();
  assert.equal((await sql('SELECT COUNT(*) AS n FROM sitzungen WHERE konto = ?', id))[0].n, 0);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM zaehler'))[0].n, 0);
  assert.equal((await sql("SELECT COUNT(*) AS n FROM geheimnisse WHERE name = 'zaehler'"))[0].n, 0, 'IP-Schlüssel verworfen');
  assert.ok(naechster > Date.now(), 'nächstes Aufräumen geplant');

  const viele = [];
  for (let i = 0; i < 22; i++) {
    const g = new Browser();
    assert.equal((await g.post('anmelden', { name, passwort: PASSWORT })).status, 200);
    viele.push(g);
  }
  assert.equal((await sql('SELECT COUNT(*) AS n FROM sitzungen WHERE konto = ?', id))[0].n, 20);
  assert.equal((await viele.at(-1).status()).nutzer.name, name);
  assert.equal((await viele[0].status()).nutzer, null);
});

test('Schwächer gehashte Konten werden beim Anmelden angehoben', async () => {
  const { name } = await neuesKonto('Altbestand');
  const { pbkdf2Sync, randomBytes } = await import('node:crypto');
  const salz = randomBytes(16);
  const hash = pbkdf2Sync(PASSWORT, salz, 100_000, 32, 'sha256');
  await sql(`UPDATE konten SET iterationen = 100000, runden = 1, salz = unhex('${salz.toString('hex')}'), hash = unhex('${hash.toString('hex')}') WHERE name = ?`, name);
  assert.equal((await new Browser().post('anmelden', { name, passwort: 'falsches Passwort' })).status, 401);
  assert.equal((await sql('SELECT runden FROM konten WHERE name = ?', name))[0].runden, 1);
  const b = new Browser();
  assert.equal((await b.post('anmelden', { name, passwort: PASSWORT })).status, 200);
  const [k] = await sql('SELECT iterationen, runden, hash FROM konten WHERE name = ?', name);
  assert.equal(k.iterationen * k.runden, 600_000);
  assert.notEqual(k.hash, `hex:${hash.toString('hex')}`);
  assert.equal((await b.status()).nutzer.name, name);
  assert.equal((await new Browser().post('anmelden', { name, passwort: PASSWORT })).status, 200);
});

test('Daten herunterladen und Konto löschen', async () => {
  const { b, name } = await neuesKonto('Loeschmich');
  assert.equal((await new Browser().roh('daten')).status, 401);
  const d = await b.roh('daten');
  assert.match(d.kopf.get('content-disposition'), /attachment/);
  assert.equal(d.konto.name, name);
  assert.equal(d.sitzungen.length, 1);
  assert.equal(d.sitzungen[0].diesesGeraet, true);
  assert.ok(!/hex:|hash"|salz/.test(JSON.stringify(d)));

  const zweit = new Browser();
  await zweit.post('anmelden', { name, passwort: PASSWORT });
  assert.equal((await b.post('loeschen', { passwort: 'falsches Passwort' })).status, 403);
  const [{ id }] = await sql('SELECT id FROM konten WHERE name = ?', name);
  assert.equal((await b.post('loeschen', { passwort: PASSWORT })).status, 200);
  assert.deepEqual(b.kekse, {});
  assert.equal((await zweit.status()).nutzer, null);
  assert.deepEqual(await sql('SELECT * FROM konten WHERE id = ?', id), []);
  assert.deepEqual(await sql('SELECT * FROM sitzungen WHERE konto = ?', id), []);
  assert.equal((await zweit.post('anmelden', { name, passwort: PASSWORT })).status, 401);
  await neuesKonto(name);
});

test('Cookies auf HTTPS: __Host- und Secure', async () => {
  const b = new Browser();
  const https = { 'x-test-https': '1', origin: 'https://schach.example.com' };
  const r = await b.post('registrieren', { name: 'Httpsler', passwort: PASSWORT }, https);
  assert.equal(r.status, 201);
  geheimes.push(r.code);
  assert.equal(b.gesetzt.length, 2);
  for (const z of b.gesetzt) assert.match(z, /^__Host-(sitzung|geraet)=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.equal((await b.roh('status', { headers: { 'x-test-https': '1' } })).nutzer.name, 'Httpsler');
});

test('Dauer: falscher Name und falsches Passwort sind nicht unterscheidbar', async (t) => {
  await neuesKonto('Stoppuhr');
  const messe = async (name) => {
    const b = new Browser();
    const start = performance.now();
    assert.equal((await b.post('anmelden', { name, passwort: 'falsches Passwort' })).status, 401);
    return performance.now() - start;
  };
  const da = [];
  const weg = [];
  for (let i = 0; i < 9; i++) { da.push(await messe('Stoppuhr')); weg.push(await messe('Ohnekonto')); }
  const mitte = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  t.diagnostic(`Median: Konto vorhanden ${mitte(da).toFixed(0)} ms, nicht vorhanden ${mitte(weg).toFixed(0)} ms`);
  assert.ok(Math.min(...weg) > Math.min(...da) * 0.6 && Math.min(...da) > Math.min(...weg) * 0.6);
});

test('Weder Datenbank noch Protokoll enthalten Geheimnisse im Klartext', async () => {
  const inhalt = JSON.stringify([await sql('SELECT * FROM konten'), await sql('SELECT * FROM sitzungen'), await sql('SELECT * FROM zaehler'), await sql('SELECT * FROM geheimnisse')]);
  assert.ok(inhalt.includes('Mira'), 'der Abzug ist echt');
  assert.ok(geheimes.length > 60);
  for (const g of new Set(geheimes)) {
    for (const form of [g, Buffer.from(g).toString('hex'), Buffer.from(g).toString('base64')]) {
      assert.ok(!inhalt.includes(form), 'Geheimnis in der Datenbank');
      assert.ok(!ausgabe.includes(form), 'Geheimnis im Protokoll');
    }
  }
  assert.ok(!/198\.51\./.test(inhalt), 'keine IP in der Datenbank');
  assert.ok(!/Konten: Fehler/.test(ausgabe), 'keine internen Fehler');
});
