import { behandleKonto, leseSitzung } from './konten.js';
import { istCode, mitKonto, muenzwurf, neuerCode, pruefeZeit, spielerAngabe, Drossel } from './helfer.js';

export { Konten } from './konten.js';
export { GameRoom } from './spielraum.js';
export { Matchmaker } from './vermittler.js';

const KOPF = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
const MAX_KOERPER = 1024;

const json = (daten, status = 200, kopf = {}) =>
  new Response(JSON.stringify(daten), { status, headers: { ...KOPF, ...kopf } });
const fehler = (status, code, text, kopf) => json({ fehler: code, text }, status, kopf);

// Verglichen wird mit dem Host der Anfrage, damit localhost und die echte Adresse gleichermaßen gehen.
// Browser senden bei WebSocket und POST immer Origin; Programme ohne Origin haben keine
// Anmeldung eines Nutzers, die sie missbrauchen könnten.
function fremdeHerkunft(request, url) {
  const herkunft = request.headers.get('origin');
  if (herkunft === null) return false;
  try {
    return new URL(herkunft).host !== url.host;
  } catch {
    return true;
  }
}

// Je Isolate und IP: bremst das massenhafte Anlegen von Räumen. Kein exaktes globales Limit.
const drosseln = new Map();
function zuViele(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'lokal';
  if (drosseln.size > 2000) drosseln.clear();
  let d = drosseln.get(ip);
  if (!d) drosseln.set(ip, (d = new Drossel(40, 0.5)));
  return !d.nimm();
}

async function leseKoerper(request) {
  if (!request.body) return '';
  const leser = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_KOERPER) {
      await leser.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Angemeldeter Nutzer oder null. Eine Störung des Kontensystems macht niemanden spielunfähig, nur zum Gast. */
async function angemeldet(request, env) {
  try {
    return await leseSitzung(request, env);
  } catch (e) {
    console.error('Sitzung nicht lesbar', e?.message);
    return null;
  }
}

async function erstelleRaum(request, env) {
  if (zuViele(request)) return fehler(429, 'zu-viele', 'Zu viele Partien in kurzer Zeit. Bitte kurz warten.', { 'retry-after': '10' });
  const koerper = await leseKoerper(request);
  if (koerper === null) return fehler(413, 'zu-gross', 'Anfrage zu groß.');
  let daten;
  try {
    daten = koerper ? JSON.parse(koerper) : {};
  } catch {
    return fehler(400, 'ungueltig', 'Kein gültiges JSON.');
  }
  if (!daten || typeof daten !== 'object' || Array.isArray(daten)) return fehler(400, 'ungueltig', 'Objekt erwartet.');
  const zeit = pruefeZeit(daten.zeit);
  if (zeit === undefined) return fehler(400, 'zeit', 'Ungültige Bedenkzeit.');
  const wunsch = daten.farbe ?? 'zufall';
  if (!['w', 'b', 'zufall'].includes(wunsch)) return fehler(400, 'farbe', 'Ungültige Farbe.');
  const farbe = wunsch === 'zufall' ? (muenzwurf() ? 'w' : 'b') : wunsch;

  const konto = await angemeldet(request, env);
  for (let versuch = 0; versuch < 6; versuch++) {
    const code = neuerCode();
    const raum = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code));
    const tokens = await raum.anlegen({ code, zeit, schnell: false, weissIdx: farbe === 'w' ? 0 : 1, spieler: [spielerAngabe(konto, daten.name)] });
    if (tokens) return json({ code, token: tokens[0], farbe, zeit }, 201);
  }
  return fehler(503, 'voll', 'Es konnte kein freier Code gefunden werden.');
}

async function api(request, env, ctx, url) {
  const pfad = url.pathname;
  if (fremdeHerkunft(request, url)) return fehler(403, 'herkunft', 'Anfrage von fremder Seite abgewiesen.');

  if (pfad.startsWith('/api/konto/')) return behandleKonto(request, env, ctx);

  if (pfad === '/api/raum') {
    if (request.method !== 'POST') return fehler(405, 'methode', 'Nur POST.', { allow: 'POST' });
    return erstelleRaum(request, env);
  }

  const raum = /^\/api\/raum\/([^/]{1,32})\/ws$/.exec(pfad);
  if (!raum && pfad !== '/api/schnell/ws') return fehler(404, 'unbekannt', 'Nicht gefunden.');
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return fehler(426, 'websocket', 'WebSocket erwartet.', { upgrade: 'websocket' });
  }

  if (raum) {
    const code = raum[1].toUpperCase();
    if (!istCode(code)) {
      // Ein abgelehnter Handshake wäre für den Browser nicht von einem Netzfehler zu unterscheiden.
      const [client, server] = Object.values(new WebSocketPair());
      server.accept();
      server.close(4404, 'Raum unbekannt');
      return new Response(null, { status: 101, webSocket: client });
    }
    return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code)).fetch(mitKonto(request, await angemeldet(request, env)));
  }

  const base = url.searchParams.get('base');
  const zahl = (s) => (/^\d{1,9}$/.test(s) ? Number(s) : NaN);
  const zeit = base === null ? null : pruefeZeit({ baseMs: zahl(base), incMs: zahl(url.searchParams.get('inc') ?? '0') });
  if (zeit === undefined) return fehler(400, 'zeit', 'Ungültige Bedenkzeit.');
  const name = zeit ? `${zeit.baseMs}+${zeit.incMs}` : 'ohne';
  return env.MATCHMAKER.get(env.MATCHMAKER.idFromName(name)).fetch(mitKonto(request, await angemeldet(request, env)));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Nicht gefunden', { status: 404, headers: { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
    try {
      return await api(request, env, ctx, url);
    } catch (e) {
      console.error('API-Fehler', e?.message);
      return fehler(500, 'intern', 'Interner Fehler.');
    }
  },
};
