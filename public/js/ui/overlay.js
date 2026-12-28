import { h, setText, saubererText, kopiere } from './dom.js';
import { figur } from './symbole.js';
import { ladeEinstellungen, speichereEinstellungen, istGueltig, EinstellungenBlatt, NAME_MAX } from './einstellungen.js';
import { Menue, codeAus } from './menue.js';
import { Spielansicht } from './spiel.js';
import { Umwandlung, Rueckfrage, Angebot, Ergebnis } from './dialoge.js';

const VERBINDUNG = { verbunden: '', verbinde: 'Verbinde', getrennt: 'Verbindung getrennt', aus: '' };

let webgl2 = null;
const hatWebGL2 = () => {
  if (webgl2 !== null) return webgl2;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl2 = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { webgl2 = false; }
  return webgl2;
};
const istTextfeld = (el) => el instanceof HTMLInputElement && el.type === 'text';

/** Gesamtes Bedien-Overlay. Kennt weder Szene noch Schachregeln noch Netzwerk; Vertrag in docs/ARCHITEKTUR.md. */
export class Overlay extends EventTarget {
  constructor(root, { bots = [] } = {}) {
    super();
    this.root = root;
    this.settings = ladeEinstellungen();
    if (this.settings.view === '3d' && !hatWebGL2()) this.settings.view = '2d';
    this.imSpiel = false;
    this.tastaturModus = false;
    this.offen = []; // Stapel offener Dialoge
    this.pgn = '';
    this.konto = null;

    this.spiel = new Spielansicht(this);
    this.menue = new Menue(this, Array.isArray(bots) ? bots : []);
    this.einstellungen = new EinstellungenBlatt(this);
    this.umwandlung = new Umwandlung(this);
    this.rueckfrage = new Rueckfrage(this);
    this.angebot = new Angebot(this);
    this.ergebnis = new Ergebnis(this);

    this.verbindung = h('div', { class: 'hinweis hinweis-verbindung', role: 'status', hidden: true });
    this.status = h('div', { class: 'hinweis', role: 'status', hidden: true });
    this.toasts = h('div', { class: 'toasts', role: 'status' });
    this.kopfstapel = h('div', { class: 'kopfstapel' }, this.verbindung, this.status, this.angebot.el, this.toasts);

    this.schleier = h('div', { class: 'schleier', hidden: true, on: { click: () => this.#abbrechen() } });
    this.laden = this.#baueLaden();

    root.replaceChildren(this.spiel.el, this.menue.el, this.ergebnis.el, this.schleier, this.einstellungen.el, this.umwandlung.el, this.rueckfrage.el, this.kopfstapel, this.laden);
    /** Quadratischer Platz für das 2D-Brett (Board2D); in 3D ausgeblendet. */
    this.boardSlot = this.spiel.boardSlot;
    this.#ordne();
    this.#eingaben();
    this.#bildschirmtastatur();
  }

  emit(name, detail = {}) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  /** Ansicht und Zustand als Klassen; in der 2D-Partie sitzen Status und Ergebnis im Seitenbereich. */
  #ordne() {
    const zwei = this.settings.view !== '3d';
    const kl = this.root.classList;
    kl.toggle('ansicht-2d', zwei);
    kl.toggle('ansicht-3d', !zwei);
    kl.toggle('im-spiel', this.imSpiel);
    document.documentElement.classList.toggle('zeigt-3d', !zwei);
    if (zwei && this.imSpiel) {
      if (this.kopfstapel.parentElement !== this.spiel.rechts) {
        this.spiel.rechts.prepend(this.kopfstapel, this.ergebnis.el);
        this.spiel.rechts.append(this.rueckfrage.el);
      }
    } else if (this.kopfstapel.parentElement !== this.root) {
      this.root.insertBefore(this.ergebnis.el, this.schleier);
      this.root.insertBefore(this.rueckfrage.el, this.laden);
      this.root.insertBefore(this.kopfstapel, this.laden);
    }
    this.spiel.zeigeAktiven();
  }

  /** In 2D legt Board2D Spalte und Zeile (Bildschirmkoordinaten 0..7) am Slot ab. */
  platziereUmwandlung(el) {
    const ort = /^([0-7]),([0-7])$/.exec(this.boardSlot.dataset.umwandlung || '');
    const amFeld = this.settings.view !== '3d' && ort;
    el.classList.toggle('umwandlung-am-feld', Boolean(amFeld));
    if (!amFeld) { this.root.insertBefore(el, this.laden); return; }
    el.style.setProperty('--spalte', ort[1]);
    el.classList.toggle('umwandlung-von-unten', ort[2] === '7');
    this.spiel.umwandlungsfeld.append(el);
  }

  // ---- Laden
  #baueLaden() {
    this.ladeFiguren = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'].map((t) => figur(t, 'w'));
    return h('div', { class: 'laden', role: 'progressbar', 'aria-label': 'Laden', 'aria-valuemin': '0', 'aria-valuemax': '100', hidden: true },
      h('div', { class: 'laden-titel' }, 'Schach am Kamin'), h('div', { class: 'laden-reihe' }, this.ladeFiguren));
  }

  setLoading(progress) {
    if (progress === null || progress === undefined) { this.laden.hidden = true; return; }
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    this.laden.hidden = false;
    this.laden.setAttribute('aria-valuenow', String(Math.round(p * 100)));
    this.ladeFiguren.forEach((f, i) => { f.style.opacity = String(0.16 + 0.84 * Math.max(0, Math.min(1, p * 8 - i))); });
  }

  // ---- Menü, Lobby, Suche
  /** state: optional { view:'haupt'|'bot'|'online'|'lokal'|'einstellungen', code, message } */
  showMenu(state = {}) {
    const st = state && typeof state === 'object' ? state : {};
    this.#raeumeAuf();
    this.imSpiel = false;
    this.#ordne();
    this.#setzeStatus('');
    this.setConnection('aus');
    this.menue.zeigeMeldung(st.message || '');
    if (st.code) { this.menue.codeFeld.value = codeAus(st.code); this.menue.pruefeCode(); }
    this.menue.el.hidden = false;
    this.menue.zeige(st.view === 'einstellungen' ? 'haupt' : st.view || (st.code || st.message ? 'online' : 'haupt'));
    if (st.view === 'einstellungen') this.oeffneEinstellungen();
  }

  hideMenu() { this.menue.verstecke(); }

  showLobby(daten) { this.#raeumeAuf(); this.menue.el.hidden = false; this.menue.zeigeLobby(daten); }

  showSearching(daten) {
    if (this.menue.sicht !== 'suche') this.#raeumeAuf();
    this.menue.el.hidden = false;
    this.menue.zeigeSuche(daten);
  }

  hideLobby() { if (this.menue.sicht === 'lobby' || this.menue.sicht === 'suche') { this.menue.verstecke(); this.menue.zeige('haupt'); } }

  // ---- Spiel
  showGame(daten) {
    this.#raeumeAuf();
    this.menue.verstecke();
    this.menue.zeige('haupt');
    this.laden.hidden = true;
    this.imSpiel = true;
    this.#ordne();
    this.pgn = '';
    this.#setzeStatus('');
    this.spiel.gegnerDa = true;
    this.spiel.start(daten);
    this.setConnection(daten?.mode === 'online' ? this.verbindungsStand || 'aus' : 'aus');
  }

  update(stand) {
    if (!stand) return;
    this.spiel.update(stand);
    if ('status' in stand) this.#setzeStatus(stand.status);
  }

  /** Zusatz zum Vertrag: Ausrichtung der Namensschilder von außen setzen (idempotent). */
  setOrientation(farbe) { this.spiel.setzeAusrichtung(farbe); }

  #setzeStatus(text) {
    const t = typeof text === 'string' ? saubererText(text, 60) : '';
    if (t === this.statusText) return;
    this.statusText = t;
    setText(this.status, t);
    this.status.hidden = !t;
  }

  setConnection(stand) {
    if (!(stand in VERBINDUNG)) return;
    this.verbindungsStand = stand;
    const t = VERBINDUNG[stand];
    setText(this.verbindung, t);
    this.verbindung.hidden = !t;
    this.verbindung.dataset.stand = stand;
    this.spiel.praesenz(stand, this.spiel.gegnerDa);
  }

  setOpponentPresence(da) { this.spiel.praesenz(this.spiel.verbindung, Boolean(da)); }

  addChat(nachricht) { this.spiel.addChat(nachricht); }

  // ---- Dialoge
  askPromotion(color) { return this.umwandlung.frage(color === 'b' ? 'b' : 'w'); }

  frage(text, ja, nein) { return this.rueckfrage.frage(text, ja, nein); }

  showOffer(angebot) {
    this.angebot.zeige(angebot, this.spiel);
    this.#platziereAngebot();
  }

  hideOffer() { this.angebot.verstecke(); }

  /** Während das Ergebnis offen ist, steht ein Angebot direkt darin statt darüber. */
  #platziereAngebot() {
    const el = this.angebot.el;
    if (!this.ergebnis.el.hidden) { if (el.parentElement !== this.ergebnis.platz) this.ergebnis.platz.append(el); }
    else if (el.parentElement !== this.kopfstapel) this.kopfstapel.insertBefore(el, this.toasts);
  }

