// Eigener Staunton-Figurensatz für das 2D-Brett, 12 Figuren als SVG in 100 x 100 Einheiten.
// Gedrechselte Teile sind halbe Umrisse (Abstand zur Achse x=50), die gespiegelt werden.

/** teile: [x,y] Startpunkt, danach ['L',x,y] | ['Q',cx,cy,x,y] | ['C',ax,ay,bx,by,x,y], von oben nach unten. */
function gedreht([start, ...teile]) {
  const r = ([x, y]) => `${50 + x} ${y}`;
  const l = ([x, y]) => `${50 - x} ${y}`;
  let punkt = start;
  let hin = `M${r(start)}`;
  const zurueck = [];
  for (const [art, ...z] of teile) {
    const p = [];
    for (let i = 0; i < z.length; i += 2) p.push([z[i], z[i + 1]]);
    hin += `${art}${p.map(r).join(' ')}`;
    zurueck.unshift(`${art}${[...p.slice(0, -1).reverse(), punkt].map(l).join(' ')}`);
    punkt = p.at(-1);
  }
  return `${hin}L${l(punkt)}${zurueck.join('')}Z`;
}

const teller = (b, y1, y2) => gedreht([[b - 2.5, y1], ['Q', b, y1, b, y1 + 2.5], ['L', b, y2 - 2.5], ['Q', b, y2, b - 2.5, y2]]);
const fuss = (b) => [
  gedreht([[b * 0.62, 75], ['C', b * 0.66, 80, b * 0.94, 79.5, b * 0.94, 85]]),
  teller(b, 84, 92.5),
];
const ring = (b, y, h = 5) => teller(b, y, y + h);

const FORM = {
  p: {
    teile: [
      ...fuss(23),
      gedreht([[6.5, 50], ['C', 7, 62, 13.5, 66, 15, 76]]),
      ring(13.5, 47.5),
      { kreis: [50, 36, 12.8] },
    ],
  },
  r: {
    teile: [
      ...fuss(27),
      gedreht([[13.2, 40], ['C', 13.4, 56, 15.5, 66, 18.5, 76]]),
      ring(18.5, 37),
      gedreht([[4.6, 17.5], ['L', 4.6, 23.5], ['L', 11, 23.5], ['L', 11, 17.5], ['L', 21, 17.5], ['L', 20, 32], ['Q', 19.6, 38, 15, 38]]),
    ],
  },
  n: {
    teile: [
      ...fuss(27),
      'M69.5 77C76.5 58 74.5 33 57 24.5C55.8 20 53.6 16.6 50 13.2C48.8 16.8 47.6 19.6 45.6 22C37.8 25.4 35.4 31.4 32.4 37.4C29.4 43.2 24.4 47.6 21.4 53.2C19.2 57.6 21.6 63.6 26.2 64.4C28 64.8 29.8 64 31 62.6C31.4 64.6 33.6 65.4 35.6 64.2L42.4 59.6C47.4 59.6 51.6 57.6 54.2 53.6C55.2 63.4 34.6 65.4 32 77Z',
    ],
    auge: [43.4, 35.6, 2.7],
  },
  b: {
    teile: [
      ...fuss(26),
      gedreht([[7, 54], ['C', 7.4, 64, 15, 68, 17, 76]]),
      ring(11.5, 53.5, 4.6),
      gedreht([[2, 19.5], ['C', 11.5, 26, 16.2, 33.5, 15.4, 40.5], ['C', 15, 44.6, 12.6, 47, 10, 49]]),
      ring(15.5, 48),
      { kreis: [50, 15.6, 5] },
    ],
    kerbe: 'M51.6 38L60.4 27.6',
  },
  q: {
    teile: [
      ...fuss(28),
      gedreht([[8.5, 51], ['C', 9, 64, 17, 67, 19.5, 76]]),
      ring(13, 51.5, 4.6),
      'M34.8 47L24.6 23.6L36.6 33.8L39.4 18L50 31.4L60.6 18L63.4 33.8L75.4 23.6L65.2 47Z',
      ring(17.5, 45.6, 5.6),
      { kreis: [24.4, 21.4, 3.9] }, { kreis: [39.2, 15.2, 3.9] }, { kreis: [60.8, 15.2, 3.9] }, { kreis: [75.6, 21.4, 3.9] },
    ],
  },
  k: {
    teile: [
      'M46.6 6.4H53.4V11.6H58.6V18.2H53.4V25H46.6V18.2H41.4V11.6H46.6Z',
      ...fuss(28),
      gedreht([[8.8, 51], ['C', 9.4, 64, 17.2, 67, 19.8, 76]]),
      ring(13.4, 51.5, 4.6),
      gedreht([[0, 22], ['C', 5, 23.2, 8, 25.6, 9.4, 28.4], ['C', 14, 25.6, 23, 26, 23.4, 32.6], ['C', 23.4, 38.6, 18.2, 42, 16.8, 47]]),
      ring(18, 45.6, 5.6),
    ],
  },
};

const TON = {
  w: { flaeche: '#faf9f6', schatten: '#d5d2cb', rand: '#4b4743' },
  b: { flaeche: '#585450', schatten: '#454140', rand: '#262422' },
};

const alsForm = (x, extra) => (typeof x === 'string'
  ? `<path d="${x}"${extra}/>` : `<circle cx="${x.kreis[0]}" cy="${x.kreis[1]}" r="${x.kreis[2]}"${extra}/>`);

/**
 * Vollständiges SVG einer Figur als Text (nur feste Bestandteile, kein Fremdinhalt).
 * Jedes Teil: Schattenton, darüber dieselbe Form nach links versetzt in der Grundfarbe, dann die Kontur.
 */
export function figurSvg(typ, farbe) {
  const f = FORM[typ];
  const t = TON[farbe];
  const schnitte = f.teile.map((x, i) => `<clipPath id="c${i}">${alsForm(x, '')}</clipPath>`).join('');
  const teile = f.teile.map((x, i) => alsForm(x, ` fill="${t.schatten}"`)
    + `<g clip-path="url(#c${i})">${alsForm(x, ` fill="${t.flaeche}" stroke="${t.flaeche}" stroke-width="1" transform="translate(-6.5 -1)"`)}</g>`
    + alsForm(x, ` fill="none" stroke="${t.rand}"`)).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">'
    + `<defs>${schnitte}</defs><g transform="translate(2.5 2)scale(.95)" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round">${teile}`
    + (f.kerbe ? `<path d="${f.kerbe}" fill="none" stroke="${t.rand}" stroke-width="3.2"/>` : '')
    + (f.auge ? `<circle cx="${f.auge[0]}" cy="${f.auge[1]}" r="${f.auge[2]}" fill="${t.rand}"/>` : '')
    + '</g></svg>';
}

const zwischen = new Map();
/** Figur als CSS-Bildwert, je Typ und Farbe nur einmal erzeugt. */
export function figurBild(typ, farbe) {
  const k = farbe + typ;
  if (!zwischen.has(k)) zwischen.set(k, `url("data:image/svg+xml,${encodeURIComponent(figurSvg(typ, farbe))}")`);
  return zwischen.get(k);
}
