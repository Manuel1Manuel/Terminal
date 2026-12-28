// HTTP-Seite des Kontensystems: Herkunft, Format und Cookies. Alles Fachliche steht in konten-objekt.js.
import { GERAET_MS, SITZUNG_MS } from './konten-objekt.js';

export { Konten } from './konten-objekt.js';

const KOPF = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
const MAX_KOERPER = 8192;
const MAX_FELD = 1024;

// Pfad -> Methode, Aktion im Durable Object, erwartete Textfelder
const WEGE = new Map(Object.entries({
  'status': { methode: 'GET', aktion: 'status' },
  'daten': { methode: 'GET', aktion: 'meineDaten' },
  'name-pruefen': { methode: 'POST', aktion: 'nameFrei', felder: ['name'] },
  'registrieren': { methode: 'POST', aktion: 'registrieren', felder: ['name', 'passwort'] },
  'anmelden': { methode: 'POST', aktion: 'anmelden', felder: ['name', 'passwort'] },
  'abmelden': { methode: 'POST', aktion: 'abmelden', felder: [] },
  'ueberall-abmelden': { methode: 'POST', aktion: 'ueberallAbmelden', felder: [] },
  'passwort': { methode: 'POST', aktion: 'passwortAendern', felder: ['passwort', 'neu'] },
  'code-neu': { methode: 'POST', aktion: 'neuerCode', felder: ['passwort'] },
  'zuruecksetzen': { methode: 'POST', aktion: 'zuruecksetzen', felder: ['name', 'code', 'neu'] },
  'loeschen': { methode: 'POST', aktion: 'loeschen', felder: ['passwort'] },
}));

function antwort(daten, status = 200, kopf = {}) {
  return new Response(JSON.stringify(daten), { status, headers: { ...KOPF, ...kopf } });
}
const fehler = (status, code, text, kopf) => antwort({ fehler: code, text }, status, kopf);

const istLokal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const konten = (env) => env.KONTEN.get(env.KONTEN.idFromName('alle'));

function liesCookie(request, name) {
  for (const teil of (request.headers.get('cookie') ?? '').split(';')) {
    const i = teil.indexOf('=');
    if (i > 0 && teil.slice(0, i).trim() === name) return teil.slice(i + 1).trim().slice(0, 200);
  }
  return null;
}

// Das Präfix __Host- verlangt Secure und damit HTTPS; auf localhost gibt es das nicht.
const cookieName = (url, name) => (istLokal(url) ? name : `__Host-${name}`);
const setzeCookie = (url, name, wert, ms) =>
  `${cookieName(url, name)}=${wert}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ms / 1000)}${istLokal(url) ? '' : '; Secure'}`;

