// Ein Raum = zwei Spieler und beliebig viele Partien (Revanche). Dieses Objekt entscheidet allein
// über Züge, Uhr und Ergebnis; die Browser zeigen nur an.
import { DurableObject } from 'cloudflare:workers';
import { Chess } from 'chess.js';
import { endeDurchAusfall, endeDurchStellung, gegner, istUci, siegFuer, zieheUci } from '../public/js/game/regeln.js';
import { Drossel, gleichesToken, kontoAus, leseNachricht, neuesToken, saubererText, schliesse, sende, spielerAngabe } from './helfer.js';

const SEK = 1000;
const MIN = 60 * SEK;
const STD = 60 * MIN;

const FRISCH_MS = 75 * SEK; // ohne Ping länger still = Verbindung tot (eingefrorener iPad-Tab meldet sich nicht ab)
const PRUEF_MS = 20 * SEK; // Abstand der Anwesenheitsprüfung während einer Partie
const ERSTER_ZUG_MS = 5 * MIN; // beide da, aber Weiß beginnt nicht
const AUFBEWAHRUNG = { wartet: 24 * STD, ende: 24 * STD, laeuft: 14 * 24 * STD };
const MAX_NACHRICHT = 2048;
const MAX_VERBINDUNGEN = 64;
const MAX_ZUEGE = 1200;
const MAX_CHAT = 60;
const REMIS_SPERRE = 4; // Halbzüge zwischen zwei Remisangeboten desselben Spielers

