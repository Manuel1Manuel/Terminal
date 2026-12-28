// Spielcontroller für alle drei Betriebsarten. Hält die Partie, steuert Bühne und Oberfläche.
// Alle Abhängigkeiten werden übergeben, damit er ohne Browser testbar bleibt.
import { Chess } from 'chess.js';
import { Uhr } from './uhr.js';
import { lies, schreib, vergiss } from './speicher.js';
import {
  alsUci, endeDurchAusfall, endeDurchStellung, gegner, geschlagene, grundText, materialVorteil,
  meinErgebnis, pgnText, schachFeld, siegFuer, vorauszuege, zieheUci,
} from './regeln.js';

const GESPEICHERT = 'schach.partie';
const TAKT_MS = 100;
const KNAPP_MS = 10_000;
const BOT_MIN_MS = 600; // ein sofort antwortender Gegner wirkt unnatürlich
const BUEHNE_MAX_MS = 8000; // hängt eine Animation (Tab im Hintergrund), wird die Stellung direkt gesetzt
const ERGEBNIS_PAUSE_MS = 900;
const FARBNAME = { w: 'Weiß', b: 'Schwarz' };

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const gueltigeZeit = (z) => z === null || (z && Number.isFinite(z.baseMs) && z.baseMs > 0 && Number.isFinite(z.incMs) && z.incMs >= 0);

export class Spiel extends EventTarget {
  /**
   * @param {object} a brett (siehe brett.js), overlay, bots [{id,name,elo}], createBot, createAnalyzer,
   *   netz { erstelleRaum, OnlineRaum, Suche, vergissToken }, ton(kind, detail), kopiere(text), meinName(), einladung(code) -> URL
   */
  constructor(a) {
    super();
    Object.assign(this, {
      brett: a.brett, overlay: a.overlay, bots: a.bots ?? [], createBot: a.createBot, createAnalyzer: a.createAnalyzer,
      netz: a.netz, ton: a.ton ?? (() => {}), kopiere: a.kopiere, meinName: a.meinName ?? (() => ''), einladung: a.einladung ?? ((c) => c),
    });
    this.bewertungAn = Boolean(a.bewertungAn);
    this.vorauszugAn = a.vorauszugAn !== false;
    this.lauf = 0; // steigt bei jeder neuen Partie; alte asynchrone Ergebnisse erkennen sich daran
    this.warteschlange = Promise.resolve();
    this.leere();
    this.verbindeEreignisse();
    this.takt = setInterval(() => this.ticke(), TAKT_MS);
  }

  leere() {
    this.modus = null;
    this.chess = new Chess();
    this.zuege = []; // ausführliche Züge der laufenden Partie
    this.uhrNach = []; // Uhrstand nach jedem Halbzug (nur bot/lokal)
    this.sicht = null; // angezeigter Halbzug beim Blättern, null = aktuell
    this.zeit = null;
    this.uhr = new Uhr(null);
    this.meineFarbe = null;
    this.ausrichtung = 'w';
    this.zuschauer = false;
    this.ende = null; // { ergebnis, grund }
    this.vorauszug = null;
    this.vorauszugSeit = 0;
    this.umwandlungOffen = false;
    this.tipp = null;
    this.tippLaeuft = false;
    this.analyseAn = false;
    this.wert = null; // { evalCp, mate }
    this.namen = { w: { name: 'Weiß' }, b: { name: 'Schwarz' } };
    this.denkt = false;
    this.stand = null; // letzter Serverstand
    this.unbestaetigt = null; // eigener Zug, den der Server noch nicht bestätigt hat
    this.angebotSchluessel = '';
    this.letzteSekunde = null;
    this.bedienung = null;
    this.fristEnde = {};
  }

  verbindeEreignisse() {
    const o = (name, fn) => this.overlay.addEventListener(name, (e) => {
      Promise.resolve(fn(e.detail ?? {})).catch((f) => this.stoerung(f));
    });
    o('start-bot', (d) => this.starteBot(d));
    o('start-local', (d) => this.starteLokal(d));
    o('create-room', (d) => this.erstelleRaum(d));
    o('join-room', (d) => this.treteBei(d));
    o('quick-match', (d) => this.sucheGegner(d));
    o('cancel-search', () => this.brichSucheAb());
    o('resign', () => this.gibAuf());
    o('offer-draw', () => this.bieteRemis());
    o('offer-reply', (d) => this.antworte(d));
    o('undo', () => this.nimmZurueck());
    o('hint', () => this.gibTipp());
    o('rematch', () => this.revanche());
    o('leave', () => this.verlasse());
    o('goto-ply', (d) => this.geheZu(d.ply));
    o('flip-board', (d) => this.drehe(d.orientation));
    o('chat', (d) => { if (this.raum && !this.raum.chat(d.text)) this.overlay.toast('Keine Verbindung', 'fehler'); });
    o('copy-pgn', () => this.kopierePgn());
    o('analyse', () => this.starteAnalyse());
    this.brett.addEventListener('move', (e) => {
      this.zugVomBrett(e.detail).catch((f) => { this.brett.rejectMove(); this.stoerung(f); });
    });
    this.brett.addEventListener('select', (e) => {
      // Tippen ins Leere verwirft den Vorauszug; das Loslassen direkt nach dem Setzen zählt nicht.
      if (this.vorauszug && !e.detail?.square && Date.now() - this.vorauszugSeit > 300) this.setzeVorauszug(null);
    });
  }

