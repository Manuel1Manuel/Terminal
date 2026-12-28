import { h, setText, saubererText, neueId } from './dom.js';
import { figur, zeichen, person, FIGUR_NAME } from './symbole.js';
import { Uhr } from './uhr.js';

const DEUTSCH = { N: 'S', B: 'L', R: 'T', Q: 'D' };
/** Englische SAN nur für die Anzeige ins Deutsche umsetzen. */
export const sanDeutsch = (san) => String(san ?? '').replace(/[NBRQ]/g, (b) => DEUTSCH[b]).replace(/O/g, '0');

const RANG = { q: 0, r: 1, b: 2, n: 3, p: 4 };
const KAMERA_KURZ = { sitz: 'Tisch', oben: 'Oben', frei: 'Frei' };
const KAMERA = { sitz: 'Am Tisch', oben: 'Von oben', frei: 'Frei' };
const CHAT_MAX = 200;
const CHAT_ZEILEN = 200;

class Schild {
  constructor() {
    this.punkt = h('span', { class: 'praesenz', hidden: true });
    this.name = h('span', { class: 'schild-name' });
    this.elo = h('span', { class: 'schild-elo' });
    this.weg = h('span', { class: 'schild-weg', hidden: true }, 'abwesend');
    this.figuren = h('span', { class: 'beute' });
    this.plus = h('span', { class: 'beute-plus' });
    this.uhr = new Uhr();
    this.bild = h('span', { class: 'schild-bild', 'aria-hidden': 'true' }, person());
    this.el = h('div', { class: 'schild' }, this.bild,
      h('div', { class: 'schild-text' },
        h('div', { class: 'schild-zeile' }, this.punkt, this.name, this.elo, this.weg),
        h('div', { class: 'beute-zeile' }, this.figuren, this.plus)),
      this.uhr.el);
    this.beute = null;
  }

  spieler(farbe, info) {
    this.el.dataset.farbe = farbe;
    const n = saubererText(info?.name, 24) || (farbe === 'w' ? 'Weiß' : 'Schwarz');
    setText(this.name, n);
    this.name.title = n;
    setText(this.elo, info?.elo ? String(info.elo) : '');
    this.uhr.el.setAttribute('aria-label', `Uhr ${n}`);
  }

  setzeBeute(typen, farbe, plus) {
    const liste = [...(typen || [])].map((t) => String(t).toLowerCase()).filter((t) => t in RANG).sort((a, b) => RANG[a] - RANG[b]);
    const schluessel = `${farbe}${liste.join('')}${plus}`;
    if (schluessel === this.beute) return;
    this.beute = schluessel;
    const knoten = [];
    let vorher = null;
    for (const t of liste) {
      const f = figur(t, farbe);
      if (vorher && vorher !== t) f.classList.add('beute-neu');
      vorher = t;
      knoten.push(f);
    }
    this.figuren.replaceChildren(...knoten);
    const worte = Object.keys(RANG).map((t) => [liste.filter((x) => x === t).length, t]).filter(([z]) => z).map(([z, t]) => `${z} ${FIGUR_NAME[t]}`);
    if (worte.length) { this.figuren.setAttribute('role', 'img'); this.figuren.setAttribute('aria-label', `Geschlagen: ${worte.join(', ')}`); }
    else { this.figuren.removeAttribute('role'); this.figuren.removeAttribute('aria-label'); }
    setText(this.plus, plus > 0 ? `+${plus}` : '');
  }
}