const keineAngebote = () => ({ remis: null, zuruecknehmen: null, revanche: null });

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null; // gespeicherter Zustand
    this.chess = null; // daraus abgeleitet
    this.chat = [];
    this.schliessend = null;
    this.takte = new WeakMap(); // Drosseln und letzte Aktivität je Verbindung; darf beim Ruhezustand verfallen
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('stand')) ?? null;
      this.chat = (await ctx.storage.get('chat')) ?? [];
      this.chess = new Chess();
      for (const uci of this.s?.zuege ?? []) zieheUci(this.chess, uci);
    });
  }

  // ---------- Anlegen (RPC vom Worker bzw. Matchmaker) ----------

  /** Liefert die geheimen Spieler-Tokens oder null, wenn der Code schon vergeben ist. */
  async anlegen({ code, zeit, schnell, weissIdx, spieler: angaben }) {
    if (this.s) return null;
    const jetzt = Date.now();
    const spieler = [0, 1].map((i) => (angaben[i] ? { ...angaben[i], token: neuesToken(), abwesendSeit: jetzt } : null));
    this.s = {
      code, zeit, schnell, weissIdx, spieler,
      status: 'wartet', partie: 0, zuege: [],
      uhr: null, ergebnis: null, grund: null,
      angebote: keineAngebote(),
      remisAb: [0, 0], laeuftSeit: 0, aktiv: jetzt,
    };
    if (spieler[1]) this.starte(jetzt);
    await this.sichere();
    return spieler.map((p) => p?.token ?? null);
  }

  starte(jetzt) {
    const s = this.s;
    Object.assign(s, {
      status: 'laeuft', partie: s.partie + 1, zuege: [], ergebnis: null, grund: null,
      uhr: { w: s.zeit?.baseMs ?? 0, b: s.zeit?.baseMs ?? 0, laeuft: null, seit: jetzt },
      angebote: keineAngebote(), remisAb: [0, 0], laeuftSeit: jetzt, aktiv: jetzt,
    });
    s.spieler.forEach((p, i) => { p.abwesendSeit = this.istDa(i) ? null : jetzt; });
    this.chess = new Chess();
  }

  // ---------- Verbindungen ----------

  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ art: 'neu', konto: kontoAus(request), seit: Date.now() });
    if (this.s) {
      this.begrenzeVerbindungen(server);
    } else {
      // Erst annehmen, dann schließen: nur so erfährt der Browser den Grund.
      sende(server, { t: 'fehler', code: 'raum-unbekannt', text: 'Diese Partie gibt es nicht (mehr).' });
      schliesse(server, 4404, 'Raum unbekannt');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Bei Überfüllung weichen die ältesten Zuschauer, nie die Spieler. */
  begrenzeVerbindungen(neu) {
    const alle = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    const zuviel = alle.length - MAX_VERBINDUNGEN;
    if (zuviel <= 0) return;
    alle
      .map((ws) => ({ ws, a: ws.deserializeAttachment() }))
      .filter(({ ws, a }) => ws !== neu && a?.art !== 'spieler')
      .sort((x, y) => x.a.seit - y.a.seit)
      .slice(0, zuviel)
      .forEach(({ ws }) => schliesse(ws, 4429, 'Raum voll'));
  }

  takt(ws) {
    let t = this.takte.get(ws);
    if (!t) this.takte.set(ws, (t = { alle: new Drossel(25, 8), chat: new Drossel(5, 0.5), verstoesse: 0, zuletzt: 0 }));
    return t;
  }

  istDa(idx) {
    const jetzt = Date.now();
    return this.verbindungen(idx).some((ws) => {
      const ping = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      const zuletzt = Math.max(ping, ws.deserializeAttachment().seit, this.takte.get(ws)?.zuletzt ?? 0);
      return jetzt - zuletzt <= FRISCH_MS;
    });
  }

  verbindungen(idx) {
    return this.angemeldete().filter(({ a }) => a.art === 'spieler' && a.idx === idx).map(({ ws }) => ws);
  }

  angemeldete() {
    return this.ctx.getWebSockets()
      .filter((ws) => ws !== this.schliessend && ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, a: ws.deserializeAttachment() }))
      .filter(({ a }) => a && a.art !== 'neu');
  }

  /** Gleicht die gespeicherte Anwesenheit mit den Verbindungen ab. true = etwas hat sich geändert. */
  pruefeAnwesenheit(jetzt) {
    let neu = false;
    this.s.spieler.forEach((p, i) => {
      if (!p) return;
      const da = this.istDa(i);
      if (da === (p.abwesendSeit === null)) return;
      neu = true;
      p.abwesendSeit = da ? null : jetzt;
      // Waren beide weg, bekommt der andere ab der Rückkehr des ersten die volle Frist.
      const anderer = this.s.spieler[1 - i];
      if (da && anderer && anderer.abwesendSeit !== null) anderer.abwesendSeit = jetzt;
    });
    return neu;
  }

  // ---------- Farben, Fristen, Ende ----------

  farbeVon(idx) { return idx === this.s.weissIdx ? 'w' : 'b'; }

  idxVon(farbe) { return farbe === 'w' ? this.s.weissIdx : 1 - this.s.weissIdx; }

  hatGezogen(idx) { return this.s.zuege.length > (this.farbeVon(idx) === 'w' ? 0 : 1); }

  /** Zeitpunkt, zu dem die Abwesenheit entschieden wird, oder null. */
  abwesenheitsEnde(idx) {
    const s = this.s;
    const seit = s.spieler[idx]?.abwesendSeit ?? null;
    if (s.status !== 'laeuft' || seit === null || s.spieler[1 - idx].abwesendSeit !== null) return null;
    // Vor dem ersten Zug großzügig: der Einladende ist auf dem iPad oft noch in der Nachrichten-App.
    if (!this.hatGezogen(idx)) return seit + (s.schnell ? MIN : 3 * MIN);
    return seit + (s.zeit ? MIN : 5 * MIN);
  }

  restzeit(farbe, jetzt) {
    const u = this.s.uhr;
    return Math.max(0, u[farbe] - (u.laeuft === farbe ? jetzt - u.seit : 0));
  }

  haltUhrAn(jetzt) {
    const u = this.s.uhr;
    if (u.laeuft) u[u.laeuft] = this.restzeit(u.laeuft, jetzt);
    Object.assign(u, { laeuft: null, seit: jetzt });
  }

  beende({ ergebnis, grund }, jetzt) {
    this.haltUhrAn(jetzt);
    Object.assign(this.s, { status: 'ende', ergebnis, grund, aktiv: jetzt, angebote: keineAngebote() });
  }

  /** Alles, was allein durch Zeitablauf passiert. true = Zustand geändert. */
  verarbeiteZeit(jetzt) {
    const s = this.s;
    if (s.status !== 'laeuft') return false;
    const am = s.uhr.laeuft;
    if (am && this.restzeit(am, jetzt) <= 0) {
      this.beende(endeDurchAusfall(this.chess, am, 'zeit'), jetzt);
      return true;
    }
    for (const idx of [0, 1]) {
      const ende = this.abwesenheitsEnde(idx);
      if (ende === null || jetzt < ende) continue;
      this.beende(this.hatGezogen(idx) ? endeDurchAusfall(this.chess, this.farbeVon(idx), 'abwesend') : { ergebnis: '*', grund: 'abbruch' }, jetzt);
      return true;
    }
    if (s.zeit && s.zuege.length === 0 && jetzt >= s.laeuftSeit + ERSTER_ZUG_MS) {
      this.beende({ ergebnis: '*', grund: 'abbruch' }, jetzt);
      return true;
    }
    return false;
  }

  // ---------- Speichern und Alarm ----------

  async sichere() {
    await this.ctx.storage.put('stand', this.s);
    await this.planeAlarm();
  }

  async planeAlarm() {
    const s = this.s;
    const jetzt = Date.now();
    const termine = [s.aktiv + AUFBEWAHRUNG[s.status]];
    if (s.status === 'laeuft') {
      const u = s.uhr;
      if (u.laeuft) termine.push(u.seit + u[u.laeuft]);
      if (s.zeit && s.zuege.length === 0) termine.push(s.laeuftSeit + ERSTER_ZUG_MS);
      for (const idx of [0, 1]) {
        const ende = this.abwesenheitsEnde(idx);
        if (ende !== null) termine.push(ende);
      }
      if (s.spieler.some((p) => p.abwesendSeit === null)) termine.push(jetzt + PRUEF_MS);
    }
    await this.ctx.storage.setAlarm(Math.max(jetzt + 5, Math.min(...termine)));
  }

  async alarm() {
    if (!this.s) return;
    const jetzt = Date.now();
    if (jetzt >= this.s.aktiv + AUFBEWAHRUNG[this.s.status]) return this.loesche();
    const anwesenheit = this.pruefeAnwesenheit(jetzt);
    const zeit = this.verarbeiteZeit(jetzt);
    if (anwesenheit || zeit) {
      await this.sichere();
      this.meldeStand();
    } else {
      await this.planeAlarm();
    }
  }

  /** Entfernt den Raum spurlos; ein leeres Objekt kostet keinen Speicher. */
  async loesche() {
    for (const ws of this.ctx.getWebSockets()) schliesse(ws, 4404, 'Raum geschlossen');
    this.s = null;
    this.chat = [];
    this.chess = new Chess();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---------- Ausgehende Nachrichten ----------

  uhrBild(jetzt) {
    return { w: this.restzeit('w', jetzt), b: this.restzeit('b', jetzt), laeuft: this.s.uhr.laeuft };
  }

  standFuer(a, jetzt, zuschauer) {
    const s = this.s;
    const person = (farbe) => {
      const idx = this.idxVon(farbe);
      const p = s.spieler[idx];
      if (!p) return null;
      const ende = this.abwesenheitsEnde(idx);
      return { name: p.name, konto: p.konto, da: p.abwesendSeit === null, fristMs: ende === null ? null : Math.max(0, ende - jetzt) };
    };
    const farbe = (idx) => (idx === null ? null : this.farbeVon(idx));
    return {
      t: 'stand', code: s.code, partie: s.partie, status: s.status,
      du: a.art === 'spieler' ? this.farbeVon(a.idx) : null,
      spieler: { w: person('w'), b: person('b') },
      zeit: s.zeit, zuege: s.zuege,
      uhr: s.uhr ? this.uhrBild(jetzt) : null,
      ergebnis: s.ergebnis, grund: s.grund,
      angebote: { remis: farbe(s.angebote.remis), zuruecknehmen: farbe(s.angebote.zuruecknehmen), revanche: farbe(s.angebote.revanche) },
      zuschauer,
    };
  }

  meldeStand(nurAn = null) {
    const jetzt = Date.now();
    const alle = this.angemeldete();
    const zuschauer = alle.filter(({ a }) => a.art === 'zuschauer').length;
    for (const { ws, a } of alle) if (!nurAn || ws === nurAn) sende(ws, this.standFuer(a, jetzt, zuschauer));
  }

  chatFuer(a, e) {
    return { von: e.idx === null ? 'zuschauer' : this.farbeVon(e.idx), name: e.name, text: e.text, eigen: a.art === 'spieler' && a.idx === e.idx };
  }

  // ---------- Eingehende Nachrichten ----------

  async webSocketMessage(ws, roh) {
    if (!this.s) return schliesse(ws, 4404, 'Raum unbekannt');
    const takt = this.takt(ws);
    const jetzt = Date.now();
    takt.zuletzt = jetzt;
    const weiseAb = (code, text) => {
      if (++takt.verstoesse > 40) schliesse(ws, 4429, 'zu viele ungültige Nachrichten');
      else sende(ws, { t: 'fehler', code, text });
    };
    if (!takt.alle.nimm()) return weiseAb('zu-schnell', 'Zu viele Nachrichten.');
    const n = leseNachricht(roh, MAX_NACHRICHT);
    if (!n) return weiseAb('ungueltig', 'Nachricht nicht verstanden.');
    const a = ws.deserializeAttachment();
    if (a.art === 'neu') {
      if (n.t !== 'hallo') return weiseAb('nicht-angemeldet', 'Zuerst anmelden.');
      return this.meldeAn(ws, n);
    }

    const anwesenheit = this.pruefeAnwesenheit(jetzt);
    const geaendert = this.verarbeiteZeit(jetzt) || anwesenheit;
    if (n.t === 'sync' || n.t === 'chat') {
      if (geaendert) await this.sichere();
      if (geaendert) this.meldeStand();
      else if (n.t === 'sync') this.meldeStand(ws);
      if (n.t === 'chat') await this.empfangeChat(a, n, takt, weiseAb);
      return;
    }

    // Einladung zurückgezogen, bevor jemand beigetreten ist.
    if (n.t === 'aufgeben' && a.art === 'spieler' && this.s.status === 'wartet') return this.loesche();

    const handlung = Object.hasOwn(HANDLUNGEN, n.t) ? HANDLUNGEN[n.t] : null;
    let folge;
    if (!handlung) folge = ['ungueltig', 'Unbekannte Nachricht.'];
    else if (a.art !== 'spieler') folge = ['zuschauer', 'Zuschauer können nicht eingreifen.'];
    else folge = handlung.call(this, a.idx, n, jetzt);

    if (Array.isArray(folge)) {
      weiseAb(...folge);
      if (geaendert) { await this.sichere(); this.meldeStand(); } else if (n.t === 'zug') this.meldeStand(ws); // Client ist nicht auf Stand
      return;
    }
    this.s.aktiv = jetzt;
    await this.sichere();
    if (folge.zug) {
      const zug = { t: 'zug', partie: this.s.partie, ply: this.s.zuege.length - 1, uci: folge.zug, uhr: this.uhrBild(jetzt) };
      for (const { ws: w } of this.angemeldete()) sende(w, zug);
    }
    if (!folge.zug || folge.mehr || geaendert) this.meldeStand();
    if (folge.abgelehnt) for (const w of this.verbindungen(1 - a.idx)) sende(w, { t: 'hinweis', code: 'abgelehnt', art: folge.abgelehnt });
  }

  async meldeAn(ws, n) {
    const s = this.s;
    const jetzt = Date.now();
    let idx = s.spieler.findIndex((p) => p && gleichesToken(n.token, p.token));
    const frei = s.spieler.findIndex((p) => !p);
    // Zweiter Tab im selben Browser: dort liegt nur das gemeinsam gespeicherte Token ("weich").
    // Sitzt der Besitzer noch am Brett, bekommt der neue Tab den freien Platz statt ihn zu verdrängen.
    if (idx >= 0 && n.weich === true && frei >= 0 && this.istDa(idx)) idx = -1;
    let token;
    if (idx < 0 && frei >= 0 && n.zuschauer !== true) {
      idx = frei;
      token = neuesToken();
      s.spieler[idx] = { ...spielerAngabe(ws.deserializeAttachment().konto, n.name), token, abwesendSeit: null };
    }
    if (idx >= 0) {
      for (const alt of this.verbindungen(idx)) schliesse(alt, 4001, 'an anderer Stelle geöffnet');
      ws.serializeAttachment({ art: 'spieler', idx, seit: jetzt });
    } else {
      ws.serializeAttachment({ art: 'zuschauer', seit: jetzt });
    }
    if (token) this.starte(jetzt);
    const geaendert = this.pruefeAnwesenheit(jetzt);
    if (this.verarbeiteZeit(jetzt) || geaendert || token) await this.sichere();
    const a = ws.deserializeAttachment();
    sende(ws, { t: 'willkommen', code: s.code, du: idx >= 0 ? this.farbeVon(idx) : null, ...(token && { token }), chat: this.chat.map((e) => this.chatFuer(a, e)) });
    this.meldeStand();
  }

  async empfangeChat(a, n, takt, weiseAb) {
    const spieler = a.art === 'spieler';
    if (!spieler && this.s.status === 'laeuft') return weiseAb('zuschauer', 'Zuschauer können erst nach der Partie schreiben.');
    const text = saubererText(n.text, 200);
    if (!text) return weiseAb('ungueltig', 'Leere Nachricht.');
    if (!takt.chat.nimm()) return weiseAb('zu-schnell', 'Bitte langsamer schreiben.');
    const eintrag = { idx: spieler ? a.idx : null, name: spieler ? this.s.spieler[a.idx].name : 'Zuschauer', text };
    this.chat = [...this.chat, eintrag].slice(-MAX_CHAT);
    await this.ctx.storage.put('chat', this.chat);
    for (const { ws, a: b } of this.angemeldete()) sende(ws, { t: 'chat', ...this.chatFuer(b, eintrag) });
  }

  async verbindungWeg(ws) {
    const a = ws.deserializeAttachment();
    if (!this.s || !a || a.art === 'neu') return;
    this.schliessend = ws; // steht während des Handlers noch in getWebSockets()
    const geaendert = this.pruefeAnwesenheit(Date.now());
    if (geaendert || a.art === 'zuschauer') this.meldeStand();
    this.schliessend = null;
    if (geaendert) await this.sichere();
  }

  async webSocketClose(ws) {
    schliesse(ws, 1000, '');
    await this.verbindungWeg(ws);
  }

  async webSocketError(ws) {
    await this.verbindungWeg(ws);
  }

  // ---------- Zurücknehmen ----------

  nimmZurueck(idx, jetzt) {
    const s = this.s;
    const anzahl = this.chess.turn() === this.farbeVon(idx) ? 2 : 1;
    this.haltUhrAn(jetzt); // verbrauchte Zeit bleibt verbraucht
    for (let i = 0; i < anzahl; i++) {
      this.chess.undo();
      s.zuege.pop();
    }
    if (s.zeit && s.zuege.length > 0) s.uhr.laeuft = this.chess.turn();
    if (s.zuege.length === 0) s.laeuftSeit = jetzt;
    s.angebote = keineAngebote();
    s.remisAb = s.remisAb.map((ply) => Math.min(ply, s.zuege.length + REMIS_SPERRE));
  }
}