/** IPv6-Anschlüsse bekommen ganze /64-Netze; gezählt wird deshalb das Netz, nicht die einzelne Adresse. */
export function ipMerkmal(ip) {
  if (!ip) return 'lokal';
  if (!ip.includes(':')) return ip;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  const [vorn, hinten] = ip.toLowerCase().split('%')[0].split('::');
  const a = vorn ? vorn.split(':') : [];
  const b = hinten ? hinten.split(':') : [];
  const alle = hinten === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${alle.slice(0, 4).map((t) => t.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const umstand = (request, url) => ({
  ip: ipMerkmal(request.headers.get('cf-connecting-ip')),
  sitzung: liesCookie(request, cookieName(url, 'sitzung')),
  geraet: liesCookie(request, cookieName(url, 'geraet')),
});

/** Browser senden Origin bei jedem POST. Fehlt sie oder ist sie fremd, wird nichts geändert. */
function eigeneHerkunft(request, url) {
  const seite = request.headers.get('sec-fetch-site');
  return request.headers.get('origin') === url.origin && (seite === null || seite === 'same-origin');
}

async function liesKoerper(request) {
  if (Number(request.headers.get('content-length')) > MAX_KOERPER) return null;
  if (!request.body) return '';
  const leser = request.body.getReader();
  const stuecke = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_KOERPER) {
      await leser.cancel();
      return null;
    }
    stuecke.push(value);
  }
  const alles = new Uint8Array(bytes);
  let stelle = 0;
  for (const s of stuecke) {
    alles.set(s, stelle);
    stelle += s.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(alles);
}

/** Genau die erwarteten Felder, alles Text. -> Objekt oder null */
function pruefeFelder(roh, felder) {
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return null;
  if (Object.keys(roh).length !== felder.length) return null;
  const daten = {};
  for (const f of felder) {
    const wert = Object.hasOwn(roh, f) ? roh[f] : undefined;
    if (typeof wert !== 'string' || wert.length > MAX_FELD || !wert.isWellFormed()) return null;
    daten[f] = wert;
  }
  return daten;
}

/** Alles unter /api/konto/ */
export async function behandleKonto(request, env, _ctx) {
  const url = new URL(request.url);
  const weg = url.pathname.startsWith('/api/konto/') ? WEGE.get(url.pathname.slice('/api/konto/'.length)) : undefined;
  if (!weg) return fehler(404, 'unbekannt', 'Nicht gefunden.');
  if (request.method !== weg.methode) return fehler(405, 'methode', `Nur ${weg.methode}.`, { allow: weg.methode });

  let daten = {};
  if (weg.methode === 'POST') {
    if (!eigeneHerkunft(request, url)) return fehler(403, 'herkunft', 'Anfrage von fremder Seite abgewiesen.');
    if ((request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fehler(415, 'format', 'Nur application/json.');
    }
    try {
      const text = await liesKoerper(request);
      if (text === null) return fehler(413, 'zu-gross', 'Anfrage zu groß.');
      daten = pruefeFelder(JSON.parse(text), weg.felder);
    } catch {
      return fehler(400, 'ungueltig', 'Kein gültiges JSON.');
    }
    if (!daten) return fehler(400, 'ungueltig', 'Unerwartete oder fehlende Angaben.');
  }

  let e;
  try {
    const u = umstand(request, url);
    // Ohne Cookie steht die Antwort fest; Gäste kosten so keinen Aufruf des Durable Objects.
    if (weg.aktion === 'status' && !u.sitzung) return antwort({ nutzer: null });
    e = await konten(env).aufruf(weg.aktion, daten, u);
  } catch (f) {
    console.error('Konten nicht erreichbar:', f?.name);
    return fehler(503, 'ueberlastet', 'Gerade nicht erreichbar. Bitte gleich noch einmal versuchen.', { 'retry-after': '5' });
  }

  const r = antwort(e.daten, e.status);
  if (e.warte) r.headers.set('retry-after', String(Math.ceil(e.warte / 1000)));
  if (e.sitzungNeu) r.headers.append('set-cookie', setzeCookie(url, 'sitzung', e.sitzungNeu, SITZUNG_MS));
  else if (e.sitzungWeg) r.headers.append('set-cookie', setzeCookie(url, 'sitzung', '', 0));
  if (e.geraetNeu) r.headers.append('set-cookie', setzeCookie(url, 'geraet', e.geraetNeu, GERAET_MS));
  else if (e.geraetWeg) r.headers.append('set-cookie', setzeCookie(url, 'geraet', '', 0));
  if (weg.aktion === 'meineDaten' && e.status === 200) r.headers.set('content-disposition', 'attachment; filename="schach-konto.json"');
  return r;
}

/**
 * Angemeldetes Konto zur Anfrage oder null. Auch für WebSocket-Upgrades; der Aufrufer muss dort Origin prüfen.
 * Ist das Kontensystem gestört, gilt die Anfrage als nicht angemeldet, damit Gäste weiterspielen können.
 */
export async function leseSitzung(request, env) {
  const { sitzung, ...rest } = umstand(request, new URL(request.url));
  if (!sitzung) return null;
  try {
    return await konten(env).aufruf('wer', {}, { ...rest, sitzung }).then((w) => (w && typeof w.id === 'string' ? w : null));
  } catch (f) {
    console.error('Konten nicht erreichbar:', f?.name);
    return null;
  }
}

/** Gehört dieser Name (oder ein zum Verwechseln ähnlicher) zu einem Konto? Reservierte Namen zählen nicht dazu. */
export async function istNameVergeben(name, env) {
  if (typeof name !== 'string' || !name || name.length > 100) return false;
  return (await konten(env).aufruf('vergeben', { name }, {})) === true;
}
