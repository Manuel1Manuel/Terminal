import { h, auswahl, saubererText, neueId } from './dom.js';
import { zeichen } from './symbole.js';

const SCHLUESSEL = 'schach.einstellungen';
export const NAME_MAX = 20;

const jahreszeitJetzt = () => {
  const m = new Date().getMonth(); // 0 = Januar
  return m < 2 || m === 11 ? 4 : m < 5 ? 1 : m < 8 ? 2 : 3;
};

const PRUEFER = {
  view: (v) => ['2d', '3d'].includes(v),
  quality: (v) => ['auto', 'low', 'medium', 'high'].includes(v),
  sound: (v) => typeof v === 'boolean',
  season: (v) => [1, 2, 3, 4].includes(v),
  camera: (v) => ['sitz', 'oben', 'frei'].includes(v),
  evalBar: (v) => typeof v === 'boolean',
  premove: (v) => typeof v === 'boolean',
  playerName: (v) => typeof v === 'string',
};

export function ladeEinstellungen() {
  const werte = { view: '2d', quality: 'auto', sound: true, season: jahreszeitJetzt(), camera: 'sitz', evalBar: false, premove: true, playerName: '' };
  try {
    const roh = JSON.parse(localStorage.getItem(SCHLUESSEL) || '{}');
    for (const k of Object.keys(werte)) if (roh && PRUEFER[k](roh[k])) werte[k] = roh[k];
    werte.playerName = saubererText(werte.playerName, NAME_MAX);
  } catch { /* privater Modus oder defekte Daten: Vorgaben gelten */ }
  return werte;
}

export function speichereEinstellungen(werte) {
  try { localStorage.setItem(SCHLUESSEL, JSON.stringify(werte)); } catch { /* ohne Speicher gilt die Wahl nur für diese Sitzung */ }
}

export const istGueltig = (key, value) => Boolean(PRUEFER[key]?.(value));

export class EinstellungenBlatt {
  constructor(ui) {
    const w = ui.settings;
    const setze = (key) => (value) => ui.setSetting(key, value);
    this.felder = {
      view: auswahl({ titel: 'Ansicht', wert: w.view, onChange: setze('view'), optionen: [
        { wert: '2d', text: '2D' }, { wert: '3d', text: '3D' }] }),
      camera: auswahl({ titel: 'Kamera', wert: w.camera, onChange: setze('camera'), optionen: [
        { wert: 'sitz', text: 'Am Tisch' }, { wert: 'oben', text: 'Von oben' }, { wert: 'frei', text: 'Frei' }] }),
      season: auswahl({ titel: 'Jahreszeit', wert: w.season, onChange: setze('season'), optionen: [
        { wert: 1, text: 'Frühling' }, { wert: 2, text: 'Sommer' }, { wert: 3, text: 'Herbst' }, { wert: 4, text: 'Winter' }] }),
      quality: auswahl({ titel: 'Grafik', wert: w.quality, onChange: setze('quality'), optionen: [
        { wert: 'auto', text: 'Auto' }, { wert: 'low', text: 'Niedrig' }, { wert: 'medium', text: 'Mittel' }, { wert: 'high', text: 'Hoch' }] }),
    };
    const schalter = (key, text) => {
      const input = h('input', { type: 'checkbox', role: 'switch' });
      input.checked = w[key];
      input.addEventListener('change', () => ui.setSetting(key, input.checked));
      this.felder[key] = { el: h('label', { class: 'schalter' }, h('span', null, text), input, h('span', { class: 'schalter-bahn', 'aria-hidden': 'true' })), setzen: (v) => { input.checked = v; } };
      return this.felder[key].el;
    };
    this.name = namensfeld(ui);
    this.felder.playerName = this.name;
    const titel = neueId('titel');
    this.el = h('section', { class: 'blatt blatt-einstellungen', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titel, tabindex: '-1', hidden: true },
      h('header', { class: 'blatt-kopf' }, h('h2', { id: titel }, 'Einstellungen'),
        h('button', { type: 'button', class: 'knopf-leise', 'aria-label': 'Schließen', on: { click: () => ui.schliesseBlatt(this.el) } }, zeichen('schliessen'))),
      h('div', { class: 'blatt-inhalt' },
        this.name.el, this.felder.view.el,
        h('div', { class: 'nur-3d gruppe' }, this.felder.camera.el, this.felder.season.el, this.felder.quality.el),
        schalter('sound', 'Ton'), schalter('premove', 'Vorauszug'), schalter('evalBar', 'Bewertungsbalken')));
  }

  setzen(key, value) { this.felder[key]?.setzen(value); }
}

/** Namensfeld, das an settings.playerName hängt. */
export function namensfeld(ui) {
  const input = h('input', { type: 'text', class: 'eingabe', maxlength: NAME_MAX, autocomplete: 'nickname', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done', placeholder: 'Gast' });
  input.value = ui.settings.playerName;
  const uebernehmen = () => ui.setSetting('playerName', saubererText(input.value, NAME_MAX));
  input.addEventListener('change', uebernehmen);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  return {
    el: h('label', { class: 'feld' }, h('span', { class: 'wahl-titel' }, 'Name'), input),
    setzen(v) { if (input.value !== v) input.value = v; },
    uebernehmen,
  };
}