  showResult(daten = {}) {
    this.umwandlung.fertig(null);
    this.rueckfrage.fertig(false);
    this.hideOffer();
    this.pgn = typeof daten.pgn === 'string' ? daten.pgn : '';
    this.spiel.ende(true);
    this.spiel.mehrOffen(false);
    this.spiel.chatOffen(false);
    this.ergebnis.fuelle(daten, this.spiel.spectator);
    this.ergebnisZeigen();
  }

  hideResult() {
    this.ergebnis.el.hidden = true;
    this.spiel.aErgebnis.hidden = true;
    this.root.classList.remove('hat-ergebnis');
    this.#platziereAngebot();
  }

  ergebnisZeigen() {
    this.spiel.chatOffen(false);
    this.ergebnis.el.hidden = false;
    this.spiel.aErgebnis.hidden = true;
    this.root.classList.add('hat-ergebnis');
    this.#platziereAngebot();
    if (this.tastaturModus) this.ergebnis.el.focus({ preventScroll: true });
  }

  /** Vom Benutzer weggelegt: Das Brett ist frei, ein Knopf holt das Ergebnis zurück. */
  ergebnisVerbergen() {
    this.hideResult();
    this.spiel.aErgebnis.hidden = !this.imSpiel;
  }

  async kopierePgn() {
    const vorhanden = this.pgn;
    this.emit('copy-pgn');
    if (!vorhanden) return; // laufende Partie: nur das Spiel kennt die PGN
    const ok = await kopiere(vorhanden);
    this.toast(ok ? 'PGN kopiert' : 'Kopieren nicht möglich', ok ? 'info' : 'fehler');
  }