  stoerung(fehler) {
    console.error(fehler);
    this.overlay.toast(fehler?.message && fehler.anzeigen ? fehler.message : 'Etwas ist schiefgelaufen.', 'fehler');
  }

  // ---------- Zustand ----------

  get aktiv() { return this.modus !== null && !this.ende; }
  get live() { return this.sicht === null || this.sicht === this.zuege.length; }
  get sichtPly() { return this.sicht ?? this.zuege.length; }
  get amZug() { return this.chess.turn(); }
  get onlineLaeuft() { return this.modus === 'online' && !this.ende; }
  /** Der Gegner (Mensch oder Bot) ist am Zug: Eigene Züge gelten dann als Vorauszug. */
  get wartetAufGegner() { return this.aktiv && !this.zuschauer && (this.modus === 'online' || this.modus === 'bot') && this.amZug !== this.meineFarbe; }

  fenBei(ply) {
    if (ply >= this.zuege.length) return this.chess.fen();
    return this.zuege[ply].before;
  }

  // ---------- Partien beginnen ----------

  beginne({ modus, zeit = null, meineFarbe = null, namen, zuschauer = false, ausrichtung }) {
    this.beendeHelfer();
    const raum = modus === 'online' ? this.raum : null;
    if (this.raum && !raum) this.trenneRaum();
    this.lauf++;
    this.leere();
    Object.assign(this, { modus, zeit, meineFarbe, namen, zuschauer });
    this.uhr = new Uhr(zeit);
    this.ausrichtung = ausrichtung ?? meineFarbe ?? 'w';
    this.uhrNach = [this.uhr.zeiten()];
    this.overlay.showGame({ mode: modus, white: namen.w, black: namen.b, myColor: meineFarbe, orientation: this.ausrichtung, spectator: zuschauer });
    this.brett.setOrientation(this.ausrichtung, { animate: true });
    this.dispatchEvent(new CustomEvent('partie', { detail: { modus } }));
  }

  beendeHelfer() {
    this.bot?.stop();
    this.bot?.dispose();
    this.bot = null;
    this.analyseNr = (this.analyseNr ?? 0) + 1;
    this.analyzer?.stop();
  }

  starteBot({ botId, color = 'w', time = null }) {
    const info = this.bots.find((b) => b.id === botId) ?? this.bots[0];
    if (!info || !this.createBot) return this.overlay.toast('Die Bots sind nicht verfügbar.', 'fehler');
    const farbe = color === 'zufall' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
    this.richteBotEin(info, farbe, time);
    this.zeigeStellung(true);
    this.nachZug();
  }

  richteBotEin(info, farbe, zeit) {
    const ich = { name: this.meinName() || 'Du' };
    const er = { name: info.name, elo: info.elo };
    this.beginne({ modus: 'bot', zeit, meineFarbe: farbe, namen: farbe === 'w' ? { w: ich, b: er } : { w: er, b: ich } });
    this.botInfo = info;
    this.bot = this.createBot(info.id);
  }

  starteLokal({ time = null } = {}) {
    this.beginne({ modus: 'lokal', zeit: time, namen: { w: { name: 'Weiß' }, b: { name: 'Schwarz' } } });
    this.zeigeStellung(true);
    this.nachZug();
  }

  // ---------- Speichern und Fortsetzen ----------

  sichere() {
    if (this.modus !== 'bot' && this.modus !== 'lokal') return;
    if (this.ende || this.zuege.length === 0) return vergiss(GESPEICHERT);
    schreib(GESPEICHERT, {
      v: 1, modus: this.modus, botId: this.botInfo?.id ?? null, meineFarbe: this.meineFarbe, zeit: this.zeit,
      zuege: this.zuege.map(alsUci), uhr: this.uhr.zeiten(), uhrNach: this.uhrNach,
    });
  }

  /** Setzt eine gespeicherte Bot- oder Lokalpartie fort. false = nichts Brauchbares vorhanden. */
  setzeFort() {
    const g = lies(GESPEICHERT);
    if (!g || g.v !== 1 || !Array.isArray(g.zuege) || !g.zuege.length || !gueltigeZeit(g.zeit)) return false;
    const probe = new Chess();
    const info = this.bots.find((b) => b.id === g.botId);
    const uhrGut = Number.isFinite(g.uhr?.w) && Number.isFinite(g.uhr?.b);
    const brauchbar = uhrGut && g.zuege.every((u) => zieheUci(probe, u)) && !endeDurchStellung(probe)
      && (g.modus === 'lokal' || (g.modus === 'bot' && info && this.createBot && ['w', 'b'].includes(g.meineFarbe)));
    if (!brauchbar) {
      vergiss(GESPEICHERT);
      return false;
    }
    if (g.modus === 'bot') this.richteBotEin(info, g.meineFarbe, g.zeit);
    else this.beginne({ modus: 'lokal', zeit: g.zeit, namen: { w: { name: 'Weiß' }, b: { name: 'Schwarz' } } });
    for (const u of g.zuege) this.zuege.push(zieheUci(this.chess, u));
    const verlauf = Array.isArray(g.uhrNach) && g.uhrNach.length === g.zuege.length + 1
      && g.uhrNach.every((u) => Number.isFinite(u?.w) && Number.isFinite(u?.b));
    this.uhrNach = verlauf ? g.uhrNach : Array.from({ length: g.zuege.length + 1 }, () => g.uhr);
    this.uhr.setze({ ...g.uhr, laeuft: this.amZug });
    this.zeigeStellung(false);
    this.nachZug();
    return true;
  }

