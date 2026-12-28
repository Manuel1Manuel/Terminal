// Der geschnitzte Springer: ein Distanzfeld aus glatt verschmolzenen Formen
// (Hals, Schädel, Ganaschen, Nüstern, Lider, Ohren, Mähnensträhnen), per
// "Surface Nets" auf einem ungleichmäßigen Gitter vernetzt. Normalen und
// Verdeckung kommen direkt aus dem Feld, deshalb wirken auch feine Kerben sauber.
// Modellkoordinaten in mm: x = Blickrichtung, y = oben, z = seitlich (symmetrisch).
import { MeshBuilder } from './pieces-geometry.js';
import { buildKnightFoot } from './pieces-turned.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

/** Glatte (Catmull-Rom) Tabelle, vorab fein abgetastet. */
function curve(points) {
  const n = 256, x0 = points[0][0], x1 = points[points.length - 1][0], w = points[0].length - 1;
  const data = new Float64Array((n + 2) * w);
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n;
    while (s < points.length - 2 && x > points[s + 1][0]) s++;
    const P1 = points[s], P2 = points[s + 1], P0 = points[Math.max(0, s - 1)], P3 = points[Math.min(points.length - 1, s + 2)];
    const h = P2[0] - P1[0], t = (x - P1[0]) / h, t2 = t * t, t3 = t2 * t;
    for (let c = 1; c <= w; c++) {
      const m1 = P2[0] === P0[0] ? 0 : (P2[c] - P0[c]) / (P2[0] - P0[0]) * h;
      const m2 = P3[0] === P1[0] ? 0 : (P3[c] - P1[c]) / (P3[0] - P1[0]) * h;
      data[i * w + c - 1] = (2 * t3 - 3 * t2 + 1) * P1[c] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * P2[c] + (t3 - t2) * m2;
    }
  }
  for (let c = 0; c < w; c++) data[(n + 1) * w + c] = data[n * w + c];
  const scale = n / (x1 - x0);
  return (x, c) => {
    const f = clamp((x - x0) * scale, 0, n), i = f | 0, u = f - i;
    return data[i * w + c] * (1 - u) + data[(i + 1) * w + c] * u;
  };
}

// Hals: y -> [hinten, vorn, halbe Breite]
const NECK = curve([
  [11, -8.8, 9.6, 9.0],
  [14.6, -8.7, 9.4, 8.7],
  [18, -9.4, 9.9, 7.9],
  [22, -10.4, 10.3, 7.2],
  [26, -11.1, 9.6, 6.7],
  [30, -11.0, 7.6, 6.2],
  [34, -10.5, 5.4, 5.7],
  [38, -9.6, 4.0, 5.2],
  [42, -8.3, 3.4, 4.8],
  [46, -6.6, 3.2, 4.4],
  [50, -4.6, 3.0, 4.0],
  [54, -2.4, 2.4, 3.3],
  [58, -0.6, 1.2, 1.6],
]);

// Kopf entlang der Achse Genick -> Maul: s -> [Nasenrücken, Kieferkante, halbe Breite]
const HX = -1.6, HY = 53.2, HL = Math.hypot(15.6, 16.6), UX = 15.6 / HL, UY = -16.6 / HL, VX = -UY, VY = UX;
const HEAD = curve([
  [-3.5, 1.2, -1.6, 1.4],
  [-1.5, 3.0, -4.2, 3.2],
  [1, 4.1, -6.4, 4.2],
  [4, 4.55, -8.2, 4.75],
  [7, 4.35, -8.7, 4.6],
  [10, 3.75, -7.2, 3.9],
  [13, 3.2, -4.9, 3.15],
  [16, 2.95, -3.9, 2.75],
  [18.5, 3.05, -3.7, 2.9],
  [20.8, 2.75, -3.5, 2.85],
  [22.4, 1.7, -2.6, 2.2],
  [23.4, 0.5, -1.4, 1.2],
]);