  toast(text, kind = 'info') {
    const t = saubererText(text, 140);
    if (!t) return;
    for (const alt of this.toasts.children) if (alt.textContent === t) alt.remove();
    while (this.toasts.children.length > 1) this.toasts.firstChild.remove();
    const el = h('div', { class: `hinweis toast${kind === 'fehler' ? ' toast-fehler' : ''}` }, t);
    this.toasts.append(el);
    setTimeout(() => el.remove(), kind === 'fehler' ? 5000 : 2600);
  }

  // ---- Einstellungen
  oeffneEinstellungen() {
    this.spiel.mehrOffen(false);
    this.oeffne(this.einstellungen.el);
  }

  /** Angemeldetes Konto {name} oder null. Mit Konto entfällt das freie Namensfeld. */
  setKonto(nutzer) {
    const name = saubererText(nutzer?.name, 32);
    this.konto = name ? { name } : null;
    this.menue.setzeKonto(this.konto);
    this.einstellungen.name.el.hidden = Boolean(this.konto);
  }

  schliesseBlatt(el) { this.schliesse(el); }

  /** Zusatz zum Vertrag: Einstellung setzen. silent = ohne 'setting'-Event (wenn die Änderung von außen kommt). */
  setSetting(key, value, { silent = false } = {}) {
    if (key === 'playerName') value = saubererText(value, NAME_MAX);
    if (!istGueltig(key, value) || this.settings[key] === value) return;
    if (key === 'view' && value === '3d' && !hatWebGL2()) {
      this.einstellungen.setzen('view', '2d');
      this.toast('3D braucht WebGL 2. Aktualisiere den Browser oder schalte die Hardwarebeschleunigung ein.', 'fehler');
      return;
    }
    this.settings[key] = value;
    speichereEinstellungen(this.settings);
    this.einstellungen.setzen(key, value);
    if (key === 'playerName') this.menue.setzeName(value);
    if (key === 'view') { this.spiel.setzeAnsicht(value); this.#ordne(); }
    if (key === 'camera') this.spiel.setzeKamera(value);
    if (key === 'evalBar') this.spiel.bewertung();
    if (key === 'premove') this.spiel.setzeVorauszug(value);
    if (!silent) this.emit('setting', { key, value });
  }

  // ---- Dialogverwaltung
  oeffne(el) {
    if (!el.hidden) return;
    const rueckkehr = this.tastaturModus ? document.activeElement : null;
    this.offen.push({ el, rueckkehr });
    el.hidden = false;
    this.schleier.hidden = false;
    el.focus({ preventScroll: true });
  }

  schliesse(el) {
    const i = this.offen.findIndex((o) => o.el === el);
    el.hidden = true;
    if (el.contains(document.activeElement)) document.activeElement.blur();
    if (i >= 0) {
      const [{ rueckkehr }] = this.offen.splice(i, 1);
      if (rueckkehr?.isConnected && this.tastaturModus) rueckkehr.focus({ preventScroll: true });
    }
    this.schleier.hidden = this.offen.length === 0;
  }

  /** Obersten Dialog so schließen, als hätte man abgelehnt. Liefert true, wenn etwas zuging. */
  #abbrechen() {
    const oben = this.offen.at(-1)?.el;
    if (oben === this.umwandlung.el) this.umwandlung.fertig(null);
    else if (oben === this.rueckfrage.el) this.rueckfrage.fertig(false);
    else if (oben) this.schliesse(oben);
    else if (!this.spiel.mehr.hidden && !this.spiel.hatReiter) this.spiel.mehrOffen(false);
    else if (!this.spiel.chat.hidden && !this.spiel.hatReiter) this.spiel.chatOffen(false);
    else if (!this.ergebnis.el.hidden) this.ergebnisVerbergen();
    else return false;
    return true;
  }

