import { h, setText, saubererText, neueId } from './dom.js';
import { zeichen, FIGUR_NAME } from './symbole.js';
import { figurBild } from './figuren2d.js';

/** Umwandlung: vier Figuren, in 2D als Spalte direkt am Umwandlungsfeld, sonst als Leiste am unteren Rand. */
export class Umwandlung {
  constructor(ui) {
    this.ui = ui;
    this.leiste = h('div', { class: 'umwandlung-reihe' });
    this.el = h('section', { class: 'leiste umwandlung', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Umwandlung', tabindex: '-1', hidden: true },
      this.leiste, h('button', { type: 'button', class: 'knopf-leise', 'aria-label': 'Abbrechen', on: { click: () => this.fertig(null) } }, zeichen('schliessen')));
    // Auf Touch folgt dem Antippen des Umwandlungsfelds noch ein 'click', der sonst sofort die Figur unter dem Finger wählt.
    // Klicks zählen erst, wenn die Berührung nach dem Öffnen begonnen hat (detail 0 = Tastatur).
    this.neuGedrueckt = true;
    addEventListener('pointerdown', () => { this.neuGedrueckt = true; }, true);
    addEventListener('click', (e) => {
      if (this.antwort && !this.neuGedrueckt && e.detail !== 0) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  }

  frage(farbe) {
    this.fertig(null);
    this.neuGedrueckt = false;
    this.leiste.replaceChildren(...['q', 'n', 'r', 'b'].map((t) => {
      const bild = h('span', { class: 'umwandlung-bild' });
      bild.style.backgroundImage = figurBild(t, farbe);
      return h('button', { type: 'button', class: 'umwandlung-figur', 'aria-label': FIGUR_NAME[t], on: { click: () => this.fertig(t) } }, bild);
    }));
    this.ui.platziereUmwandlung(this.el);
    this.ui.oeffne(this.el);
    return new Promise((res) => { this.antwort = res; });
  }

  fertig(typ) {
    const a = this.antwort;
    this.antwort = null;
    if (!this.el.hidden) this.ui.schliesse(this.el);
    a?.(typ);
  }
}

/** Ja/Nein-Rückfrage. */
export class Rueckfrage {
  constructor(ui) {
    this.ui = ui;
    const id = neueId('frage');
    this.text = h('p', { class: 'frage-text', id });
    this.ja = h('button', { type: 'button', class: 'knopf knopf-ernst', on: { click: () => this.fertig(true) } });
    this.nein = h('button', { type: 'button', class: 'knopf', on: { click: () => this.fertig(false) } });
    this.el = h('section', { class: 'leiste frage', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': id, tabindex: '-1', hidden: true },
      this.text, h('div', { class: 'knopf-paar' }, this.nein, this.ja));
  }

  frage(text, ja, nein) {
    this.fertig(false);
    setText(this.text, text); setText(this.ja, ja); setText(this.nein, nein);
    this.ui.oeffne(this.el);
    return new Promise((res) => { this.antwort = res; });
  }

  fertig(wert) {
    const a = this.antwort;
    this.antwort = null;
    if (!this.el.hidden) this.ui.schliesse(this.el);
    a?.(wert);
  }
}

const ANGEBOT = {
  remis: ['bietet Remis an', 'Remis angeboten'],
  revanche: ['möchte eine Revanche', 'Revanche angefragt'],
  zuruecknehmen: ['möchte den Zug zurücknehmen', 'Zurücknehmen angefragt'],
};

export class Angebot {
  constructor(ui) {
    this.ui = ui;
    this.text = h('p', { class: 'angebot-text' });
    this.knoepfe = h('div', { class: 'knopf-paar' },
      h('button', { type: 'button', class: 'knopf', on: { click: () => this.#antwort(false) } }, 'Ablehnen'),
      h('button', { type: 'button', class: 'knopf knopf-haupt', on: { click: () => this.#antwort(true) } }, 'Annehmen'));
    this.el = h('section', { class: 'angebot', role: 'alert', hidden: true }, this.text, this.knoepfe);
  }

  #antwort(accept) {
    const kind = this.kind;
    this.verstecke();
    this.ui.emit('offer-reply', { kind, accept });
  }

  /** from: Name oder Farbe. Entspricht from der eigenen Farbe, erscheint nur der Hinweis auf das offene Angebot. */
  zeige({ kind, from } = {}, spiel) {
    if (!ANGEBOT[kind]) return;
    this.kind = kind;
    const eigen = (from === 'w' || from === 'b') && from === spiel.myColor;
    const name = from === 'w' || from === 'b' ? saubererText(spiel.spieler?.[from]?.name, 24) || (from === 'w' ? 'Weiß' : 'Schwarz') : saubererText(from, 24) || 'Dein Gegner';
    setText(this.text, eigen ? ANGEBOT[kind][1] : `${name} ${ANGEBOT[kind][0]}`);
    this.knoepfe.hidden = eigen;
    this.el.hidden = false;
  }

  verstecke() { this.el.hidden = true; this.kind = null; }
}

const TITEL = { sieg: 'Gewonnen', niederlage: 'Verloren', remis: 'Remis' };

export class Ergebnis {
  constructor(ui) {
    this.ui = ui;
    const id = neueId('ergebnis');
    this.titel = h('h2', { id, class: 'ergebnis-titel' });
    this.stand = h('div', { class: 'ergebnis-stand' });
    this.grund = h('p', { class: 'ergebnis-grund' });
    this.platz = h('div', { class: 'ergebnis-angebot' });
    this.revanche = h('button', { type: 'button', class: 'knopf knopf-haupt ergebnis-revanche', on: { click: () => ui.emit('rematch') } }, 'Revanche');
    this.el = h('section', { class: 'blatt ergebnis', role: 'dialog', 'aria-labelledby': id, tabindex: '-1', hidden: true },
      h('header', { class: 'blatt-kopf' }, this.titel,
        h('button', { type: 'button', class: 'knopf-leise', 'aria-label': 'Schließen', on: { click: () => ui.ergebnisVerbergen() } }, zeichen('schliessen'))),
      h('div', { class: 'blatt-inhalt' },
        h('div', { class: 'ergebnis-zeile' }, this.stand, this.grund), this.platz, this.revanche,
        h('div', { class: 'knopf-paar' },
          h('button', { type: 'button', class: 'knopf', on: { click: () => { ui.ergebnisVerbergen(); ui.emit('analyse'); } } }, zeichen('analyse'), 'Analyse'),
          h('button', { type: 'button', class: 'knopf', 'aria-label': 'PGN kopieren', on: { click: () => ui.kopierePgn() } }, zeichen('kopieren'), 'PGN')),
        h('button', { type: 'button', class: 'knopf ergebnis-menue', on: { click: () => ui.emit('leave') } }, 'Zum Menü')));
  }

  fuelle({ result, reason, myResult } = {}, spectator) {
    const allgemein = result === '1-0' ? 'Weiß gewinnt' : result === '0-1' ? 'Schwarz gewinnt' : 'Remis';
    setText(this.titel, TITEL[myResult] || allgemein);
    setText(this.stand, result === '1/2-1/2' ? '½ : ½' : result === '1-0' ? '1 : 0' : result === '0-1' ? '0 : 1' : '');
    setText(this.grund, saubererText(reason, 80));
    this.revanche.hidden = spectator;
  }
}