/** Ellipsoid-Abstand (gute Näherung nahe der Fläche). */
function ellipsoid(x, y, z, rx, ry, rz) {
  const a = x / rx, b = y / ry, c = z / rz, k0 = Math.sqrt(a * a + b * b + c * c);
  const d = a / rx, e = b / ry, f = c / rz, k1 = Math.sqrt(d * d + e * e + f * f);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : k0 * (k0 - 1) / k1;
}

/** Kapsel mit linear veränderlichem Radius. */
function cone(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, qx = px - ax, qy = py - ay, qz = pz - az;
  const h = clamp((qx * dx + qy * dy + qz * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
  return Math.hypot(qx - dx * h, qy - dy * h, qz - dz * h) - (ra + (rb - ra) * h);
}

/** Kopfkoordinaten (s, v) -> Modellkoordinaten. */
const hp = (s, v) => [HX + UX * s + VX * v, HY + UY * s + VY * v];

const EYE = [...hp(5.6, 1.75), 4.25];
const NOSTRIL = [...hp(20.0, 1.25), 2.55];
const EAR0 = [-0.6, 55.6, 2.3], EAR1 = [0.9, 61.4, 3.1];

/** Vorzeichenbehafteter Abstand zur Springeroberfläche. */
export function knightField(x, y, zIn) {
  const z = Math.abs(zIn);

  // --- Hals und Brust -------------------------------------------------------
  const back = NECK(y, 0), front = NECK(y, 1), wide = NECK(y, 2);
  const mid = (back + front) / 2, half = (front - back) / 2;
  // Zum Mähnenkamm hin schmaler, an der Brust runder.
  const along = (x - mid) / half;
  const w = wide * (1 - 0.20 * smooth(0.2, -1.0, along) - 0.10 * smooth(0.3, 1, along));
  let neck = ellipsoid(x - mid, 0, z, half, 1, w);
  // Neigung der Halsflanken ausgleichen, damit der Abstand etwa stimmt.
  neck *= 0.93;
  neck = smax(neck, y - 57.5, 2);
  neck = smax(neck, 11.5 - y, 0.5);

  // Schultermuskel und Drosselrinne
  neck = smin(neck, ellipsoid(x - 1.5, y - 20.5, z - 4.2, 7.2, 6.4, 3.9), 3.5);
  const groove = cone(x, y, z, 5.4, 21.0, 8.2, 2.2, 40.0, 5.6, 1.5, 0.7);
  neck = smax(neck, -groove, 2.6);
  // Brustfurche in der Mitte
  neck = smax(neck, -cone(x, y, z, 11.2, 17.0, 0, 10.2, 27.0, 0, 0.55, 0.25), 1.6);

  // --- Kopf -----------------------------------------------------------------
  const rx = x - HX, ry = y - HY;
  const s = rx * UX + ry * UY, v = rx * VX + ry * VY;
  let d = neck;
  const nearHead = s > -9 && v > -17 && v < 14;
  if (nearHead) {
    const t = HEAD(s, 0), b = HEAD(s, 1), hw = HEAD(s, 2);
    const vm = (t + b) / 2, vh = (t - b) / 2, vv = (v - vm) / vh;
    // Nasenrücken schmal und kantig, Wangen voll
    const pinch = 1 - 0.24 * smooth(0.0, 1.0, vv) - 0.22 * smooth(-0.2, -1.0, vv);
    let head = ellipsoid(0, v - vm, z, 1, vh, hw * pinch * 1.06);
    head = smax(head, s - 23.0, 1.6);
    head = smax(head, -3.2 - s, 1.6);

    // Ganasche (große runde Kaubacke)
    head = smin(head, ellipsoid(s - 6.0, v + 4.2, z - 1.7, 5.3, 5.2, 3.75), 0.7);
    // Kante unter der Ganasche und Mulde davor
    head = smax(head, -ellipsoid(s - 13.2, v + 1.7, z - 4.6, 3.6, 1.5, 1.7), 1.6);
    // Jochbeinleiste vom Auge zur Nüster
    head = smin(head, cone(s, v, z, 6.6, 0.55, 3.9, 14.5, 0.7, 2.35, 0.72, 0.42), 1.3);
    // Tränengrube zwischen Leiste und Nasenrücken
    head = smax(head, -cone(s, v, z, 9.2, 2.1, 4.35, 15.0, 2.0, 3.2, 0.75, 0.5), 1.5);

    // Maul: Oberlippe, Unterlippe, Kinn
    head = smin(head, ellipsoid(s - 20.6, v - 0.3, z, 2.7, 2.35, 2.75), 1.2);
    head = smin(head, ellipsoid(s - 19.7, v + 2.9, z, 2.5, 1.45, 2.35), 0.8);
    head = smin(head, ellipsoid(s - 17.4, v + 3.9, z, 1.9, 1.25, 1.6), 1.0);
    // Nüsternwulst
    head = smin(head, ellipsoid(s - 20.0, v - 1.25, z - 2.05, 1.95, 1.5, 1.15), 0.8);

    d = smin(neck, head, 1.7);
    // Rinne hinter der Kaubacke
    d = smax(d, -cone(x, y, z, -4.6, 48.5, 6.0, -1.0, 41.2, 5.9, 0.9, 1.0), 1.6);

    // Kehle: klare Kerbe zwischen Ganasche und Hals
    d = smax(d, -cone(x, y, z, 1.4, 40.6, 5.4, 5.9, 36.4, 1.0, 0.55, 0.9), 1.6);

    // Maulspalte: keilförmige, leicht geschwungene Kerbe mit Maulwinkel
    const mv = -1.7 + 0.4 * Math.sin((s - 15.5) * 0.55);
    const zi = 2.0 - 2.6 * smooth(16.5, 22.5, s);
    const gape = -0.35 + 0.95 * smooth(zi - 0.6, zi + 1.6, z) * smooth(14.2, 17.0, s) + 0.12 * smooth(20, 23, s);
    d = smax(d, Math.min(gape - Math.sqrt((v - mv) ** 2 + 0.05) + 0.1, s - 14.4), 0.7);
    d = smax(d, -ellipsoid(s - 15.6, v - mv, z - 3.1, 0.95, 0.7, 0.9), 0.7);
    // Nasenloch: schräg gestellte Mandel, tief eingestochen
    {
      const a = s - 20.3, c = v - 1.35, ca = 0.80, sa = 0.60;
      const p = a * ca + c * sa, q = -a * sa + c * ca;
      d = smax(d, -ellipsoid(p, q, z - 3.35, 1.25, 0.62, 1.5), 0.45);
    }

    // Auge: mandelförmiger Augapfel in einer Höhle, darüber ein kräftiges Lid
    const e0 = s - 5.4, e1 = v - 1.35, ex = e0 * 0.98 + e1 * 0.2, ey = e1 * 0.98 - e0 * 0.2;
    if (Math.abs(ex) < 7 && Math.abs(ey) < 6) {
      d = smax(d, -ellipsoid(ex + 0.1, ey, z - 5.5, 3.3, 2.35, 1.95), 1.3);
      const u = clamp(ex, -2.5, 2.5), k = 1 - (u / 2.6) ** 2, zu = 3.75 - 0.11 * u * u;
      // Lidwulst ringsum, oben kräftiger; der Augapfel tritt daraus hervor
      d = smin(d, Math.hypot(ex - u, ey - 1.75 * k, z - zu) - (0.44 + 0.34 * k), 0.5);
      d = smin(d, Math.hypot(ex - u, ey + 1.6 * k, z - zu + 0.15) - (0.34 + 0.12 * k), 0.5);
      const ball = ellipsoid(ex, ey, z - 2.75, 2.1, 1.35, 1.75);
      d = Math.min(smax(d, 0.42 - ball, 0.3), ball);
    }
    // Augenbogen
    d = smin(d, cone(s, v, z, 2.4, 3.2, 3.0, 7.8, 3.05, 2.5, 0.8, 0.5), 1.6);
  }

  // --- Mähne ----------------------------------------------------------------
  if (x < 5 && y > 12) {
    // Lange Strähnen: am Kamm fast quer, dann in weichem Bogen nach unten fallend.
    const m0 = NECK(y, 0) - 0.9;
    const f = Math.max(0, x - m0);                     // Abstand vom Kamm nach vorn
    // Seitlicher Anteil: am Kamm treffen sich die Strähnen im Fischgrat.
    const flow = y + f * 0.42 + 0.10 * f * f + 0.62 * Math.sqrt(z * z + 0.15);
    const phase = flow * 0.158 + 0.11 * Math.sin(flow * 0.40 + 0.6);
    const lock = phase - Math.floor(phase);            // 0..1 je Strähne
    const edge = Math.min(lock, 1 - lock);
    const bulge = 1 - Math.exp(-(edge * edge) / 0.024);
    const vary = 0.5 + 0.5 * Math.sin(Math.floor(phase) * 2.4);
    // Strähnen laufen unten spitz aus
    const reach = (4.4 + 1.2 * vary + 3.6 * Math.sin(Math.PI * Math.pow(lock, 0.7)) ** 0.8)
      * smooth(12.0, 19, y) * (1 - 0.30 * smooth(46, 57, y));
    let mane = ellipsoid(x - mid + 0.4, 0, z, half + 0.75, 1, w + 0.35) * 0.93;
    mane -= (0.45 + 0.62 * smooth(0.5, 3.5, f)) * bulge * smooth(reach + 0.4, reach - 3.2, f) - 0.15;
    // Feine Haarriefen je Strähne
    mane += 0.12 * Math.cos((lock - 0.5) * Math.PI * 2 * 2.4) * smooth(0.12, 0.3, lock) * smooth(0.88, 0.7, lock);
    mane = smax(mane, (f - reach) * 0.55, 1.5);
    mane = smax(mane, 13.0 - y, 0.6);
    mane = smax(mane, y - 57.0, 1.5);
    // Mittelnaht auf dem Kamm
    mane += 0.45 * Math.exp(-(z * z) / 0.22) * smooth(0.0, -0.8, along);
    d = smin(d, mane, 0.8);
  }

  if (y > 47) {
    // Schopf zwischen den Ohren, fällt in drei Strähnen auf die Stirn
    let fore = cone(x, y, z, -2.4, 56.0, 0, 3.4, 55.2, 0, 1.7, 1.75);
    fore = smin(fore, cone(x, y, z, 3.2, 55.3, 0.2, 7.9, 50.2, 0.1, 1.35, 0.55), 1.0);
    fore = smin(fore, cone(x, y, z, 2.6, 55.0, 1.3, 6.0, 51.6, 1.7, 0.95, 0.4), 0.35);
    fore += 0.10 * Math.cos(z * 4.4);
    d = smin(d, fore, 0.8);

    // Ohren: gespitztes Blatt mit ausgehöhlter Vorderseite
    const ax = EAR1[0] - EAR0[0], ay = EAR1[1] - EAR0[1], az = EAR1[2] - EAR0[2];
    const L = Math.hypot(ax, ay, az);
    const qx = x - EAR0[0], qy = y - EAR0[1], qz = z - EAR0[2];
    const h = (qx * ax + qy * ay + qz * az) / (L * L), hc = clamp(h, 0, 1);
    const ox = qx - ax * hc, oy = qy - ay * hc, oz = qz - az * hc;
    const rad = 1.62 * Math.pow(Math.max(0, 1 - hc), 0.62) * (0.80 + 0.75 * hc) + 0.16;
    let ear = (Math.hypot(ox * 1.15, oy, oz) - rad) * 0.86;
    const inner = (Math.hypot(ox - 1.25 + 0.3 * hc, oy * 0.8, oz - 0.55) - rad * 0.72) * 0.9;
    ear = smax(ear, -Math.max(inner, (0.12 - h) * L), 0.3);
    d = smin(d, ear, 0.55);
  }
  return d;
}

const bump = (x, a, b) => smooth(a - 2.5, a, x) * smooth(b + 2.5, b, x);

/** Beize sammelt sich in der feinen Lidfalte und in der Pupille. */
function eyeLine(x, y, z) {
  if (z < 2 || y < 44 || y > 56) return 1;
  const rx = x - HX, ry = y - HY, e0 = rx * UX + ry * UY - 5.4, e1 = rx * VX + ry * VY - 1.35;
  const ex = e0 * 0.98 + e1 * 0.2, ey = e1 * 0.98 - e0 * 0.2;
  const q = Math.hypot(ex / 2.1, ey / 1.35);
  return (1 - 0.62 * Math.exp(-(((q - 1.02) / 0.17) ** 2))) * (1 - 0.6 * smooth(0.46, 0.18, Math.hypot((ex - 0.15) / 2.1, (ey - 0.1) / 1.6)));
}

/** Ungleichmäßige Gitterachse: `size(x)` = gewünschte Zellgröße. */
function axis(from, to, size) {
  const out = [from];
  let x = from;
  while (x < to) { x += size(x); out.push(x); }
  return Float64Array.from(out);
}

/**
 * Surface Nets mit anschließender Projektion auf die Nullfläche.
 * Rechnet nur die Hälfte z >= 0 und spiegelt.
 */
export function buildKnight(detail) {
  const mesh = new MeshBuilder();
  buildKnightFoot(mesh, detail);
  const h = detail.knightCell;
  const xs = axis(-14.4, 17.2, (x) => h * (1 - 0.38 * bump(x, 1.0, 4.6) + 0.25 * bump(x, -4.5, -2.5)));
  const ys = axis(13.4, 62.8, (y) => h * (1 + 0.12 * smooth(30, 18, y) - 0.38 * bump(y, 48.2, 51.8) - 0.2 * smooth(54, 57, y)));
  const zh = axis(h * 0.5, 9.8, (z) => h * (0.92 - 0.25 * bump(z, 2.6, 4.2) + 0.35 * smooth(5, 8, z)));
  const nx = xs.length, ny = ys.length, hz = zh.length, nz = hz * 2;
  const zs = new Float64Array(nz);
  for (let k = 0; k < hz; k++) { zs[hz + k] = zh[k]; zs[hz - 1 - k] = -zh[k]; }

  // Feld blockweise auswerten; weit entfernte Blöcke werden übersprungen.
  const half = new Float32Array(nx * ny * hz);
  const B = 5;
  for (let k0 = 0; k0 < hz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
    const i1 = Math.min(nx, i0 + B), j1 = Math.min(ny, j0 + B), k1 = Math.min(hz, k0 + B);
    const cx = (xs[i0] + xs[i1 - 1]) / 2, cy = (ys[j0] + ys[j1 - 1]) / 2, cz = (zh[k0] + zh[k1 - 1]) / 2;
    const r = Math.hypot(xs[i1 - 1] - cx, ys[j1 - 1] - cy, zh[k1 - 1] - cz);
    const c = knightField(cx, cy, cz);
    const far = Math.abs(c) > r * 1.9 + 1.4;
    for (let k = k0; k < k1; k++) for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      half[(k * ny + j) * nx + i] = far ? c : knightField(xs[i], ys[j], zh[k]);
    }
  }
  const val = (i, j, k) => half[((k >= hz ? k - hz : hz - 1 - k) * ny + j) * nx + i];

  const cellIndex = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const ci = (i, j, k) => (k * (ny - 1) + j) * (nx - 1) + i;
  const V = new Float64Array(8);
  const G = [0, 0, 0];
  // Gradient über vier Tetraederpunkte (vier statt sechs Auswertungen)
  const grad = (x, y, z, eps) => {
    const a = knightField(x + eps, y - eps, z - eps), b = knightField(x - eps, y - eps, z + eps);
    const c = knightField(x - eps, y + eps, z - eps), g = knightField(x + eps, y + eps, z + eps);
    G[0] = a - b - c + g; G[1] = -a - b + c + g; G[2] = -a + b - c + g;
    const l = Math.hypot(G[0], G[1], G[2]) || 1;
    G[0] /= l; G[1] /= l; G[2] /= l;
    return l / (4 * eps);
  };
  // Modell -> Figur: Blickrichtung x wird zu -z, seitlich z wird zu x.
  const emit = (x, y, z, gx, gy, gz, ao) => mesh.vertex(z, y, -x, gz, gy, -gx, ao, 0);

  for (let k = hz - 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      V[c] = val(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2));
      if (V[c] < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let a = 0; a < 8; a++) for (let b = 1; b < 8; b <<= 1) {
      const c = a | b;
      if (a & b || ((mask >> a) & 1) === ((mask >> c) & 1)) continue;
      const t = V[a] / (V[a] - V[c]);
      sx += (a & 1) + (b === 1 ? t : 0); sy += ((a >> 1) & 1) + (b === 2 ? t : 0); sz += (a >> 2) + (b === 4 ? t : 0);
      n++;
    }
    const dx = xs[i + 1] - xs[i], dy = ys[j + 1] - ys[j], dz = zs[k + 1] - zs[k];
    let x = xs[i] + dx * sx / n, y = ys[j] + dy * sy / n, z = zs[k] + dz * sz / n;
    const centre = k === hz - 1;
    if (centre) z = 0;
    // Newton-Schritte auf die Fläche, innerhalb der eigenen Zelle gehalten.
    for (let it = 0; it < 2; it++) {
      const f = knightField(x, y, z), g = Math.max(grad(x, y, z, 0.12), 0.35);
      const st = clamp(f / g, -h * 0.5, h * 0.5);
      x = clamp(x - G[0] * st, xs[i] - dx * 0.1, xs[i + 1] + dx * 0.1);
      y = clamp(y - G[1] * st, ys[j] - dy * 0.1, ys[j + 1] + dy * 0.1);
      if (!centre) z = clamp(z - G[2] * st, zs[k] - dz * 0.1, zs[k + 1] + dz * 0.1);
    }
    grad(x, y, z, 0.09 + h * 0.14);
    const gx = G[0], gy = G[1], gz = centre ? 0 : G[2];
    // Verdeckung aus dem Feld entlang der Normalen
    let occ = 0, wgt = 0;
    for (const [q, m] of AO) {
      const f = knightField(x + gx * q, y + gy * q, z + gz * q);
      occ += m * clamp(1 - f / q, 0, 1); wgt += m;
    }
    const floorAo = smooth(13.6, 19, y);
    const ao = Math.pow(clamp(1 - 1.05 * occ / wgt, 0.05, 1), 0.65) * (0.45 + 0.55 * floorAo) * eyeLine(x, y, z);
    cellIndex[ci(i, j, k)] = emit(x, y, z, gx, gy, gz, ao);
    if (!centre) cellIndex[ci(i, j, nz - 2 - k)] = emit(x, y, -z, gx, gy, -gz, ao);
  }

  // Vierecke um jede geschnittene Gitterkante, entlang der kürzeren Diagonale geteilt.
  const P = mesh.pos;
  const dist = (a, b) => (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
  const quad = (a, b, c, d2, flip) => {
    if (a < 0 || b < 0 || c < 0 || d2 < 0) return;
    if (flip) { const t = b; b = d2; d2 = t; }
    if (dist(a, c) <= dist(b, d2)) { mesh.tri(a, b, c); mesh.tri(a, c, d2); } else { mesh.tri(a, b, d2); mesh.tri(b, c, d2); }
  };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const s0 = val(i, j, k) < 0;
    if (j > 0 && k > 0 && s0 !== (val(i + 1, j, k) < 0)) {
      quad(cellIndex[ci(i, j - 1, k - 1)], cellIndex[ci(i, j, k - 1)], cellIndex[ci(i, j, k)], cellIndex[ci(i, j - 1, k)], !s0);
    }
    if (i > 0 && k > 0 && s0 !== (val(i, j + 1, k) < 0)) {
      quad(cellIndex[ci(i - 1, j, k - 1)], cellIndex[ci(i - 1, j, k)], cellIndex[ci(i, j, k)], cellIndex[ci(i, j, k - 1)], !s0);
    }
    if (i > 0 && j > 0 && s0 !== (val(i, j, k + 1) < 0)) {
      quad(cellIndex[ci(i - 1, j - 1, k)], cellIndex[ci(i, j - 1, k)], cellIndex[ci(i, j, k)], cellIndex[ci(i - 1, j, k)], !s0);
    }
  }
  return mesh.finish();
}

const AO = [[0.5, 1.0], [1.2, 0.9], [2.6, 0.7], [5.2, 0.45]];