  #raeumeAuf() {
    this.umwandlung.fertig(null);
    this.rueckfrage.fertig(false);
    if (!this.einstellungen.el.hidden) this.schliesse(this.einstellungen.el);
    this.spiel.mehrOffen(false);
    this.spiel.chatOffen(false);
    this.hideOffer();
    this.hideResult();
  }

  // ---- Eingabe
  #eingaben() {
    addEventListener('pointerdown', (e) => {
      this.tastaturModus = false;
      // Tippen neben das Mehr-Menü (auch aufs Brett) schließt es.
      if (!this.spiel.mehr.hidden && !this.spiel.hatReiter && !this.spiel.mehr.contains(e.target) && !this.spiel.aMehr.contains(e.target)) this.spiel.mehrOffen(false);
      // Tippen aufs Brett beendet die Texteingabe.
      if (istTextfeld(document.activeElement) && (!this.root.contains(e.target) || this.boardSlot.contains(e.target))) document.activeElement.blur();
    }, true);
    addEventListener('keydown', (e) => {
      if (e.key === 'Tab') this.tastaturModus = true;
      if (e.key === 'Escape' && this.#abbrechen()) { e.preventDefault(); e.stopImmediatePropagation(); }
      if (e.key === 'Tab') this.#fangeFokus(e);
    }, true);

    // Nach Maus oder Finger gibt jedes Bedienelement den Fokus ab, sonst löst die Leertaste es erneut aus.
    this.root.addEventListener('click', (e) => {
      if (this.tastaturModus) return;
      const a = document.activeElement;
      if (a && this.root.contains(a) && !istTextfeld(a) && !(e.target instanceof HTMLLabelElement)) a.blur();
    });
    this.root.addEventListener('change', (e) => {
      if (!this.tastaturModus && !istTextfeld(e.target)) e.target.blur();
    });

    // Tippen in Feldern und Auslösen von Knöpfen darf die Spielsteuerung am window nicht erreichen.
    for (const art of ['keydown', 'keyup', 'keypress']) {
      this.root.addEventListener(art, (e) => {
        const t = e.target;
        if (istTextfeld(t)) { e.stopPropagation(); return; }
        if (t instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) e.stopPropagation();
        if (t instanceof HTMLInputElement && (e.key === ' ' || e.key.startsWith('Arrow'))) e.stopPropagation();
      });
    }
    this.root.addEventListener('contextmenu', (e) => { if (!istTextfeld(e.target)) e.preventDefault(); });
  }

  #fangeFokus(e) {
    const dialog = this.offen.at(-1)?.el;
    if (!dialog) return;
    const ziele = [...dialog.querySelectorAll('button, input')].filter((el) => !el.disabled && el.offsetParent !== null && !(el.type === 'radio' && !el.checked));
    if (!ziele.length) return;
    const a = document.activeElement;
    const erstes = ziele[0]; const letztes = ziele.at(-1);
    if (!dialog.contains(a) || (e.shiftKey && (a === erstes || a === dialog))) { e.preventDefault(); (e.shiftKey ? letztes : erstes).focus(); }
    else if (!e.shiftKey && a === letztes) { e.preventDefault(); erstes.focus(); }
  }

  /** Höhe der Bildschirmtastatur als CSS-Variable, damit Chat und Codefeld darüber bleiben. */
  #bildschirmtastatur() {
    const vv = window.visualViewport;
    if (!vv) return;
    let wert = -1;
    const messen = () => {
      if (vv.scale > 1.05) return;
      const hoehe = Math.max(0, Math.round(document.documentElement.clientHeight - vv.height - vv.offsetTop));
      const neu = hoehe > 80 ? hoehe : 0;
      if (neu === wert) return;
      wert = neu;
      this.root.style.setProperty('--tastatur', `${neu}px`);
      this.root.classList.toggle('tastatur-offen', neu > 0);
      const a = document.activeElement;
      if (neu && istTextfeld(a) && this.menue.el.contains(a)) requestAnimationFrame(() => a.scrollIntoView({ block: 'center' }));
    };
    vv.addEventListener('resize', messen);
    vv.addEventListener('scroll', messen);
    messen();
  }
}