  // ---------- Bühne ----------

  /** Bühnenbefehle laufen nacheinander; Befehle einer verlassenen Partie verfallen. */
  buehne(fn, fenDanach) {
    const { lauf } = this;
    this.warteschlange = this.warteschlange.then(async () => {
      if (lauf !== this.lauf) return;
      let uhr;
      const zuLange = new Promise((r) => { uhr = setTimeout(() => r('zu lange'), BUEHNE_MAX_MS); });
      try {
        const ausgang = await Promise.race([fn(), zuLange]);
        if (ausgang === 'zu lange' && fenDanach && lauf === this.lauf) this.brett.setPosition(fenDanach, { animate: false });
      } catch (f) {
        console.error('Bühne:', f);
        if (fenDanach && lauf === this.lauf) this.brett.setPosition(fenDanach, { animate: false });
      } finally {
        clearTimeout(uhr);
      }
    });
    return this.warteschlange;
  }

  zeigeStellung(animate) {
    const fen = this.fenBei(this.sichtPly);
    this.buehne(() => this.brett.setPosition(fen, { animate }));
    this.markiere();
  }

  markiere() {
    const ply = this.sichtPly;
    const letzter = this.zuege[ply - 1];
    const eigene = this.live && !this.ende;
    this.brett.setHighlights({
      lastMove: letzter ? { from: letzter.from, to: letzter.to } : null,
      check: schachFeld(this.fenBei(ply)),
      hint: this.tipp && this.tipp.ply === ply ? { from: this.tipp.from, to: this.tipp.to } : null,
      premove: eigene && this.vorauszug ? { from: this.vorauszug.from, to: this.vorauszug.to } : null,
    });
    this.setzeBedienung();
  }

  setzeBedienung() {
    let farben = [];
    if (this.aktiv && this.live && !this.zuschauer) {
      if (this.modus === 'lokal') farben = [this.amZug];
      else if (this.amZug === this.meineFarbe || this.vorauszugAn) farben = [this.meineFarbe];
    }
    // Nur bei echten Änderungen melden, sonst würde ein Serverstand mitten im Ziehen die Figur loslassen.
    const schluessel = `${this.lauf}|${farben}|${this.zuege.length}|${this.sichtPly}|${this.amZug}|${this.vorauszugAn}`;
    if (schluessel === this.bedienung) return;
    this.bedienung = schluessel;
    this.brett.setInteractive({ colors: farben, legalMoves: (feld) => this.moegliche(feld) });
  }

  moegliche(feld) {
    if (!this.aktiv || !this.live || this.zuschauer) return [];
    const figur = this.chess.get(feld);
    if (!figur) return [];
    if (this.wartetAufGegner) return this.vorauszugAn && figur.color === this.meineFarbe ? vorauszuege(this.chess, feld) : [];
    if (figur.color !== this.amZug || (this.modus === 'bot' && figur.color !== this.meineFarbe)) return [];
    return this.chess.moves({ square: feld, verbose: true });
  }

  // ---------- Ziehen ----------

  async zugVomBrett({ from, to }) {
    if (!this.aktiv || !this.live || this.umwandlungOffen) return this.brett.rejectMove();
    const passende = this.moegliche(from).filter((z) => z.to === to);
    if (!passende.length) return this.brett.rejectMove();
    if (this.wartetAufGegner) {
      const figur = this.chess.get(from);
      const umwandeln = figur?.type === 'p' && (to[1] === '8' || to[1] === '1');
      // Die Figur bleibt stehen, bis der Gegner gezogen hat. Erst markieren: So erkennt das Brett den Vorauszug und klingt nicht nach Fehler.
      if (!umwandeln) this.setzeVorauszug({ from, to });
      this.brett.rejectMove();
      if (!umwandeln) return;
      const { lauf } = this;
      const promotion = await this.frageUmwandlung();
      if (lauf !== this.lauf || !this.aktiv || !this.live || !this.vorauszugAn || !promotion) return;
      this.setzeVorauszug({ from, to, promotion });
      this.spieleVorauszug(); // der Gegner kann gezogen haben, während die Auswahl offen war
      return;
    }
    let promotion;
    if (passende[0].promotion) {
      const { lauf } = this;
      const ply = this.zuege.length;
      promotion = await this.frageUmwandlung();
      if (lauf !== this.lauf) return;
      if (!promotion || !this.aktiv || !this.live || ply !== this.zuege.length) return this.brett.rejectMove();
    }
    this.eigenerZug(from + to + (promotion ?? ''));
  }

  async frageUmwandlung() {
    const { lauf } = this;
    this.umwandlungOffen = true;
    try {
      return await this.overlay.askPromotion(this.meineFarbe ?? this.amZug);
    } finally {
      if (lauf === this.lauf) this.umwandlungOffen = false;
    }
  }

  eigenerZug(uci) {
    const ply = this.zuege.length;
    if (!this.fuehreAus(uci)) return this.brett.rejectMove();
    if (this.modus === 'online') {
      this.unbestaetigt = { partie: this.stand.partie, ply, uci };
      // Die eigene Uhr hält sofort an; der Server schickt gleich den maßgeblichen Stand.
      this.uhr.druecke(gegner(this.amZug), ply === 0);
      if (!this.raum.zug(this.stand.partie, ply, uci)) this.overlay.toast('Keine Verbindung. Der Zug wird nachgereicht.', 'fehler');
    } else {
      this.nachZug();
    }
    this.aktualisiere();
  }

