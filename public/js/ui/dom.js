// Kleine DOM-Helfer. Texte laufen immer über Textknoten, nie über innerHTML.
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Erzeugt ein Element. props: class, data-*, aria-*, on:{event:fn}, sonst Attribut. Kinder: Strings werden Textknoten. */
export function h(tag, props = null, ...kinder) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'on') for (const [name, fn] of Object.entries(v)) el.addEventListener(name, fn);
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const kind of kinder.flat()) {
    if (kind === null || kind === undefined || kind === false) continue;
    el.append(kind);
  }
  return el;
}

export function s(tag, attrs = {}, ...kinder) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  el.append(...kinder);
  return el;
}

/** Setzt Text nur bei echter Änderung (schont Layout und aria-live). */
export function setText(el, text) {
  const t = String(text ?? '');
  if (el.textContent !== t) el.textContent = t;
}

/** Fremdtext säubern: Steuer- und Richtungszeichen weg, Leerraum zusammenfassen, Länge begrenzen. */
export function saubererText(wert, max) {
  const t = String(wert ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const zeichen = Array.from(t);
  return zeichen.length > max ? zeichen.slice(0, max - 1).join('') + '…' : t;
}

let zaehler = 0;
export const neueId = (vorsatz) => `${vorsatz}-${++zaehler}`;

/** In die Zwischenablage; mit Rückfalllösung für Seiten ohne Clipboard-API. */
export async function kopiere(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const feld = h('textarea', { class: 'nur-vorlesen', readonly: true, 'aria-hidden': 'true' });
    feld.value = text;
    document.body.append(feld);
    feld.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    feld.remove();
    return ok;
  }
}

/** Auswahl aus nativen Radiofeldern (Tastatur geht damit von selbst). */
export function auswahl({ titel, optionen, wert, onChange, klasse = '' }) {
  const name = neueId('wahl');
  const inputs = new Map();
  const gruppe = h('div', { class: `wahl-optionen ${klasse}`.trim(), role: 'radiogroup', 'aria-label': titel });
  for (const o of optionen) {
    const input = h('input', { type: 'radio', name, value: String(o.wert), 'aria-label': o.vorlesen || null });
    input.checked = o.wert === wert;
    input.addEventListener('change', () => { if (input.checked) onChange(o.wert); });
    inputs.set(o.wert, input);
    gruppe.append(h('label', { class: 'option' }, input, h('span', { class: 'option-flaeche' }, o.inhalt ?? o.text)));
  }
  const el = h('div', { class: 'wahl' }, h('div', { class: 'wahl-titel', 'aria-hidden': 'true' }, titel), gruppe);
  return {
    el,
    setzen(neu) { const i = inputs.get(neu); if (i && !i.checked) i.checked = true; },
  };
}