export class Spielansicht {
  constructor(ui) {
    this.ui = ui;
    this.oben = new Schild();
    this.unten = new Schild();
    this.oben.el.classList.add('schild-oben');
    this.unten.el.classList.add('schild-unten');
    this.stand = {};
    this.moves = [];
    this.zugKnoten = [];
    this.ply = -1;
    this.ungelesen = 0;

    // Bewertungsbalken
    this.balkenWeiss = h('div', { class: 'balken-weiss' });
    this.balkenZahl = h('div', { class: 'balken-zahl' });
    this.balken = h('div', { class: 'balken', hidden: true }, h('div', { class: 'balken-bahn' }, this.balkenWeiss), this.balkenZahl);

    // Zugliste
    this.liste = h('div', { class: 'zuege', role: 'group', 'aria-label': 'Züge' });
    this.liste.addEventListener('click', (e) => {
      const k = e.target.closest('button[data-ply]');
      if (k) ui.emit('goto-ply', { ply: Number(k.dataset.ply) });
    });
    const blaetter = (name, text, ziel) => h('button', { type: 'button', class: 'blaetter', 'aria-label': text, on: { click: () => {
      const p = ziel();
      if (p !== this.sichtPly) ui.emit('goto-ply', { ply: p });
    } } }, zeichen(name));
    this.bAnfang = blaetter('anfang', 'Zum Anfang', () => 0);
    this.bVor = blaetter('vorher', 'Zug zurück', () => Math.max(0, this.sichtPly - 1));
    this.bNach = blaetter('naechster', 'Zug vor', () => Math.min(this.moves.length, this.sichtPly + 1));
    this.bEnde = blaetter('ende', 'Zum letzten Zug', () => this.moves.length);
    this.zugfeld = h('section', { class: 'zugfeld', 'aria-label': 'Partieverlauf' }, this.liste,
      h('div', { class: 'blaettern' }, this.bAnfang, this.bVor, this.bNach, this.bEnde));
    this.zugfeld.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: this.bVor, ArrowRight: this.bNach, Home: this.bAnfang, End: this.bEnde }[e.key];
      if (!k) return;
      e.preventDefault(); e.stopPropagation();
      if (!k.disabled) k.click();
    });

    // Aktionen
    this.kameraText = h('span', { class: 'aktion-text' });
    this.kameraBild = h('span', { class: 'aktion-bild' });
    const aktion = (name, text, fn, extra = '') => h('button', { type: 'button', class: `aktion ${extra}`.trim(), 'aria-label': text, title: text, on: { click: fn } },
      h('span', { class: 'aktion-bild' }, zeichen(name)), h('span', { class: 'aktion-text' }, text));
    this.aZurueck = aktion('zurueck', 'Zurück', () => ui.emit('undo'));
    this.aTipp = aktion('tipp', 'Tipp', () => ui.emit('hint'));
    this.aVoraus = aktion('voraus', 'Vorauszug', () => ui.setSetting('premove', !ui.settings.premove), 'aktion-voraus');
    this.setzeVorauszug(ui.settings.premove);
    this.aDrehen = aktion('drehen', 'Drehen', () => {
      this.setzeAusrichtung(this.ausrichtung === 'w' ? 'b' : 'w');
      ui.emit('flip-board', { orientation: this.ausrichtung });
    });
    this.aKamera = h('button', { type: 'button', class: 'aktion', on: { click: () => {
      const folge = Object.keys(KAMERA);
      ui.setSetting('camera', folge[(folge.indexOf(ui.settings.camera) + 1) % folge.length]);
    } } }, this.kameraBild, this.kameraText);
    this.aKamera.classList.add('nur-3d');
    this.aAnsicht = h('button', { type: 'button', class: 'aktion nur-3d', on: { click: () => ui.setSetting('view', ui.settings.view === '3d' ? '2d' : '3d') } });
    this.aChat = aktion('chat', 'Chat', () => this.chatOffen(this.chat.hidden), 'aktion-chat');
    this.zaehler = h('span', { class: 'zaehler', hidden: true });
    this.aChat.append(this.zaehler);
    this.aRemis = aktion('remis', 'Remis', () => this.#remis(), 'aktion-breit nur-2d');
    this.aAufgeben = aktion('aufgeben', 'Aufgeben', () => this.#aufgeben(), 'aktion-breit');
    this.aMehr = aktion('mehr', 'Mehr', () => this.mehrOffen(this.mehr.hidden));
    this.aMehr.setAttribute('aria-expanded', 'false');
    this.aErgebnis = h('button', { type: 'button', class: 'knopf knopf-haupt knopf-ergebnis', hidden: true, on: { click: () => ui.ergebnisZeigen() } }, 'Ergebnis');
    this.aktionen = h('div', { class: 'aktionen', role: 'toolbar', 'aria-label': 'Aktionen' },
      this.aZurueck, this.aVoraus, this.aTipp, this.aRemis, this.aAufgeben, this.aDrehen, this.aKamera, this.aAnsicht, this.aChat, this.aMehr);

    const punkt = (bild, text, fn) => h('button', { type: 'button', class: 'mehr-zeile', on: { click: () => { this.mehrOffen(false); fn(); } } }, zeichen(bild), text);
    this.mRemis = punkt('remis', 'Remis', () => this.#remis());
    this.mAufgeben = punkt('aufgeben', 'Aufgeben', () => this.#aufgeben());
    this.mRemis.classList.add('mehr-remis');
    this.mAnsicht = h('button', { type: 'button', class: 'mehr-zeile', on: { click: () => { this.mehrOffen(false); ui.setSetting('view', ui.settings.view === '3d' ? '2d' : '3d'); } } });
    this.mAufgeben.classList.add('mehr-schmal');
    this.mehr = h('div', { class: 'mehr', id: neueId('mehr'), hidden: true }, this.mRemis, this.mAufgeben, this.mAnsicht,
      punkt('kopieren', 'PGN kopieren', () => ui.kopierePgn()),
      punkt('einstellungen', 'Einstellungen', () => ui.oeffneEinstellungen()),
      punkt('verlassen', 'Verlassen', () => this.#verlassen()));
    this.aMehr.setAttribute('aria-controls', this.mehr.id);

    this.#baueChat();

    this.links = h('div', { class: 'spalte-links' }, this.oben.el, this.balken, this.unten.el);
    const reiter = (bild, text, fn) => h('button', { type: 'button', class: 'reiter-knopf', role: 'tab', 'aria-selected': 'false', on: { click: fn } }, zeichen(bild), h('span', null, text));
    this.rZuege = reiter('zuege', 'Züge', () => { this.chatOffen(false); this.mehrOffen(false); });
    this.rChat = reiter('chat', 'Chat', () => this.chatOffen(true));
    this.zaehler2 = h('span', { class: 'zaehler', hidden: true });
    this.rChat.append(this.zaehler2);
    this.rPartie = reiter('partie', 'Partie', () => this.mehrOffen(true));
    this.reiter = h('div', { class: 'reiter', role: 'tablist', 'aria-label': 'Seitenbereich' }, this.rZuege, this.rChat, this.rPartie);
    this.zahnrad = h('button', { type: 'button', class: 'knopf-leise zahnrad', 'aria-label': 'Einstellungen', title: 'Einstellungen', on: { click: () => ui.oeffneEinstellungen() } }, zeichen('zahnrad'));
    this.rechts = h('div', { class: 'spalte-rechts' }, this.reiter, this.aErgebnis, this.zugfeld, this.chat, this.aktionen, this.mehr);
    this.boardSlot = h('div', { class: 'board-slot' });
    this.umwandlungsfeld = h('div', { class: 'umwandlungsfeld' });
    this.brettfeld = h('div', { class: 'brettfeld' }, this.boardSlot, this.umwandlungsfeld);
    this.el = h('div', { class: 'spiel' }, this.brettfeld, this.links, this.zahnrad, this.rechts);
    this.#zeigeReiter();
    this.setzeKamera(ui.settings.camera);
    this.setzeAnsicht(ui.settings.view);
  }

  /** Seitenbereich mit Reitern (2D quer); sonst sind Chat und Mehr aufklappbare Blätter. */
  get hatReiter() { return this.reiter.offsetParent !== null; }

  #zeigeReiter() {
    const chat = !this.chat.hidden; const mehr = !this.mehr.hidden;
    this.rechts.classList.toggle('mit-chat', chat);
    this.rechts.classList.toggle('mit-mehr', mehr);
    for (const [k, an] of [[this.rZuege, !chat && !mehr], [this.rChat, chat], [this.rPartie, mehr]]) k.setAttribute('aria-selected', String(an));
    if (!chat && !mehr) this.zeigeAktiven();
  }

  get sichtPly() { return this.ply < 0 ? this.moves.length : this.ply; }

  #remis() {
    this.ui.emit('offer-draw');
  }

  async #aufgeben() {
    if (await this.ui.frage('Partie aufgeben?', 'Aufgeben', 'Weiterspielen')) this.ui.emit('resign');
  }

  async #verlassen() {
    if (this.vorbei || this.moves.length === 0 || this.spectator || await this.ui.frage('Partie verlassen?', 'Verlassen', 'Weiterspielen')) this.ui.emit('leave');
  }

  // ---- Chat
  #baueChat() {
    this.nachrichten = h('div', { class: 'chat-liste', role: 'log', 'aria-label': 'Nachrichten', tabindex: '0' });
    this.chatFeld = h('input', { type: 'text', class: 'eingabe', maxlength: CHAT_MAX, 'aria-label': 'Nachricht', placeholder: 'Nachricht', autocomplete: 'off', enterkeyhint: 'send' });
    this.chat = h('section', { class: 'blatt chat', 'aria-label': 'Chat', hidden: true },
      h('header', { class: 'blatt-kopf' }, h('h2', null, 'Chat'),
        h('button', { type: 'button', class: 'knopf-leise', 'aria-label': 'Chat schließen', on: { click: () => this.chatOffen(false) } }, zeichen('schliessen'))),
      this.nachrichten,
      h('form', { class: 'chat-eingabe', on: { submit: (e) => {
        e.preventDefault();
        const text = saubererText(this.chatFeld.value, CHAT_MAX);
        if (!text) return;
        this.chatFeld.value = '';
        this.ui.emit('chat', { text });
      } } }, this.chatFeld, h('button', { type: 'submit', class: 'knopf knopf-haupt knopf-senden', 'aria-label': 'Senden' }, zeichen('senden'))));
  }

  chatOffen(offen) {
    if (offen === !this.chat.hidden) return;
    if (offen) this.mehrOffen(false);
    this.chat.hidden = !offen;
    this.#zeigeReiter();
    this.aChat.setAttribute('aria-expanded', String(offen));
    if (offen) {
      this.#ungelesen(0);
      this.nachrichten.scrollTop = this.nachrichten.scrollHeight;
      if (matchMedia('(pointer: fine)').matches) this.chatFeld.focus({ preventScroll: true });
    } else {
      if (this.chat.contains(document.activeElement)) document.activeElement.blur();
      if (this.ui.tastaturModus) this.aChat.focus({ preventScroll: true });
    }
  }

  #ungelesen(n) {
    this.ungelesen = n;
    for (const z of [this.zaehler, this.zaehler2]) { z.hidden = n === 0; setText(z, n > 9 ? '9+' : n); }
    this.aChat.setAttribute('aria-label', n ? `Chat, ${n} ungelesen` : 'Chat');
  }

  addChat({ from, text, own } = {}) {
    const inhalt = saubererText(text, CHAT_MAX);
    if (!inhalt) return;
    const amEnde = this.nachrichten.scrollHeight - this.nachrichten.scrollTop - this.nachrichten.clientHeight < 40;
    this.nachrichten.append(h('div', { class: own ? 'nachricht eigen' : 'nachricht' },
      own ? null : h('span', { class: 'nachricht-von' }, saubererText(from, 24) || 'Gegner'), h('span', { class: 'nachricht-text', dir: 'auto' }, inhalt)));
    while (this.nachrichten.childNodes.length > CHAT_ZEILEN) this.nachrichten.firstChild.remove();
    if (amEnde || own) this.nachrichten.scrollTop = this.nachrichten.scrollHeight;
    if (this.chat.hidden && !own) this.#ungelesen(this.ungelesen + 1);
  }

  mehrOffen(offen) {
    if (offen === !this.mehr.hidden) return;
    if (offen) this.chatOffen(false);
    this.mehr.hidden = !offen;
    this.#zeigeReiter();
    this.aMehr.setAttribute('aria-expanded', String(offen));
    if (offen && this.ui.tastaturModus) this.mehr.querySelector('button:not([hidden])')?.focus();
  }

  // ---- Partie
  start({ mode, white, black, myColor = null, orientation, spectator = false } = {}) {
    this.mode = mode;
    this.spieler = { w: white || {}, b: black || {} };
    this.myColor = myColor;
    this.spectator = Boolean(spectator);
    this.vorbei = false;
    this.stand = {};
    this.#kuerze(0);
    this.moves = [];
    this.ply = -1;
    this.sichtMarke = undefined;
    this.nachrichten.replaceChildren();
    this.#ungelesen(0);
    this.chatOffen(false);
    this.mehrOffen(false);
    this.aErgebnis.hidden = true;
    this.el.dataset.modus = mode || 'lokal';
    const online = mode === 'online';
    this.aChat.hidden = this.rChat.hidden = !online;
    this.ausrichtung = null;
    this.setzeAusrichtung(orientation || myColor || 'w');
    this.#rechte();
    this.#knoepfe();
    this.balken.hidden = true;
  }

  /** Nach Partieende verschwinden die Aktionen, die nur in laufender Partie Sinn haben. */
  ende(vorbei) {
    this.vorbei = vorbei;
    this.#rechte();
    this.#uhren();
  }

  #rechte() {
    const spielt = !this.spectator && !this.vorbei;
    for (const el of [this.aRemis, this.aAufgeben, this.mRemis, this.mAufgeben]) el.hidden = !spielt;
    this.aZurueck.hidden = !spielt;
    this.aVoraus.hidden = !spielt || (this.mode !== 'online' && this.mode !== 'bot');
    this.aTipp.hidden = !spielt || (this.mode === 'online' && !this.stand.canHint);
  }

  setzeAusrichtung(farbe) {
    if (farbe !== 'w' && farbe !== 'b') return;
    if (farbe === this.ausrichtung) return;
    this.ausrichtung = farbe;
    const gegen = farbe === 'w' ? 'b' : 'w';
    this.unten.spieler(farbe, this.spieler[farbe]);
    this.oben.spieler(gegen, this.spieler[gegen]);
    this.balken.dataset.unten = farbe;
    this.#uhren();
    this.#beute();
    this.praesenz();
  }

  schildVon(farbe) { return this.unten.el.dataset.farbe === farbe ? this.unten : this.oben; }

  setzeKamera(modus) {
    this.kameraBild.replaceChildren(zeichen(modus));
    setText(this.kameraText, KAMERA_KURZ[modus]);
    this.aKamera.setAttribute('aria-label', `Kamera: ${KAMERA[modus]}`);
    this.aKamera.title = `Kamera: ${KAMERA[modus]}`;
  }

  setzeVorauszug(an) { this.aVoraus.setAttribute('aria-pressed', String(Boolean(an))); }

  setzeAnsicht(ansicht) {
    const ziel = ansicht === '3d' ? '2D' : '3D';
    this.aAnsicht.replaceChildren(h('span', { class: 'aktion-bild' }, zeichen(ansicht === '3d' ? 'oben' : 'raum')), h('span', { class: 'aktion-text' }, ziel));
    this.aAnsicht.setAttribute('aria-label', `${ziel}-Ansicht`);
    this.aAnsicht.title = `${ziel}-Ansicht`;
    this.mAnsicht.replaceChildren(zeichen(ansicht === '3d' ? 'oben' : 'raum'), `${ziel}-Ansicht`);
  }

  /** Verbindungspunkt und Anwesenheit stehen am Schild des Gegners. */
  praesenz(verbindung = this.verbindung, da = this.gegnerDa ?? true) {
    this.verbindung = verbindung;
    this.gegnerDa = da;
    if (!this.spieler) return;
    const gegner = this.mode === 'online' && this.myColor ? this.schildVon(this.myColor === 'w' ? 'b' : 'w') : null;
    for (const sch of [this.oben, this.unten]) {
      const seiner = sch === gegner;
      const weg = seiner && !da;
      sch.punkt.hidden = !seiner || !verbindung || verbindung === 'aus';
      sch.punkt.dataset.stand = weg ? 'weg' : verbindung || '';
      sch.weg.hidden = !weg;
      sch.el.classList.toggle('schild-abwesend', weg);
    }
  }

  update(neu = {}) {
    const st = this.stand;
    if (neu.orientation) this.setzeAusrichtung(neu.orientation);
    if ('whiteMs' in neu) st.whiteMs = neu.whiteMs;
    if ('blackMs' in neu) st.blackMs = neu.blackMs;
    if ('activeColor' in neu) st.activeColor = neu.activeColor;
    if ('turn' in neu) st.turn = neu.turn;
    this.#uhren();
    if (neu.captured) st.captured = neu.captured;
    if ('materialDiff' in neu) st.materialDiff = neu.materialDiff;
    if (neu.captured || 'materialDiff' in neu) this.#beute();
    let zuege = false;
    if (Array.isArray(neu.moves)) zuege = this.#zuege(neu.moves);
    if ('viewPly' in neu) this.ply = Number.isInteger(neu.viewPly) ? Math.max(0, Math.min(neu.viewPly, this.moves.length)) : -1;
    if (zuege || this.sichtMarke !== this.sichtPly) this.#markiere();
    if ('evalCp' in neu || 'mate' in neu) { st.evalCp = neu.evalCp; st.mate = neu.mate; this.bewertung(); }
    if ('canUndo' in neu || 'canHint' in neu) {
      const u = neu.canUndo ?? st.canUndo; const t = neu.canHint ?? st.canHint;
      if (u !== st.canUndo || t !== st.canHint) { st.canUndo = u; st.canHint = t; this.#rechte(); this.#knoepfe(); }
    }
  }

  #knoepfe() {
    this.aZurueck.disabled = !this.stand.canUndo;
    this.aTipp.disabled = !this.stand.canHint;
  }

  #uhren() {
    const st = this.stand;
    const zeiten = { w: st.whiteMs, b: st.blackMs };
    for (const sch of [this.oben, this.unten]) {
      const f = sch.el.dataset.farbe;
      sch.uhr.setze(zeiten[f], st.activeColor === f);
      // Ohne laufende Uhr zeigt das Schild trotzdem, wer am Zug ist.
      const dran = (st.activeColor ?? st.turn) === f && !this.vorbei;
      if (sch.dran !== dran) { sch.dran = dran; sch.el.classList.toggle('schild-dran', dran); }
    }
  }

  #beute() {
    const { captured, materialDiff } = this.stand;
    const diff = Number(materialDiff) || 0;
    // captured.w = geschlagene weiße Figuren; sie liegen beim Gegner, also auf Schwarz' Schild.
    for (const sch of [this.oben, this.unten]) {
      const f = sch.el.dataset.farbe;
      const andere = f === 'w' ? 'b' : 'w';
      sch.setzeBeute(captured?.[andere], andere, f === 'w' ? diff : -diff);
    }
  }

  #kuerze(n) {
    while (this.zugKnoten.length > n) {
      const k = this.zugKnoten.pop();
      const zeile = k.parentElement;
      k.remove();
      if (!zeile.querySelector('button')) zeile.remove();
    }
  }

  #zuege(moves) {
    let gleich = 0;
    const kurz = Math.min(moves.length, this.moves.length);
    // Vom Ende her genügt bei unverändertem Verlauf ein einziger Vergleich.
    if (kurz && kurz === this.moves.length && this.#selberZug(moves[kurz - 1], this.moves[kurz - 1]) && this.#selberZug(moves[0], this.moves[0])) gleich = kurz;
    else while (gleich < kurz && this.#selberZug(moves[gleich], this.moves[gleich])) gleich++;
    if (gleich === moves.length && gleich === this.moves.length) return false;
    this.#kuerze(gleich);
    const versatz = moves[0]?.color === 'b' ? 1 : 0;
    for (let i = gleich; i < moves.length; i++) {
      const halb = i + versatz;
      const k = h('button', { type: 'button', class: 'zug', 'data-ply': i + 1 }, sanDeutsch(saubererText(moves[i].san, 12)));
      if (halb % 2 === 0 || i === 0) {
        this.liste.append(h('div', { class: 'zug-paar' }, h('span', { class: 'zug-nummer' }, `${Math.floor(halb / 2) + 1}`), halb % 2 ? h('span', { class: 'zug-luecke' }, '…') : null, k));
      } else this.liste.lastChild.append(k);
      this.zugKnoten.push(k);
    }
    this.moves = moves.map(({ san, from, to, color }) => ({ san, from, to, color }));
    return true;
  }

  #selberZug(a, b) { return a.san === b.san && a.from === b.from && a.to === b.to; }

  #markiere() {
    const p = this.sichtPly;
    this.sichtMarke = p;
    this.aktiverZug?.classList.remove('zug-aktiv');
    this.aktiverZug?.removeAttribute('aria-current');
    this.aktiverZug = this.zugKnoten[p - 1] || null;
    const n = this.moves.length;
    this.bAnfang.disabled = this.bVor.disabled = p === 0;
    this.bEnde.disabled = this.bNach.disabled = p === n;
    this.zugfeld.classList.toggle('zugfeld-leer', n === 0);
    this.zugfeld.classList.toggle('zugfeld-vergangen', p < n);
    this.aktiverZug?.classList.add('zug-aktiv');
    this.aktiverZug?.setAttribute('aria-current', 'step');
    this.zeigeAktiven();
  }

  /** Aktiven Zug in der Liste sichtbar halten, ohne die Seite zu verschieben. */
  zeigeAktiven() {
    if (!this.aktiverZug) { this.liste.scrollTop = 0; this.liste.scrollLeft = 0; return; }
    const k = this.aktiverZug.getBoundingClientRect();
    const l = this.liste.getBoundingClientRect();
    if (k.top < l.top || k.bottom > l.bottom) this.liste.scrollTop += k.top - l.top - (l.height - k.height) / 2;
    if (k.left < l.left || k.right > l.right) this.liste.scrollLeft += k.left - l.left - (l.width - k.width) / 2;
  }

  bewertung() {
    const { evalCp, mate } = this.stand;
    const hatMatt = Number.isFinite(mate) && mate !== null && mate !== 0;
    const hatCp = Number.isFinite(evalCp) && evalCp !== null;
    const zeigen = this.ui.settings.evalBar && (hatMatt || hatCp);
    if (this.balken.hidden === zeigen) this.balken.hidden = !zeigen;
    if (!zeigen) return;
    const anteil = hatMatt ? (mate > 0 ? 100 : 0) : 100 / (1 + Math.exp(-0.0037 * evalCp));
    const gerundet = Math.round(Math.max(3, Math.min(97, anteil)));
    if (gerundet !== this.balkenWert) { this.balkenWert = gerundet; this.balkenWeiss.style.setProperty('--anteil', gerundet / 100); }
    const bauern = hatCp ? Math.abs(evalCp / 100).toFixed(1).replace('.', ',') : '';
    setText(this.balkenZahl, hatMatt ? `M${Math.abs(mate)}` : `${bauern === '0,0' ? '' : evalCp > 0 ? '+' : '−'}${bauern}`);
  }
}
