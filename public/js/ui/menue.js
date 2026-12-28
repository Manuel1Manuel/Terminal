import { h, auswahl, saubererText, setText, kopiere, neueId } from './dom.js';
import { figur, zeichen } from './symbole.js';
import { namensfeld } from './einstellungen.js';

const ZEITEN = [[1, 0], [3, 2], [5, 0], [10, 0], [15, 10], [30, 0]];
const zeitSchluessel = (t) => (t ? `${t.baseMs / 60000}+${t.incMs / 1000}` : 'ohne');
const zeitAus = (k) => {
  if (k === 'ohne') return null;
  const [m, i] = k.split('+').map(Number);
  return { baseMs: m * 60000, incMs: i * 1000 };
};
/** Bedenkzeit lesbar; nimmt {baseMs,incMs}, null oder fertigen Text. */
export const zeitText = (t) => {
  if (typeof t === 'string') return saubererText(t, 24);
  if (!t || !Number.isFinite(t.baseMs)) return 'Ohne Uhr';
  const min = t.baseMs / 60000;
  return `${Number.isInteger(min) ? min : min.toFixed(1).replace('.', ',')} min${t.incMs ? ` + ${t.incMs / 1000} s` : ''}`;
};

const MERKER = 'schach.auswahl';
const ladeWahl = () => {
  const w = { botId: null, farbe: 'w', zeitBot: 'ohne', zeitOnline: '10+0', zeitLokal: 'ohne', farbeOnline: 'zufall' };
  try {
    const roh = JSON.parse(localStorage.getItem(MERKER) || '{}');
    const online = ZEITEN.map(([m, i]) => `${m}+${i}`);
    if (typeof roh.botId === 'string') w.botId = roh.botId;
    for (const k of ['farbe', 'farbeOnline']) if (['w', 'b', 'zufall'].includes(roh[k])) w[k] = roh[k];
    for (const k of ['zeitBot', 'zeitLokal']) if (roh[k] === 'ohne' || online.includes(roh[k])) w[k] = roh[k];
    if (online.includes(roh.zeitOnline)) w.zeitOnline = roh.zeitOnline;
  } catch { /* Vorgaben gelten */ }
  return w;
};

