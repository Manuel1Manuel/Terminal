// Kleine, allokationsfreie Rechenhelfer der Bühne.

export const FELD = 0.055;
export const TISCH_Y = -0.025;
export const BODEN_Y = -0.765;
export const TISCH_X = 0.55;
export const TISCH_Z = 0.45;
export const BRETT_HALB = 0.26;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
export const stufe = (a, b, x) => smooth((x - a) / (b - a));

/** Kritisch gedämpfte Feder für einen Skalar (bildratenunabhängig). */
export class Feder {
  constructor(wert, zeit = 0.2) { this.wert = wert; this.ziel = wert; this.tempo = 0; this.zeit = zeit; }
  setze(w) { this.wert = w; this.ziel = w; this.tempo = 0; }
  schritt(dt) {
    const w = 2 / Math.max(1e-4, this.zeit);
    const e = Math.exp(-w * dt);
    const d = this.wert - this.ziel;
    const k = (this.tempo + w * d) * dt;
    this.wert = this.ziel + (d + k) * e;
    this.tempo = (this.tempo - w * k) * e;
    if (Math.abs(this.wert - this.ziel) < 1e-6 && Math.abs(this.tempo) < 1e-5) { this.wert = this.ziel; this.tempo = 0; }
    return this.wert;
  }
  get ruht() { return this.wert === this.ziel; }
}

export const datei = (feld) => feld.charCodeAt(0) - 97;
export const reihe = (feld) => feld.charCodeAt(1) - 49;
export const feldName = (d, r) => String.fromCharCode(97 + d, 49 + r);
export const istFeld = (f) => typeof f === 'string' && /^[a-h][1-8]$/.test(f);
export const feldX = (feld) => (datei(feld) - 3.5) * FELD;
export const feldZ = (feld) => (3.5 - reihe(feld)) * FELD;

/** Weltpunkt -> Feldname oder null, rand = Toleranz in Metern außerhalb der Spielfläche. */
export function punktZuFeld(x, z, rand = 0) {
  const h = 4 * FELD + rand;
  if (Math.abs(x) > h || Math.abs(z) > h) return null;
  const d = clamp(Math.floor(x / FELD + 4), 0, 7);
  const r = clamp(Math.floor(4 - z / FELD), 0, 7);
  return feldName(d, r);
}

/** Figurenteil eines FEN -> Map Feld -> 'wK'-artiger Schlüssel (Farbe + Typ klein). */
export function leseFen(fen) {
  const feldMap = new Map();
  const teil = String(fen).trim().split(/\s+/)[0];
  const zeilen = teil.split('/');
  if (zeilen.length !== 8) throw new Error('Ungültiges FEN: ' + fen);
  for (let i = 0; i < 8; i++) {
    let d = 0;
    for (const c of zeilen[i]) {
      if (c >= '1' && c <= '8') { d += +c; continue; }
      const t = c.toLowerCase();
      if (!'pnbrqk'.includes(t) || d > 7) throw new Error('Ungültiges FEN: ' + fen);
      feldMap.set(feldName(d, 7 - i), (c === t ? 'b' : 'w') + t);
      d++;
    }
  }
  return feldMap;
}

/** Map Feld -> {color,type} zurück in den Figurenteil eines FEN. */
export function schreibeFen(holen) {
  let aus = '';
  for (let r = 7; r >= 0; r--) {
    let leer = 0;
    for (let d = 0; d < 8; d++) {
      const p = holen(feldName(d, r));
      if (!p) { leer++; continue; }
      if (leer) { aus += leer; leer = 0; }
      aus += p.color === 'w' ? p.type.toUpperCase() : p.type;
    }
    if (leer) aus += leer;
    if (r) aus += '/';
  }
  return aus;
}
