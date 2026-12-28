import { s } from './dom.js';

// Eigene Figurenumrisse: gedrechselte Profile als halbe Breite je Höhe, an der Mittelachse x=20 gespiegelt.
const profil = (punkte) => {
  const rechts = punkte.map(([b, y]) => `${20 + b} ${y}`);
  const links = punkte.slice().reverse().map(([b, y]) => `${20 - b} ${y}`);
  return `M${rechts.concat(links).join('L')}Z`;
};
const FUSS = [[8.6, 37], [8.6, 39], [11, 40.5], [11, 45]];

const FORMEN = {
  p: { d: [profil([[5.5, 22.5], [7, 24], [5, 25.5], [4.2, 27], [4.6, 31], [6.4, 35], ...FUSS])], kreise: [[20, 17, 6.4]] },
  r: { d: [profil([[0, 13], [2.2, 13], [2.2, 9.5], [5.6, 9.5], [5.6, 13], [7, 13], [7, 9.5], [10, 9.5], [10, 16], [7.6, 19], [6.4, 20], [6, 28], [7.6, 35], ...FUSS])], kreise: [] },
  b: {
    d: ['M20 8.5C25.5 12.5 27.4 16 27.2 19.4C27 22 25.4 23.6 24 24.4L16 24.4C14.6 23.6 13 22 12.8 19.4C12.6 16 14.5 12.5 20 8.5Z',
      profil([[7, 25], [7, 27], [4.4, 28.4], [4.6, 31.5], [6.8, 35.5], ...FUSS])],
    kreise: [[20, 7.2, 2.4]], kerbe: 'M20.4 18.6L24.4 13.4',
  },
  n: {
    d: ['M29.6 37C31.4 26 29.6 14.6 21.6 10.8L20.2 5.2L16.6 10.2C12.4 12.2 11 16.6 7.4 21.8C5.8 24.4 7.4 28.4 10.6 27.6L14.4 25.2C16.4 25.4 18 24.8 19.4 23.2C19.4 28.6 12.4 30.4 11.4 37Z',
      profil(FUSS)],
    kreise: [], auge: [16.8, 16.2, 1.3],
  },
  q: {
    d: ['M9.4 10.8L14.2 15.4L16.2 8.6L20 14.6L23.8 8.6L25.8 15.4L30.6 10.8L27 22.6L13 22.6Z',
      profil([[7.6, 23.4], [7.6, 25.4], [5, 26.8], [5, 30.5], [7.4, 35.4], ...FUSS])],
    kreise: [[20, 7.4, 2.5]],
  },
  k: {
    d: ['M18.4 2.4H21.6V5H24.4V8H21.6V11.6H18.4V8H15.6V5H18.4Z',
      'M20 11.2C23 11.2 27.4 11.6 29.2 13.2L26 22.6H14L10.8 13.2C12.6 11.6 17 11.2 20 11.2Z',
      profil([[7.6, 23.4], [7.6, 25.4], [5.2, 26.8], [5.2, 30.5], [7.6, 35.4], ...FUSS])],
    kreise: [],
  },
};

export const FIGUR_NAME = { p: 'Bauer', n: 'Springer', b: 'Läufer', r: 'Turm', q: 'Dame', k: 'König' };

/** Figurensymbol; farbe 'w' | 'b' steuert nur die Klasse, die Farben stehen im CSS. */
export function figur(typ, farbe = 'w', klasse = '') {
  const f = FORMEN[typ] || FORMEN.p;
  const el = s('svg', { viewBox: '4 0 32 47', class: `figur figur-${farbe === 'b' ? 'b' : 'w'} ${klasse}`.trim(), 'aria-hidden': 'true', focusable: 'false' });
  for (const [cx, cy, r] of f.kreise) el.append(s('circle', { cx, cy, r }));
  for (const d of f.d) el.append(s('path', { d }));
  if (f.kerbe) el.append(s('path', { d: f.kerbe, class: 'figur-kerbe' }));
  if (f.auge) el.append(s('circle', { cx: f.auge[0], cy: f.auge[1], r: f.auge[2], class: 'figur-auge' }));
  return el;
}