  /** Führt einen Zug in Partie und Bühne aus (ohne Uhr und Folgen). */
  fuehreAus(uci, { still = false } = {}) {
    const zug = zieheUci(this.chess, uci);
    if (!zug) return null;
    const warLive = this.live;
    this.zuege.push(zug);
    this.sicht = null;
    this.tipp = null;
    if (!still) {
      if (!warLive) this.buehne(() => this.brett.setPosition(zug.before, { animate: false }));
      this.buehne(async () => {
        await this.brett.playMove(zug);
        if (zug.san.endsWith('+') || zug.san.endsWith('#')) this.ton('check', { color: zug.color });
        if (this.zeit) this.ton('clock', { color: zug.color });
      }, zug.after);
      this.markiere();
    }
    return zug;
  }

  /** Bot/Lokal: Uhr, Ende, nächster Spieler. Auch zum Start und nach dem Zurücknehmen. */
  nachZug() {
    const ply = this.zuege.length;
    if (ply > 0 && this.uhrNach.length === ply) {
      this.uhr.druecke(this.zuege[ply - 1].color, ply === 1);
      this.uhrNach.push(this.uhr.zeiten());
    }
    const ende = endeDurchStellung(this.chess);
    if (ende) return this.beende(ende);
    this.sichere();
    this.setzeBedienung();
    this.aktualisiere();
    if (this.modus === 'bot' && this.amZug !== this.meineFarbe) this.lassBotDenken();
    else this.bewerte();
  }

  async lassBotDenken() {
    const { lauf, bot } = this;
    const ply = this.zuege.length;
    const frage = (this.botFrage = Symbol('Botzug'));
    this.denkt = true;
    this.analyseNr++;
    this.analyzer?.stop();
    const { w, b } = this.uhr.zeiten();
    const inc = this.zeit?.incMs;
    let uci = null;
    try {
      const [antwort] = await Promise.all([
        bot.getMove({
          fen: this.chess.fen(), startFen: new Chess().fen(), moves: this.zuege.map(alsUci),
          ...(this.zeit && { wtime: w, btime: b, winc: inc, binc: inc }),
        }),
        warte(this.zeit ? Math.min(BOT_MIN_MS, (this.amZug === 'w' ? w : b) / 20) : BOT_MIN_MS),
      ]);
      uci = antwort?.uci;
    } catch (f) {
      if (frage === this.botFrage && lauf === this.lauf) console.error('Bot:', f);
    }
    if (lauf !== this.lauf || frage !== this.botFrage) return;
    this.denkt = false;
    if (!this.aktiv || ply !== this.zuege.length) return;
    if (!uci || !this.fuehreAus(uci)) {
      // Eine gestörte Engine darf die Partie nicht aufhängen.
      this.overlay.toast(`${this.botInfo.name} hat geraten: Die Engine ist gestört.`, 'fehler');
      const alle = this.chess.moves({ verbose: true });
      this.fuehreAus(alsUci(alle[Math.floor(Math.random() * alle.length)]));
    }
    this.nachZug();
    this.spieleVorauszug();
  }

  // ---------- Ende ----------

  beende({ ergebnis, grund }, { sofort = false } = {}) {
    if (this.ende) return;
    this.ende = { ergebnis, grund };
    this.uhr.halte();
    this.vorauszug = null;
    this.tipp = null;
    this.denkt = false;
    this.botFrage = null;
    this.bot?.stop();
    if (this.modus !== 'online') vergiss(GESPEICHERT);
    this.markiere();
    this.aktualisiere();
    if (!sofort && this.live && (grund === 'matt' || grund === 'aufgabe')) {
      const verlierer = ergebnis === '1-0' ? 'b' : 'w';
      this.buehne(() => this.brett.toppleKing(verlierer));
    }
    const { lauf } = this;
    this.warteschlange.then(async () => {
      if (lauf !== this.lauf) return;
      if (!sofort) {
        this.ton('end', { result: meinErgebnis(ergebnis, this.meineFarbe) });
        await warte(ERGEBNIS_PAUSE_MS);
      }
      if (lauf !== this.lauf || !this.ende) return;
      this.overlay.showResult({ result: ergebnis, reason: grundText(grund, ergebnis), myResult: meinErgebnis(ergebnis, this.meineFarbe), pgn: this.pgn() });
      if (this.modus === 'online') this.zeigeAngebote(true);
      this.bewerte();
    });
  }

  pgn() {
    return pgnText({
      zuege: this.zuege.map(alsUci), weiss: this.namen.w.name, schwarz: this.namen.b.name, zeit: this.zeit,
      ergebnis: this.ende?.ergebnis, grund: this.ende?.grund,
      anlass: { bot: 'Partie gegen Bot', lokal: 'Partie am Brett', online: 'Online-Partie' }[this.modus],
      ort: globalThis.location?.host,
    });
  }

  async kopierePgn() {
    if (this.ende || !this.modus) return; // nach dem Ende kopiert das Overlay selbst
    const ok = await this.kopiere?.(this.pgn());
    this.overlay.toast(ok ? 'PGN kopiert' : 'Kopieren nicht möglich', ok ? 'info' : 'fehler');
  }

