// Netzwerkseite der Online-Partien. Kennt weder Brett noch Oberfläche.
import { lies, schreib, vergiss } from '../game/speicher.js';

const PING_MS = 15_000;
const ANTWORT_MS = 8_000;
const VERBINDEN_MS = 12_000;
const WARTEZEITEN = [300, 1000, 2000, 4000, 8000, 15_000];
// Diese Schließgründe sind endgültig: erneutes Verbinden würde nichts ändern.
const ENDGUELTIG = {
  4001: ['ersetzt', 'Die Partie ist in einem anderen Fenster geöffnet.'],
  4404: ['raum-unbekannt', 'Diese Partie gibt es nicht (mehr).'],
  4429: ['zu-viele', 'Der Server hat die Verbindung beendet.'],
};

const tokenSchluessel = (code) => `schach.token.${code}`;

function wsUrl(pfad, basis) {
  const url = new URL(pfad, basis);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}

/** WebSocket, der sich selbst wieder verbindet und eingefrorene Verbindungen erkennt. */
class Leitung extends EventTarget {
  constructor({ pfad, basis, WebSocketKlasse, hallo, syncText }) {
    super();
    Object.assign(this, { url: wsUrl(pfad, basis), WebSocketKlasse, hallo, syncText });
    this.ws = null;
    this.versuche = 0;
    this.zu = false;
    this.zeitgeber = {};
    this.umlauf = null; // geglättete Umlaufzeit in ms
    this.aufwachen = () => { if (typeof document === 'undefined' || !document.hidden) this.wecke(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.aufwachen);
    if (typeof window !== 'undefined') for (const e of ['pageshow', 'online']) window.addEventListener(e, this.aufwachen);
    this.verbinde();
  }

  melde(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  verbinde() {
    if (this.zu) return;
    this.trenne();
    this.melde('verbindung', { zustand: 'verbinde' });
    let ws;
    try {
      ws = new this.WebSocketKlasse(this.url);
    } catch {
      this.spaeter();
      return;
    }
    this.ws = ws;
    this.stelle('antwort', () => this.abgerissen(ws), VERBINDEN_MS);
    ws.onopen = () => {
      if (ws !== this.ws) return;
      ws.send(JSON.stringify(this.hallo()));
      this.pinge();
    };
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return;
      this.stelle('antwort', null);
      if (data === 'pong') {
        const dauer = performance.now() - this.pingZeit;
        this.umlauf = this.umlauf === null ? dauer : this.umlauf * 0.6 + dauer * 0.4;
        return;
      }
      let n;
      try { n = JSON.parse(data); } catch { return; }
      // Erst eine echte Antwort zählt als Erfolg, sonst würde ein sofort schließender Server ohne Pause bestürmt.
      if (n.t !== 'fehler' && this.offen !== ws) {
        this.offen = ws;
        this.versuche = 0;
        this.melde('verbindung', { zustand: 'verbunden' });
      }
      this.melde('nachricht', n);
    };
    ws.onclose = ({ code }) => {
      if (ws !== this.ws) return;
      if (ENDGUELTIG[code]) {
        const [grund, text] = ENDGUELTIG[code];
        this.schliesse();
        this.melde('verbindung', { zustand: 'getrennt' });
        this.melde('beendet', { code: grund, text });
      } else this.abgerissen(ws);
    };
    ws.onerror = () => {}; // danach folgt immer onclose
  }

  stelle(name, fn, ms) {
    clearTimeout(this.zeitgeber[name]);
    this.zeitgeber[name] = fn ? setTimeout(fn, ms) : undefined;
  }

  pinge() {
    this.stelle('ping', () => this.pinge(), PING_MS);
    this.sendeRoh('ping');
    this.pingZeit = performance.now();
    this.erwarteAntwort(ANTWORT_MS);
  }

  erwarteAntwort(ms) {
    const ws = this.ws;
    this.stelle('antwort', () => this.abgerissen(ws), ms);
  }

  abgerissen(ws) {
    if (this.zu || ws !== this.ws) return;
    this.trenne();
    this.melde('verbindung', { zustand: 'getrennt' });
    this.spaeter();
  }

  spaeter() {
    const warte = WARTEZEITEN[Math.min(this.versuche++, WARTEZEITEN.length - 1)];
    this.stelle('neu', () => this.verbinde(), warte * (0.8 + Math.random() * 0.4));
  }

  trenne() {
    for (const name of Object.keys(this.zeitgeber)) this.stelle(name, null);
    const ws = this.ws;
    this.ws = null;
    this.offen = null;
    if (ws) try { ws.close(1000); } catch { /* war noch nicht offen */ }
  }

  /** Seite ist wieder sichtbar oder online: sofort abgleichen statt auf Zeitgeber zu warten. */
  wecke() {
    if (this.zu) return;
    if (this.offen && this.offen.readyState === 1) {
      if (this.syncText) this.sendeRoh(this.syncText);
      this.pinge();
      this.erwarteAntwort(3000);
    } else if (!this.ws || this.ws.readyState > 1) {
      this.versuche = 0;
      this.verbinde();
    }
  }

  sendeRoh(text) {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(text);
    return true;
  }

  sende(nachricht) { return this.offen === this.ws && this.sendeRoh(JSON.stringify(nachricht)); }

  schliesse() {
    this.zu = true;
    this.trenne();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.aufwachen);
    if (typeof window !== 'undefined') for (const e of ['pageshow', 'online']) window.removeEventListener(e, this.aufwachen);
  }
}