/** Aus Eingabe oder eingefügtem Einladungslink den Raumcode lesen. */
export function codeAus(text) {
  const t = String(text ?? '').trim();
  const m = /[?&]raum=([^&#\s]+)/i.exec(t);
  return (m ? m[1] : t).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

export class Menue {
  constructor(ui, bots) {
    this.ui = ui;
    this.bots = bots;
    this.wahl = ladeWahl();
    if (!bots.some((b) => b.id === this.wahl.botId)) this.wahl.botId = (bots[Math.min(2, bots.length - 1)] || {}).id ?? null;
    this.sicht = 'haupt';
    this.suchUhr = null;
    this.namen = [];
    this.sichten = {
      haupt: this.#haupt(),
      bot: this.#bot(),
      online: this.#online(),
      lokal: this.#lokal(),
      lobby: this.#lobby(),
      suche: this.#suche(),
    };
    this.el = h('main', { class: 'menue', hidden: true }, Object.values(this.sichten));
    this.zeige('haupt');
  }

  #merke(key, value) {
    this.wahl[key] = value;
    try { localStorage.setItem(MERKER, JSON.stringify(this.wahl)); } catch { /* nur für diese Sitzung */ }
  }

  zeige(sicht) {
    if (!this.sichten[sicht]) sicht = 'haupt';
    this.sicht = sicht;
    for (const [k, el] of Object.entries(this.sichten)) el.hidden = k !== sicht;
    if (sicht !== 'suche') this.#stoppeSuchUhr();
    if (this.el) {
      this.el.scrollTop = 0;
      this.el.dataset.sicht = sicht;
      if (this.ui.tastaturModus) this.sichten[sicht].querySelector('button, input')?.focus({ preventScroll: true });
    }
  }

  setzeKonto(konto) {
    setText(this.kontoText, konto ? konto.name : 'Anmelden');
    this.kontoZeile.setAttribute('aria-label', konto ? `Konto ${konto.name}` : 'Anmelden');
    for (const n of this.namen) n.el.hidden = Boolean(konto);
  }

  setzeName(name) { for (const n of this.namen) n.setzen(name); }

  #kopf(titel, zurueck = () => this.zeige('haupt'), vorlesen = 'Zurück') {
    return h('header', { class: 'menue-kopf' },
      h('button', { type: 'button', class: 'knopf-leise', 'aria-label': vorlesen, on: { click: zurueck } }, zeichen('vorher')),
      h('h2', null, titel));
  }

  #haupt() {
    const zeile = (text, ziel) => h('button', { type: 'button', class: 'menue-zeile', on: { click: ziel } }, text);
    this.kontoText = h('span', { class: 'menue-konto' }, 'Anmelden');
    this.kontoZeile = zeile(this.kontoText, () => this.ui.emit('konto'));
    return h('div', { class: 'sicht sicht-haupt' },
      h('h1', null, 'Schach am Kamin'),
      h('nav', { class: 'menue-liste', 'aria-label': 'Hauptmenü' },
        zeile('Gegen Bot', () => this.zeige('bot')),
        zeile('Online', () => this.zeige('online')),
        zeile('Zu zweit', () => this.zeige('lokal')),
        this.kontoZeile,
        zeile('Einstellungen', () => this.ui.oeffneEinstellungen())));
  }

  #zeitWahl(key, mitOhne) {
    const optionen = ZEITEN.map(([m, i]) => ({ wert: `${m}+${i}`, text: i ? `${m}+${i}` : `${m}`, vorlesen: i ? `${m} Minuten plus ${i} Sekunden` : `${m} Minuten` }));
    if (mitOhne) optionen.unshift({ wert: 'ohne', text: 'Ohne' });
    return auswahl({ titel: 'Bedenkzeit in Minuten', klasse: mitOhne ? 'raster-sieben' : 'raster-sechs', optionen, wert: this.wahl[key], onChange: (v) => this.#merke(key, v) }).el;
  }

  #farbWahl(key) {
    const inhalt = (f, t) => h('span', { class: 'farbe-inhalt' }, f, t);
    const beide = h('span', { class: 'farbe-beide' }, figur('k', 'w'), figur('k', 'b'));
    return auswahl({ titel: 'Farbe', klasse: 'raster-drei', wert: this.wahl[key], onChange: (v) => this.#merke(key, v), optionen: [
      { wert: 'w', inhalt: inhalt(figur('k', 'w'), 'Weiß') },
      { wert: 'zufall', inhalt: inhalt(beide, 'Zufall') },
      { wert: 'b', inhalt: inhalt(figur('k', 'b'), 'Schwarz') }] }).el;
  }

  // Die Gegner stehen als Figurenreihe auf einem Regal: je stärker, desto höher.
  #bot() {
    const n = this.bots.length;
    const name = h('div', { class: 'bot-name' });
    const elo = h('div', { class: 'bot-elo' });
    const text = h('p', { class: 'bot-text' });
    const zeigeBot = (b) => {
      setText(name, b ? saubererText(b.name, 32) : '');
      setText(elo, b ? `Elo ca. ${b.elo}` : '');
      setText(text, b ? saubererText(b.beschreibung, 200) : '');
    };
    const gruppe = neueId('bot');
    const reihe = h('div', { class: 'regal', role: 'radiogroup', 'aria-label': 'Gegner' });
    reihe.style.setProperty('--anzahl', Math.max(1, n));
    const folge = ['p', 'n', 'b', 'r', 'q', 'k'];
    this.bots.forEach((b, i) => {
      const anteil = n > 1 ? i / (n - 1) : 1;
      const typ = folge[Math.min(folge.length - 1, Math.floor(anteil * folge.length))];
      const input = h('input', { type: 'radio', name: gruppe, value: b.id, 'aria-label': `${b.name}, Elo ca. ${b.elo}` });
      input.checked = b.id === this.wahl.botId;
      input.addEventListener('change', () => { if (input.checked) { this.#merke('botId', b.id); zeigeBot(b); } });
      const f = figur(typ, 'w');
      f.style.height = `${Math.round(30 + anteil * 30)}px`;
      reihe.append(h('label', { class: 'regal-platz' }, input, h('span', { class: 'regal-flaeche' }, f), h('span', { class: 'regal-elo', 'aria-hidden': 'true' }, String(b.elo))));
    });
    zeigeBot(this.bots.find((b) => b.id === this.wahl.botId));
    return h('div', { class: 'sicht' }, this.#kopf('Gegen Bot'),
      reihe,
      h('div', { class: 'bot-info', 'aria-live': 'polite' }, h('div', { class: 'bot-titel' }, name, elo), text),
      this.#farbWahl('farbe'), this.#zeitWahl('zeitBot', true),
      h('button', { type: 'button', class: 'knopf knopf-haupt', disabled: n === 0, on: { click: () => this.ui.emit('start-bot', { botId: this.wahl.botId, color: this.wahl.farbe, time: zeitAus(this.wahl.zeitBot) }) } }, 'Partie beginnen'));
  }

  #lokal() {
    return h('div', { class: 'sicht' }, this.#kopf('Zu zweit'), this.#zeitWahl('zeitLokal', true),
      h('button', { type: 'button', class: 'knopf knopf-haupt', on: { click: () => this.ui.emit('start-local', { time: zeitAus(this.wahl.zeitLokal) }) } }, 'Partie beginnen'));
  }

  #online() {
    const nameFeld = namensfeld(this.ui);
    this.namen.push(nameFeld);
    const wer = () => {
      if (this.ui.konto) return this.ui.konto.name;
      nameFeld.uebernehmen();
      return this.ui.settings.playerName || 'Gast';
    };
    this.codeFeld = h('input', { type: 'text', class: 'eingabe eingabe-code', maxlength: 200, 'aria-label': 'Code', placeholder: 'Code', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' });
    const beitreten = h('button', { type: 'submit', class: 'knopf', disabled: true }, 'Beitreten');
    this.pruefeCode = () => {
      const c = codeAus(this.codeFeld.value);
      if (this.codeFeld.value !== c) this.codeFeld.value = c;
      beitreten.disabled = c.length < 4;
    };
    this.codeFeld.addEventListener('input', this.pruefeCode);
    this.meldung = h('p', { class: 'meldung', role: 'alert', hidden: true });
    return h('div', { class: 'sicht' }, this.#kopf('Online'), this.meldung,
      nameFeld.el, this.#zeitWahl('zeitOnline', false),
      h('button', { type: 'button', class: 'knopf knopf-haupt', on: { click: () => this.ui.emit('quick-match', { time: zeitAus(this.wahl.zeitOnline), name: wer() }) } }, 'Schnellpartie'),
      h('div', { class: 'abschnitt' }, this.#farbWahl('farbeOnline'),
        h('button', { type: 'button', class: 'knopf', on: { click: () => this.ui.emit('create-room', { color: this.wahl.farbeOnline, time: zeitAus(this.wahl.zeitOnline), name: wer() }) } }, 'Freund einladen')),
      h('form', { class: 'abschnitt code-zeile', on: { submit: (e) => {
        e.preventDefault();
        const code = codeAus(this.codeFeld.value);
        if (code.length < 4) return;
        this.codeFeld.blur();
        this.ui.emit('join-room', { code, name: wer() });
      } } }, this.codeFeld, beitreten));
  }

  zeigeMeldung(text) {
    this.meldung.hidden = !text;
    setText(this.meldung, saubererText(text, 160));
  }

  #abbrechen(von) {
    this.ui.emit('cancel-search', { from: von });
    if (!this.ui.imSpiel) this.ui.showMenu({ view: 'online' });
  }

  #lobby() {
    this.lobbyCode = h('div', { class: 'lobby-code' });
    this.lobbyInfo = h('p', { class: 'lobby-info' });
    this.lobbyUrl = '';
    const knopfText = h('span', null, 'Link kopieren');
    const kopierKnopf = h('button', { type: 'button', class: 'knopf knopf-haupt', on: { click: async () => {
      const ok = await kopiere(this.lobbyUrl);
      this.ui.toast(ok ? 'Link kopiert' : 'Kopieren nicht möglich', ok ? 'info' : 'fehler');
    } } }, zeichen('kopieren'), knopfText);
    const teilen = typeof navigator.share === 'function'
      ? h('button', { type: 'button', class: 'knopf', on: { click: () => {
        navigator.share({ title: 'Schach am Kamin', text: 'Spielst du eine Partie Schach mit mir?', url: this.lobbyUrl }).catch(() => { /* abgebrochen */ });
      } } }, zeichen('teilen'), 'Teilen') : null;
    return h('div', { class: 'sicht sicht-lobby' }, this.#kopf('Freund einladen', () => this.#abbrechen('lobby'), 'Einladung abbrechen'),
      this.lobbyCode, this.lobbyInfo, h('div', { class: 'knopf-paar' }, kopierKnopf, teilen),
      h('p', { class: 'warten', role: 'status' }, h('span', { class: 'warten-punkt', 'aria-hidden': 'true' }), 'Warte auf deinen Gegner'),
      h('button', { type: 'button', class: 'knopf', on: { click: () => this.#abbrechen('lobby') } }, 'Abbrechen'));
  }

  zeigeLobby({ code, url, color, time } = {}) {
    const c = saubererText(code, 12);
    setText(this.lobbyCode, c);
    this.lobbyCode.setAttribute('aria-label', `Code ${Array.from(c).join(' ')}`);
    const farbe = color === 'w' ? 'Du spielst Weiß' : color === 'b' ? 'Du spielst Schwarz' : 'Farbe zufällig';
    setText(this.lobbyInfo, `${farbe}, ${zeitText(time)}`);
    this.lobbyUrl = String(url || `${location.origin}/?raum=${encodeURIComponent(c)}`);
    this.zeige('lobby');
  }

  #suche() {
    this.suchZeit = h('div', { class: 'such-zeit', role: 'timer' }, '0:00');
    this.suchInfo = h('p', { class: 'lobby-info' });
    return h('div', { class: 'sicht sicht-suche' }, this.#kopf('Schnellpartie', () => this.#abbrechen('suche'), 'Suche abbrechen'),
      this.suchZeit, h('p', { class: 'warten', role: 'status' }, h('span', { class: 'warten-punkt', 'aria-hidden': 'true' }), 'Gegner wird gesucht'), this.suchInfo,
      h('button', { type: 'button', class: 'knopf', on: { click: () => this.#abbrechen('suche') } }, 'Abbrechen'));
  }

  zeigeSuche({ waiting } = {}) {
    const zahl = Number(waiting);
    setText(this.suchInfo, typeof waiting === 'number' && zahl > 1 ? `${zahl} Spieler warten` : '');
    if (this.sicht !== 'suche' || !this.suchUhr) {
      this.zeige('suche');
      const start = Date.now();
      setText(this.suchZeit, '0:00');
      this.suchUhr = setInterval(() => {
        const sek = Math.floor((Date.now() - start) / 1000);
        setText(this.suchZeit, `${Math.floor(sek / 60)}:${String(sek % 60).padStart(2, '0')}`);
      }, 500);
    }
  }

  #stoppeSuchUhr() { clearInterval(this.suchUhr); this.suchUhr = null; }

  verstecke() { this.el.hidden = true; this.#stoppeSuchUhr(); }
}