  gibAuf() {
    if (!this.aktiv || this.zuschauer) return;
    if (this.modus === 'online') {
      if (!this.raum.aufgeben()) this.overlay.toast('Keine Verbindung', 'fehler');
      return;
    }
    const verlierer = this.modus === 'bot' ? this.meineFarbe : this.amZug;
    this.beende({ ergebnis: siegFuer(gegner(verlierer)), grund: 'aufgabe' });
  }

  async bieteRemis() {
    if (!this.aktiv || this.zuschauer) return;
    if (this.modus === 'online') {
      if (!this.raum.remis()) this.overlay.toast('Keine Verbindung', 'fehler');
      return;
    }
    if (this.modus === 'lokal') return this.overlay.showOffer({ kind: 'remis', from: FARBNAME[this.amZug] });
    if (this.zuege.length < 20) return this.overlay.toast(`${this.botInfo.name} möchte weiterspielen.`);
    const { lauf } = this;
    const ply = this.zuege.length;
    const a = await this.analysiere({ fen: this.chess.fen(), movetimeMs: 500 });
    if (lauf !== this.lauf || !this.aktiv || ply !== this.zuege.length) return;
    // Der Bot nimmt an, wenn er nicht besser steht.
    const fuerBot = a ? (a.mate ? Math.sign(a.mate) * 10_000 : a.evalCp) * (this.meineFarbe === 'w' ? -1 : 1) : Infinity;
    if (fuerBot <= 15) this.beende({ ergebnis: '1/2-1/2', grund: 'einigung' });
    else this.overlay.toast(`${this.botInfo.name} lehnt das Remis ab.`);
  }

  antworte({ kind, accept }) {
    if (this.modus === 'online') {
      if (!this.raum?.antworte(kind, Boolean(accept))) this.overlay.toast('Keine Verbindung', 'fehler');
    } else if (this.modus === 'lokal' && kind === 'remis' && accept && this.aktiv) {
      this.beende({ ergebnis: '1/2-1/2', grund: 'einigung' });
    }
  }

  // ---------- Zurücknehmen ----------

  /** Anzahl Halbzüge, die ein Zurücknehmen gerade entfernt; 0 = nicht möglich. */
  ruecknahme() {
    const n = this.zuege.length;
    if (!this.aktiv || this.zuschauer || !n) return 0;
    if (this.modus === 'lokal') return 1;
    const anzahl = this.amZug === this.meineFarbe ? 2 : 1;
    return n >= anzahl ? anzahl : 0;
  }

  nimmZurueck() {
    const anzahl = this.ruecknahme();
    if (!anzahl) return;
    if (this.modus === 'online') {
      if (!this.raum.zuruecknehmen()) this.overlay.toast('Keine Verbindung', 'fehler');
      return;
    }
    this.botFrage = null;
    this.denkt = false;
    this.bot?.stop();
    this.entferne(anzahl);
    const ply = this.zuege.length;
    this.uhrNach.length = ply + 1;
    this.uhr.setze({ ...this.uhrNach[ply], laeuft: ply ? this.amZug : null });
    this.overlay.hideOffer();
    this.nachZug();
  }

  entferne(anzahl) {
    if (!this.live) {
      this.sicht = null;
      const fen = this.chess.fen();
      this.buehne(() => this.brett.setPosition(fen, { animate: false }));
    }
    for (let i = 0; i < anzahl; i++) {
      this.chess.undo();
      const zug = this.zuege.pop();
      const fen = this.chess.fen();
      this.buehne(() => this.brett.undoMove(zug, fen), fen);
    }
    this.tipp = null;
    this.vorauszug = null;
    this.markiere();
  }

  // ---------- Blättern, Drehen ----------

  geheZu(ply) {
    if (!this.modus || !Number.isInteger(ply)) return;
    const ziel = Math.max(0, Math.min(ply, this.zuege.length));
    if (ziel === this.sichtPly) return;
    this.sicht = ziel === this.zuege.length ? null : ziel;
    this.wert = null;
    this.zeigeStellung(true);
    this.aktualisiere();
    this.bewerte();
  }

  drehe(farbe) {
    this.ausrichtung = farbe === 'w' || farbe === 'b' ? farbe : gegner(this.ausrichtung);
    this.brett.setOrientation(this.ausrichtung, { animate: true });
  }

  // ---------- Tipp, Bewertung, Analyse ----------

  /** In einer laufenden Online-Partie gibt es keinerlei Engine-Hilfe, auch nicht für Zuschauer. */
  async analysiere(auftrag) {
    if (this.onlineLaeuft || !this.createAnalyzer) return null;
    const nr = ++this.analyseNr;
    this.analyzer ??= this.createAnalyzer();
    this.analyzer.stop();
    try {
      const a = await this.analyzer.analyse(auftrag);
      return nr === this.analyseNr ? a : null;
    } catch (f) {
      if (nr === this.analyseNr) console.warn('Analyse:', f);
      return null;
    }
  }

  async gibTipp() {
    if (this.onlineLaeuft) return this.overlay.toast('In Online-Partien gibt es keine Tipps.');
    if (!this.kannTipp()) return;
    const { lauf } = this;
    const ply = this.zuege.length;
    this.tippLaeuft = true;
    this.aktualisiere();
    const a = await this.analysiere({ fen: this.chess.fen(), movetimeMs: 1200 });
    if (lauf !== this.lauf) return;
    this.tippLaeuft = false;
    if (a?.bestUci && ply === this.zuege.length && this.live) {
      this.tipp = { ply, from: a.bestUci.slice(0, 2), to: a.bestUci.slice(2, 4) };
      this.wert = { evalCp: a.evalCp, mate: a.mate };
      this.markiere();
    }
    this.aktualisiere();
  }