const umgebung = ({ basis, WebSocketKlasse } = {}) => ({
  basis: basis ?? globalThis.location?.href,
  WebSocketKlasse: WebSocketKlasse ?? globalThis.WebSocket,
});

/** Legt eine Partie an. Wirft einen Fehler mit deutschem Text. */
export async function erstelleRaum({ farbe = 'zufall', zeit = null, name = '' }, optionen) {
  let antwort;
  let daten;
  try {
    antwort = await fetch(new URL('/api/raum', umgebung(optionen).basis), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ farbe, zeit, name }),
    });
    daten = await antwort.json();
  } catch {
    throw new Error('Der Server ist nicht erreichbar.');
  }
  if (!antwort.ok) throw new Error(daten?.text || 'Die Partie konnte nicht erstellt werden.');
  merkeToken(daten.code, daten.token);
  return daten;
}

export function merkeToken(code, token) {
  // sessionStorage gehört dem Tab, localStorage hilft nach geschlossenem Tab oder Neustart des iPads.
  schreib(tokenSchluessel(code), token, 'sessionStorage');
  schreib(tokenSchluessel(code), token);
}

export function vergissToken(code) {
  vergiss(tokenSchluessel(code), 'sessionStorage');
  vergiss(tokenSchluessel(code));
}

/**
 * Eine Online-Partie.
 * Events: 'verbindung' {zustand}, 'willkommen', 'stand', 'zug', 'chat', 'hinweis', 'fehler', 'beendet' {code,text}
 */
export class OnlineRaum extends EventTarget {
  constructor({ code, name = '', token = null, zuschauer = false }, optionen = {}) {
    super();
    this.code = code;
    this.token = token;
    const { basis, WebSocketKlasse } = umgebung(optionen);
    this.leitung = new Leitung({
      pfad: `/api/raum/${encodeURIComponent(code)}/ws`, basis, WebSocketKlasse, syncText: '{"t":"sync"}',
      hallo: () => {
        const eigenes = this.token ?? lies(tokenSchluessel(code), 'sessionStorage');
        const gemerkt = eigenes ?? lies(tokenSchluessel(code));
        return { t: 'hallo', name, ...(gemerkt && { token: gemerkt, weich: !eigenes }), ...(zuschauer && { zuschauer: true }) };
      },
    });
    const weiter = (name2, detail) => this.dispatchEvent(new CustomEvent(name2, { detail }));
    this.leitung.addEventListener('verbindung', (e) => weiter('verbindung', e.detail));
    this.leitung.addEventListener('beendet', (e) => weiter('beendet', e.detail));
    this.leitung.addEventListener('nachricht', ({ detail: n }) => {
      if (n.t === 'willkommen') {
        // Ab jetzt gehört der Platz diesem Tab.
        if (n.token) this.token = n.token;
        else if (n.du) this.token ??= lies(tokenSchluessel(code), 'sessionStorage') ?? lies(tokenSchluessel(code));
        if (n.du && this.token) merkeToken(code, this.token);
      }
      if (['willkommen', 'stand', 'zug', 'chat', 'hinweis', 'fehler'].includes(n.t)) weiter(n.t, n);
    });
  }

  /** Geschätzte Laufzeit einer Nachricht in eine Richtung, für die Uhranzeige. */
  get latenz() { return Math.min(1000, (this.leitung.umlauf ?? 0) / 2); }

  zug(partie, ply, uci) { return this.leitung.sende({ t: 'zug', partie, ply, uci }); }
  aufgeben() { return this.leitung.sende({ t: 'aufgeben' }); }
  remis() { return this.leitung.sende({ t: 'remis' }); }
  zuruecknehmen() { return this.leitung.sende({ t: 'zuruecknehmen' }); }
  revanche() { return this.leitung.sende({ t: 'revanche' }); }
  antworte(art, ja) { return this.leitung.sende({ t: 'antwort', art, ja }); }
  chat(text) { return this.leitung.sende({ t: 'chat', text }); }
  sync() { return this.leitung.sende({ t: 'sync' }); }
  schliesse() { this.leitung.schliesse(); }
}

/** Spielersuche. Events: 'verbindung', 'warte' {anzahl}, 'gepaart' {code,token,farbe}, 'beendet' */
export class Suche extends EventTarget {
  constructor({ zeit = null, name = '' }, optionen = {}) {
    super();
    const { basis, WebSocketKlasse } = umgebung(optionen);
    const pfad = `/api/schnell/ws${zeit ? `?base=${zeit.baseMs}&inc=${zeit.incMs}` : ''}`;
    this.leitung = new Leitung({ pfad, basis, WebSocketKlasse, hallo: () => ({ t: 'hallo', name }) });
    const weiter = (n, detail) => this.dispatchEvent(new CustomEvent(n, { detail }));
    this.leitung.addEventListener('verbindung', (e) => weiter('verbindung', e.detail));
    this.leitung.addEventListener('beendet', (e) => weiter('beendet', e.detail));
    this.leitung.addEventListener('nachricht', ({ detail: n }) => {
      if (n.t === 'warte') weiter('warte', n);
      if (n.t === 'gepaart') {
        this.schliesse();
        merkeToken(n.code, n.token);
        weiter('gepaart', n);
      }
    });
  }

  schliesse() { this.leitung.schliesse(); }
}