const NICHT_LAUFEND = ['nicht-laufend', 'Die Partie läuft nicht.'];

/** Rückgabe: [code, text] bei Ablehnung, sonst { zug?, mehr?, abgelehnt? }. */
const HANDLUNGEN = {
  zug(idx, n, jetzt) {
    const s = this.s;
    const farbe = this.farbeVon(idx);
    if (s.status !== 'laeuft') return NICHT_LAUFEND;
    if (!istUci(n.uci) || !Number.isInteger(n.ply) || !Number.isInteger(n.partie)) return ['ungueltig', 'Zug nicht verstanden.'];
    if (n.partie !== s.partie || n.ply !== s.zuege.length) return ['veraltet', 'Die Stellung hat sich geändert.'];
    if (this.chess.turn() !== farbe) return ['nicht-am-zug', 'Du bist nicht am Zug.'];
    if (!zieheUci(this.chess, n.uci)) return ['illegal', 'Dieser Zug ist nicht erlaubt.'];
    if (s.zeit) {
      // Die Uhr startet erst nach dem ersten Zug von Weiß; dieser kostet und bringt keine Zeit.
      if (s.zuege.length > 0) s.uhr[farbe] = this.restzeit(farbe, jetzt) + s.zeit.incMs;
      Object.assign(s.uhr, { laeuft: gegner(farbe), seit: jetzt });
    }
    s.zuege.push(n.uci);
    let mehr = false;
    // Wer zieht, lehnt ein offenes Remisangebot des Gegners ab; das eigene bleibt bestehen.
    if (s.angebote.remis === 1 - idx) { s.angebote.remis = null; mehr = true; }
    if (s.angebote.zuruecknehmen !== null) { s.angebote.zuruecknehmen = null; mehr = true; }
    let ende = endeDurchStellung(this.chess);
    if (!ende && s.zuege.length >= MAX_ZUEGE) ende = { ergebnis: '1/2-1/2', grund: 'laenge' };
    if (ende) { this.beende(ende, jetzt); mehr = true; }
    return { zug: n.uci, mehr };
  },

  aufgeben(idx, n, jetzt) {
    if (this.s.status !== 'laeuft') return NICHT_LAUFEND;
    this.beende(this.hatGezogen(idx) ? { ergebnis: siegFuer(gegner(this.farbeVon(idx))), grund: 'aufgabe' } : { ergebnis: '*', grund: 'abbruch' }, jetzt);
    return {};
  },

  remis(idx, n, jetzt) {
    const s = this.s;
    if (s.status !== 'laeuft') return NICHT_LAUFEND;
    if (s.angebote.remis === 1 - idx) {
      this.beende({ ergebnis: '1/2-1/2', grund: 'einigung' }, jetzt);
      return {};
    }
    if (s.angebote.remis === idx) return ['schon-angeboten', 'Dein Remisangebot steht bereits.'];
    if (s.zuege.length < 2 || s.zuege.length < s.remisAb[idx]) return ['zu-frueh', 'Du kannst gerade kein Remis anbieten.'];
    s.angebote.remis = idx;
    s.remisAb[idx] = s.zuege.length + REMIS_SPERRE;
    return {};
  },

  zuruecknehmen(idx, n, jetzt) {
    const s = this.s;
    if (s.status !== 'laeuft') return NICHT_LAUFEND;
    if (s.angebote.zuruecknehmen === 1 - idx) {
      this.nimmZurueck(1 - idx, jetzt);
      return {};
    }
    if (!this.hatGezogen(idx)) return ['zu-frueh', 'Du hast noch keinen Zug gemacht.'];
    if (s.angebote.zuruecknehmen === idx) return ['schon-angeboten', 'Deine Bitte steht bereits.'];
    s.angebote.zuruecknehmen = idx;
    return {};
  },

  revanche(idx, n, jetzt) {
    const s = this.s;
    if (s.status !== 'ende') return ['laeuft-noch', 'Die Partie läuft noch.'];
    if (s.angebote.revanche === 1 - idx) {
      s.weissIdx = 1 - s.weissIdx;
      this.starte(jetzt);
      return {};
    }
    s.angebote.revanche = idx;
    return {};
  },

  antwort(idx, n, jetzt) {
    const s = this.s;
    if (!['remis', 'zuruecknehmen', 'revanche'].includes(n.art) || typeof n.ja !== 'boolean') return ['ungueltig', 'Antwort nicht verstanden.'];
    if (s.angebote[n.art] !== 1 - idx) return ['kein-angebot', 'Das Angebot besteht nicht mehr.'];
    if (n.ja) return HANDLUNGEN[n.art].call(this, idx, n, jetzt);
    s.angebote[n.art] = null;
    return { abgelehnt: n.art };
  },
};