  kannTipp() {
    return Boolean(this.createAnalyzer) && this.aktiv && this.live && !this.tippLaeuft && this.modus !== 'online'
      && (this.modus === 'lokal' || this.amZug === this.meineFarbe);
  }

  setzeBewertung(an) {
    this.bewertungAn = Boolean(an);
    if (!an && !this.analyseAn) this.wert = null;
    this.aktualisiere();
    this.bewerte();
  }

  starteAnalyse() {
    if (!this.ende) return this.overlay.toast('Die Analyse gibt es nach der Partie.');
    this.analyseAn = true;
    this.overlay.setSetting?.('evalBar', true);
    this.bewerte();
  }

  async bewerte() {
    if (!this.modus || this.onlineLaeuft || this.denkt || this.tippLaeuft) return;
    if (!this.bewertungAn && !this.analyseAn) return;
    const { lauf } = this;
    const ply = this.sichtPly;
    const fen = this.fenBei(ply);
    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      this.wert = chess.isCheckmate() ? { evalCp: chess.turn() === 'w' ? -10_000 : 10_000, mate: null } : { evalCp: 0, mate: null };
      return this.aktualisiere();
    }
    const a = await this.analysiere({ fen, movetimeMs: this.analyseAn ? 900 : 350 });
    if (!a || lauf !== this.lauf || ply !== this.sichtPly) return;
    this.wert = { evalCp: a.evalCp, mate: a.mate };
    if (this.analyseAn && this.ende && a.bestUci) {
      this.tipp = { ply, from: a.bestUci.slice(0, 2), to: a.bestUci.slice(2, 4) };
      this.markiere();
    }
    this.aktualisiere();
  }

  // ---------- Anzeige ----------

  ticke() {
    if (!this.modus) return;
    if (this.aktiv && this.zeit) {
      const am = this.uhr.laeuft;
      if (this.modus !== 'online' && this.uhr.abgelaufen()) this.beende(endeDurchAusfall(this.chess, am, 'zeit'));
      else if (am && !this.zuschauer && (this.modus === 'lokal' || am === this.meineFarbe)) {
        const rest = this.uhr.rest(am);
        const sekunde = rest <= KNAPP_MS && rest > 0 ? Math.ceil(rest / 1000) : null;
        if (sekunde !== null && sekunde !== this.letzteSekunde) this.ton('tick', { strength: 0.5 + (10 - sekunde) * 0.05 });
        this.letzteSekunde = sekunde;
      }
    }
    const { w, b } = this.uhr.zeiten();
    this.overlay.update({ ...this.uhrBild(w, b), status: this.statusText() });
    this.brett.setClock(w, b, this.uhr.laeuft);
  }

  uhrBild(w, b) {
    return this.zeit ? { whiteMs: w, blackMs: b, activeColor: this.uhr.laeuft } : { whiteMs: null, blackMs: null, activeColor: null };
  }

  statusText() {
    if (this.ende) return this.live ? '' : 'Frühere Stellung';
    if (!this.live) return 'Frühere Stellung';
    if (this.modus === 'online') {
      const seite = this.zuschauer ? ['w', 'b'] : [gegner(this.meineFarbe)];
      for (const f of seite) {
        if (this.fristEnde?.[f]) {
          const sek = Math.max(0, Math.ceil((this.fristEnde[f] - performance.now()) / 1000));
          return `${this.namen[f].name} ist weg, noch ${sek} s`;
        }
      }
      if (this.zuschauer) return this.chess.inCheck() ? 'Schach' : 'Du schaust zu';
    }
    if (this.denkt) return `${this.botInfo.name} denkt nach`;
    if (this.chess.inCheck()) return 'Schach';
    if (this.modus === 'lokal') return `${FARBNAME[this.amZug]} am Zug`;
    return this.amZug === this.meineFarbe ? 'Du bist am Zug' : `${this.namen[this.amZug].name} ist am Zug`;
  }

  aktualisiere() {
    if (!this.modus) return;
    const ply = this.sichtPly;
    const { w, b } = this.uhr.zeiten();
    const zeigen = this.wert && !this.onlineLaeuft && (this.bewertungAn || this.analyseAn);
    this.overlay.update({
      ...this.uhrBild(w, b),
      turn: this.amZug, moves: this.zuege, viewPly: ply,
      captured: geschlagene(this.zuege.slice(0, ply)), materialDiff: materialVorteil(this.fenBei(ply)),
      evalCp: zeigen ? this.wert.evalCp : null, mate: zeigen ? this.wert.mate : null,
      status: this.statusText(), canUndo: this.ruecknahme() > 0, canHint: this.kannTipp(), orientation: this.ausrichtung,
    });
  }

  // ---------- Revanche, Verlassen ----------

  revanche() {
    if (!this.ende) return;
    if (this.modus === 'online') {
      if (!this.raum?.revanche()) this.overlay.toast('Keine Verbindung', 'fehler');
    } else if (this.modus === 'bot') this.starteBot({ botId: this.botInfo.id, color: gegner(this.meineFarbe), time: this.zeit });
    else this.starteLokal({ time: this.zeit });
  }

  verlasse(menue = {}) {
    if (this.onlineLaeuft && !this.zuschauer) this.raum?.aufgeben();
    if (this.modus === 'bot' || this.modus === 'lokal') vergiss(GESPEICHERT);
    this.zumMenue(menue);
  }

  zumMenue(menue = {}) {
    this.beendeHelfer();
    this.brichSucheAb();
    this.lauf++;
    this.leere();
    this.brett.setInteractive({ colors: [], legalMoves: () => [] });
    this.brett.setHighlights({ lastMove: null, check: null, hint: null, premove: null });
    const fen = new Chess().fen();
    this.buehne(() => this.brett.setPosition(fen, { animate: true }));
    this.overlay.showMenu(menue);
    this.dispatchEvent(new CustomEvent('partie', { detail: { modus: null } }));
  }

  // ---------- Online ----------

  trenneRaum() {
    const { raum } = this;
    this.raum = null;
    raum?.schliesse();
    if (raum) this.dispatchEvent(new CustomEvent('raum', { detail: { code: null } }));
  }

  brichSucheAb() {
    if (this.lobby) this.raum?.aufgeben(); // Einladung zurückziehen, damit der Link niemanden mehr warten lässt
    this.lobby = null;
    this.anfrage = null;
    this.suche?.schliesse();
    this.suche = null;
    this.trenneRaum();
  }

  async erstelleRaum({ color = 'zufall', time = null, name = '' }) {
    this.brichSucheAb();
    const anfrage = (this.anfrage = {});
    let daten;
    try {
      daten = await this.netz.erstelleRaum({ farbe: color, zeit: time, name });
    } catch (f) {
      if (anfrage === this.anfrage) this.overlay.toast(f.message, 'fehler');
      return;
    }
    if (anfrage !== this.anfrage) return;
    this.zeigeLobby(daten.code, daten.farbe, daten.zeit);
    this.verbindeRaum({ code: daten.code, token: daten.token, name });
  }

  zeigeLobby(code, farbe, zeit) {
    this.lobby = code;
    this.overlay.showLobby({ code, url: this.einladung(code), color: farbe, time: zeit });
  }

  treteBei({ code, name = '' }) {
    this.brichSucheAb();
    this.verbindeRaum({ code: String(code).toUpperCase().replace(/[^A-Z0-9]/g, ''), name });
  }

  sucheGegner({ time = null, name = '' }) {
    this.brichSucheAb();
    this.overlay.showSearching({ waiting: null });
    const suche = (this.suche = new this.netz.Suche({ zeit: time, name }));
    const o = (n, fn) => suche.addEventListener(n, (e) => { if (suche === this.suche) fn(e.detail); });
    o('warte', ({ anzahl }) => this.overlay.showSearching({ waiting: anzahl }));
    o('verbindung', ({ zustand }) => { if (zustand === 'getrennt') this.overlay.showSearching({ waiting: null }); });
    o('beendet', ({ text }) => { this.brichSucheAb(); this.overlay.showMenu({ message: text }); });
    o('gepaart', ({ code, token }) => { this.suche = null; this.verbindeRaum({ code, token, name }); });
  }

  verbindeRaum(daten) {
    const raum = (this.raum = new this.netz.OnlineRaum(daten));
    this.stand = null;
    const o = (n, fn) => raum.addEventListener(n, (e) => {
      if (raum !== this.raum) return;
      try { fn(e.detail); } catch (f) { this.stoerung(f); raum.sync(); }
    });
    o('verbindung', ({ zustand }) => this.overlay.setConnection(zustand));
    this.chatListe = [];
    const zeigeChat = (c) => this.overlay.addChat({ from: c.name, text: c.text, own: c.eigen });
    o('willkommen', ({ chat }) => {
      if (this.modus === 'online') chat.slice(this.chatListe.length).forEach(zeigeChat); // während der Trennung verpasst
      this.chatListe = chat;
    });
    o('stand', (s) => this.empfangeStand(s));
    o('zug', (z) => this.empfangeZug(z));
    o('chat', (c) => { this.chatListe.push(c); zeigeChat(c); });
    o('hinweis', ({ art }) => {
      this.overlay.toast({ remis: 'Remis abgelehnt', zuruecknehmen: 'Zurücknehmen abgelehnt', revanche: 'Revanche abgelehnt' }[art] ?? 'Abgelehnt');
    });
    o('fehler', ({ code, text }) => {
      if (code === 'illegal') this.unbestaetigt = null; // nicht erneut senden
      // Diese beiden heilt der gleich folgende Vollzustand von selbst.
      if (code !== 'veraltet' && code !== 'raum-unbekannt') this.overlay.toast(text, 'fehler');
    });
    o('beendet', ({ code, text }) => {
      if (code === 'raum-unbekannt') this.netz.vergissToken?.(raum.code);
      if (this.modus === 'online' && this.ende) return this.overlay.toast(text, 'fehler');
      this.trenneRaum();
      this.zumMenue({ message: text });
    });
    this.dispatchEvent(new CustomEvent('raum', { detail: { code: daten.code } }));
  }

  empfangeStand(s) {
    const { raum } = this;
    if (s.status === 'wartet') {
      this.stand = s;
      const meine = s.du;
      if (this.lobby !== s.code || this.modus) this.zeigeLobby(s.code, meine, s.zeit);
      return;
    }
    const neu = !this.stand || this.stand.partie !== s.partie || this.modus !== 'online' || this.meineFarbe !== s.du;
    const warEnde = !neu && this.ende;
    this.stand = s;
    this.lobby = null;
    if (neu) {
      this.beginne({
        modus: 'online', zeit: s.zeit, meineFarbe: s.du, zuschauer: s.du === null, ausrichtung: s.du ?? 'w',
        namen: { w: { name: s.spieler.w.name }, b: { name: s.spieler.b.name } },
      });
      this.stand = s;
      for (const c of this.chatListe) this.overlay.addChat({ from: c.name, text: c.text, own: c.eigen });
      for (const u of s.zuege) this.zuege.push(zieheUci(this.chess, u));
      this.zeigeStellung(s.zuege.length === 0);
    } else {
      this.gleicheAb(s);
    }
    this.uhr.setze(s.uhr, raum.latenz);
    if (this.unbestaetigt) this.uhr.laeuft = s.uhr.laeuft && this.amZug; // eigener Zug ist noch unterwegs
    const jetzt = performance.now();
    this.fristEnde = {};
    for (const f of ['w', 'b']) if (s.spieler[f].fristMs !== null) this.fristEnde[f] = jetzt + s.spieler[f].fristMs;
    if (s.du) this.overlay.setOpponentPresence(s.spieler[gegner(s.du)].da);

    if (s.status === 'ende' && !warEnde) {
      if (s.ergebnis === '*') {
        this.trenneRaum();
        this.zumMenue({ message: s.du ? 'Partie abgebrochen: Es wurde nicht gezogen.' : 'Die Partie wurde abgebrochen.' });
        return;
      }
      this.beende({ ergebnis: s.ergebnis, grund: s.grund }, { sofort: neu });
    }
    this.markiere();
    this.zeigeAngebote();
    this.aktualisiere();
    this.spieleVorauszug();
  }

  /** Bringt die eigene Zugliste auf den Serverstand: Überzähliges zurück, Fehlendes nachspielen. */
  gleicheAb(s) {
    const eigene = this.zuege.map(alsUci);
    let gleich = 0;
    while (gleich < eigene.length && gleich < s.zuege.length && eigene[gleich] === s.zuege[gleich]) gleich++;
    const u = this.unbestaetigt;
    if (u && u.partie === s.partie && s.status === 'laeuft' && u.ply === s.zuege.length && gleich === s.zuege.length && eigene.length === u.ply + 1) {
      this.raum.zug(u.partie, u.ply, u.uci); // Zug ging bei einer Unterbrechung verloren
      return;
    }
    this.unbestaetigt = null;
    const zurueck = eigene.length - gleich;
    const vor = s.zuege.slice(gleich);
    if (zurueck > 2 || vor.length > 2) {
      while (this.zuege.length > gleich) { this.chess.undo(); this.zuege.pop(); }
      for (const uci of vor) this.fuehreAus(uci, { still: true });
      this.sicht = null;
      this.vorauszug = null;
      this.zeigeStellung(true);
      return;
    }
    if (zurueck) this.entferne(zurueck);
    for (const uci of vor) this.fuehreAus(uci);
  }

  empfangeZug({ partie, ply, uci, uhr }) {
    if (!this.stand || this.modus !== 'online' || partie !== this.stand.partie) return void this.raum.sync();
    const schon = this.zuege[ply];
    if (schon && alsUci(schon) === uci && this.zuege.length === ply + 1) this.unbestaetigt = null;
    else if (ply !== this.zuege.length || !this.fuehreAus(uci)) return void this.raum.sync();
    this.uhr.setze(uhr, this.raum.latenz);
    this.aktualisiere();
    this.spieleVorauszug();
  }

  /** Schalter in der Spielansicht: aus verwirft auch einen schon gesetzten Vorauszug. */
  schalteVorauszug(an) {
    this.vorauszugAn = Boolean(an);
    if (!this.vorauszugAn) this.vorauszug = null;
    if (this.modus) this.markiere();
  }

  setzeVorauszug(zug) {
    this.vorauszug = zug;
    this.vorauszugSeit = Date.now();
    this.markiere();
  }

  spieleVorauszug() {
    const v = this.vorauszug;
    if (!v || !this.aktiv || this.zuschauer || this.amZug !== this.meineFarbe) return;
    this.vorauszug = null;
    const zug = this.chess.moves({ square: v.from, verbose: true }).find((z) => z.to === v.to && (!z.promotion || z.promotion === (v.promotion ?? 'q')));
    if (zug && !this.ende) this.eigenerZug(alsUci(zug));
    else this.markiere();
  }

  zeigeAngebote(erneut = false) {
    const a = this.stand?.angebote;
    if (!a || this.zuschauer) return;
    const kind = ['revanche', 'zuruecknehmen', 'remis'].find((k) => a[k]);
    const schluessel = kind ? `${kind}:${a[kind]}` : '';
    if (schluessel === this.angebotSchluessel && !erneut) return;
    this.angebotSchluessel = schluessel;
    if (kind) this.overlay.showOffer({ kind, from: a[kind] });
    else this.overlay.hideOffer();
  }

  dispose() {
    clearInterval(this.takt);
    this.beendeHelfer();
    this.analyzer?.dispose();
    this.analyzer = null;
    this.brichSucheAb();
    this.lauf++;
    this.modus = null;
  }
}