const ZEICHEN = {
  zuege: ['M4 6H5', 'M9 6H20', 'M4 12H5', 'M9 12H20', 'M4 18H5', 'M9 18H20'],
  partie: ['M8.6 20.5H15.4', 'M9.6 17.5H14.4L13.4 12H10.6Z', 'M8.8 12H15.2', 'M12 4.2A3.6 3.6 0 1 0 12 11.4A3.6 3.6 0 1 0 12 4.2'],
  zahnrad: ['M10.3 5.2L10.5 2.5L13.5 2.5L13.7 5.2L15.6 6.0L17.6 4.2L19.8 6.4L18.0 8.4L18.8 10.3L21.5 10.5L21.5 13.5L18.8 13.7L18.0 15.6L19.8 17.6L17.6 19.8L15.6 18.0L13.7 18.8L13.5 21.5L10.5 21.5L10.3 18.8L8.4 18.0L6.4 19.8L4.2 17.6L6.0 15.6L5.2 13.7L2.5 13.5L2.5 10.5L5.2 10.3L6.0 8.4L4.2 6.4L6.4 4.2L8.4 6.0Z', 'M12 9A3 3 0 1 0 12 15A3 3 0 1 0 12 9'],
  zurueck: ['M8.5 5L4 9.5L8.5 14', 'M4 9.5H14.5A5 5 0 0 1 14.5 19.5H9'],
  tipp: ['M9 17.5H15', 'M10 20.5H14', 'M9 17.5C9 14.6 6.5 13.6 6.5 9.6A5.5 5.5 0 0 1 17.5 9.6C17.5 13.6 15 14.6 15 17.5'],
  drehen: ['M4.5 11A7.8 7.8 0 0 1 18.4 7.4', 'M19 3.4V7.9H14.5', 'M19.5 13A7.8 7.8 0 0 1 5.6 16.6', 'M5 20.6V16.1H9.5'],
  sitz: ['M2.8 12C5.4 7.9 8.5 6 12 6C15.5 6 18.6 7.9 21.2 12C18.6 16.1 15.5 18 12 18C8.5 18 5.4 16.1 2.8 12Z', 'M12 9.2A2.8 2.8 0 1 0 12 14.8A2.8 2.8 0 1 0 12 9.2'],
  oben: ['M4.5 4.5H19.5V19.5H4.5Z', 'M4.5 12H19.5', 'M12 4.5V19.5'],
  frei: ['M12 3V21', 'M3 12H21', 'M9.5 5.5L12 3L14.5 5.5', 'M9.5 18.5L12 21L14.5 18.5', 'M5.5 9.5L3 12L5.5 14.5', 'M18.5 9.5L21 12L18.5 14.5'],
  raum: ['M12 3L20 7.5V16.5L12 21L4 16.5V7.5Z', 'M4 7.5L12 12L20 7.5', 'M12 12V21'],
  voraus: ['M3.5 6L10 12L3.5 18', 'M10 6L16.5 12L10 18', 'M20.5 5.5V18.5'],
  chat: ['M4 5H20V16H11L6.5 20V16H4Z'],
  mehr: ['M5.5 12H5.6', 'M12 12H12.1', 'M18.5 12H18.6'],
  aufgeben: ['M6.5 21V3.5', 'M6.5 4.5H18L15 8.5L18 12.5H6.5'],
  remis: ['M4 9H20', 'M4 15H20'],
  einstellungen: ['M4 7H13', 'M17.4 7H20', 'M4 17H6.6', 'M11 17H20', 'M15.2 4.8A2.2 2.2 0 1 0 15.2 9.2A2.2 2.2 0 1 0 15.2 4.8', 'M8.8 14.8A2.2 2.2 0 1 0 8.8 19.2A2.2 2.2 0 1 0 8.8 14.8'],
  verlassen: ['M13 4H5.5V20H13', 'M10.5 12H20.5', 'M16.5 8L20.5 12L16.5 16'],
  kopieren: ['M9 8.5H19.5V20.5H9Z', 'M15 8.5V3.5H4.5V15.5H9'],
  teilen: ['M12 15V3.5', 'M8 7L12 3.5L16 7', 'M7.5 11H5V20.5H19V11H16.5'],
  schliessen: ['M6 6L18 18', 'M18 6L6 18'],
  anfang: ['M6 5.5V18.5', 'M18 5.5L10 12L18 18.5'],
  vorher: ['M15.5 5.5L8 12L15.5 18.5'],
  naechster: ['M8.5 5.5L16 12L8.5 18.5'],
  ende: ['M18 5.5V18.5', 'M6 5.5L14 12L6 18.5'],
  senden: ['M12 19.5V5', 'M6 10.5L12 4.5L18 10.5'],
  analyse: ['M4 19.5H20', 'M4.5 15L9.5 9.5L13.5 12.5L19.5 5'],
};

export function zeichen(name) {
  const el = s('svg', { viewBox: '0 0 24 24', class: `zeichen${name === 'mehr' ? ' zeichen-dick' : ''}`, 'aria-hidden': 'true', focusable: 'false' });
  for (const d of ZEICHEN[name] || []) el.append(s('path', { d }));
  return el;
}

/** Neutraler Platzhalter für Spielerbilder. */
export function person() {
  return s('svg', { viewBox: '0 0 44 44', 'aria-hidden': 'true', fill: 'currentColor' },
    s('ellipse', { cx: 22, cy: 17, rx: 7.6, ry: 9 }), s('path', { d: 'M5 44C5 33.5 12 29 22 29S39 33.5 39 44Z' }));
}
