// Die gedrechselten Staunton-Figuren (alles außer dem Springerkopf).
// Einheit Millimeter, Standfläche y = 0.
import * as THREE from 'three';
import { Profile, MeshBuilder, profileOcclusion } from './pieces-geometry.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

/** Maße laut Vertrag (Höhe und größter Radius in mm). */
export const DIMENSIONS = {
  k: { height: 95, radius: 18.5 },
  q: { height: 85, radius: 17.5 },
  b: { height: 70, radius: 15.5 },
  n: { height: 62, radius: 16 },
  r: { height: 52, radius: 16.5 },
  p: { height: 46, radius: 14.5 },
};

/** Filzscheibe unter dem Fuß. */
export function addFelt(mesh, R, detail) {
  const p = new Profile(0, 0).l(R - 1.5, 0).l(R - 1.5, 0.9);
  mesh.lathe(p.sample(detail, 0.12), Math.round(detail.segments * 0.6), { felt: 1 });
}

/**
 * Gemeinsamer Fuß: Standwulst, Absatz, Glocke, Halsring. Endet bei (neck, top).
 */
export function footProfile(R, k, neck) {
  const y = (v) => 0.7 + v * k;
  return new Profile(0, 0.7)
    .l(R - 1.3, 0.7)
    .a(R - 1.0, y(4.9), 1.15)
    .l(R - 2.1, y(5.1))
    .l(R - 2.1, y(5.7))
    .b(R - 2.0, y(8.0), R * 0.74, y(9.5), neck + 1.9, y(10.9))
    .l(neck + 1.2, y(11.0))
    .l(neck + 1.2, y(11.4))
    .a(neck + 0.9, y(13.4), 0.95 * k)
    .l(neck, y(13.5));
}

function addProfile(mesh, profile, detail) {
  const pts = profile.sample(detail);
  mesh.lathe(pts, detail.segments, { open: profileOcclusion(pts) });
  return pts;
}

function buildPawn(mesh, detail) {
  const R = 14.5;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 0.86, 7.4)
    .b(5.6, 16.6, 4.4, 21.5, 4.25, 27.2)
    .l(4.9, 27.3)
    .b(5.6, 28.2, 7.0, 28.5, 7.9, 28.7)
    .a(7.7, 30.3, 0.8)
    .b(6.6, 30.6, 5.4, 30.9, 4.7, 31.7)
    .l(4.45, 31.9);
  // Kugel, Radius 7.35, Mittelpunkt y = 38.65
  const c = 38.65, r = 7.35, y0 = 32.4, r0 = Math.sqrt(r * r - (c - y0) ** 2);
  p.l(r0, y0);
  p.a(0, c + r, ballSag(r0, y0, 0, c + r, c, r));
  addProfile(mesh, p, detail);
}

// Pfeilhöhe des Kreisbogens um (0,c) mit Radius r zwischen zwei Punkten, abzüglich r.
function sagitta(r0, y0, r1, y1, c, r) {
  const mx = (r0 + r1) / 2, my = (y0 + y1) / 2;
  const toCentre = Math.hypot(mx, my - c);
  // Liegt der Mittelpunkt links der Sehne, ist der Bogen kleiner als ein Halbkreis.
  const side = (r1 - r0) * (c - y0) - (y1 - y0) * (0 - r0);
  return side > 0 ? -toCentre : toCentre;
}
const ballSag = (r0, y0, r1, y1, c, r) => r + sagitta(r0, y0, r1, y1, c, r);

function buildBishop(mesh, detail) {
  const R = 15.5;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 0.95, 7.9)
    .b(5.9, 18.6, 4.6, 26.5, 4.5, 35.6)
    .l(5.3, 35.7)
    .a(5.3, 36.9, 0.6)
    .l(5.0, 37.0)
    .b(5.6, 38.0, 7.6, 38.4, 8.9, 38.6)
    .a(8.7, 40.2, 0.8)
    .b(7.4, 40.5, 6.0, 40.9, 5.3, 41.8)
    .l(5.9, 41.9)
    .a(5.7, 43.3, 0.7)
    .l(4.6, 43.4)
    .l(4.4, 46);
  addProfile(mesh, p, detail);
  addMitre(mesh, detail);
  // Knauf mit kleinem Hals
  const k = new Profile(1.7, 62.6).l(1.55, 64.6);
  const c = 67.35, r = 2.65, y0 = 65.1, r0 = Math.sqrt(r * r - (c - y0) ** 2);
  k.l(r0, y0).a(0, c + r, ballSag(r0, y0, 0, c + r, c, r));
  const pts = k.sample(detail);
  const open = profileOcclusion(pts);
  for (let i = 0; i < pts.length; i++) if (pts[i].y < 64.7) open[i] = Math.min(open[i], 0.55);
  mesh.lathe(pts, Math.round(detail.segments * 0.6), { open });
}

// Radius der Mitra auf Höhe y (Ei, oben spitzer).
const MITRE_Y0 = 43.2, MITRE_Y1 = 65.0;
function mitreRadius(y) {
  const t = (y - MITRE_Y0) / (MITRE_Y1 - MITRE_Y0);
  if (t <= 0 || t >= 1) return 0;
  // Unten rund, größte Breite bei etwa 37 %, oben schlanker auslaufend.
  const u = Math.pow(t, 0.70);
  return 8.3 * Math.pow(Math.sin(Math.PI * u), 0.66) * (1 - 0.16 * t);
}

/** Mitra mit schrägem Sägeschnitt: Gitter um die Schnittebenen-Normale. */
function addMitre(mesh, detail) {
  const tilt = 0.62;                       // Neigung der Schnittebene gegen die Waagerechte
  const open = new THREE.Vector3(Math.cos(tilt), Math.sin(tilt), 0);  // Schnitt öffnet nach oben-außen
  const n = new THREE.Vector3(-Math.sin(tilt), Math.cos(tilt), 0);
  const side = new THREE.Vector3(0, 0, 1);
  const o = new THREE.Vector3(0.3, 52.6, 0);
  const half = 0.75;                       // halbe Schnittbreite
  const depth = 0.4;                       // Schnittgrund (Abstand vom Zentrum)
  const p = new THREE.Vector3(), dir = new THREE.Vector3();
  const inside = (q) => Math.hypot(q.x, q.z) < mitreRadius(q.y);
  const cast = (from, d) => {
    let lo = 0, hi = 18;
    for (let i = 0; i < 26; i++) {
      const m = (lo + hi) / 2;
      if (inside(p.copy(from).addScaledVector(d, m))) lo = m; else hi = m;
    }
    return lo;
  };
  const centre = (s) => o.clone().addScaledVector(n, s * half);
  const cols = [];
  const S = detail.segments;
  for (let j = 0; j < S; j++) cols.push((j / S) * TAU);
  // Zusätzliche Spalten genau an den beiden Enden des Schnitts.
  const reachAt = (w, s) => cast(centre(s), dir.copy(open).multiplyScalar(Math.cos(w)).addScaledVector(side, Math.sin(w)).clone());
  let lo = 0.3, hi = Math.PI / 2;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (depth / Math.cos(m) < reachAt(m, 0)) lo = m; else hi = m;
  }
  for (const w of [lo, lo - 0.035, lo + 0.035]) cols.push(w, TAU - w);
  cols.sort((a, b) => a - b);
  const lat = Math.max(7, Math.round(S / 6));
  const wall = [0.35, 0.8], rows = [];
  for (let i = 0; i <= lat; i++) rows.push({ s: -1, a: Math.PI / 2 * (1 - i / lat) });
  rows.push({ s: -1, cut: 0 });
  for (const f of wall) rows.push({ s: -1, cut: f });
  rows.push({ s: -1, cut: 1 }, { s: 1, cut: 1 });
  for (const f of [...wall].reverse()) rows.push({ s: 1, cut: f });
  rows.push({ s: 1, cut: 0 });
  for (let i = 0; i <= lat; i++) rows.push({ s: 1, a: Math.PI / 2 * (i / lat) });
  const bevel = 0.22;
  mesh.grid(cols.length, rows.length, (j, i) => {
    const w = cols[j], row = rows[i], c = centre(row.s);
    const flat = open.clone().multiplyScalar(Math.cos(w)).addScaledVector(side, Math.sin(w));
    if (row.cut === undefined) {
      const d = flat.clone().multiplyScalar(Math.cos(row.a)).addScaledVector(n, row.s * Math.sin(row.a));
      let t = cast(c, d);
      const q = c.clone().addScaledVector(d, t);
      let ao = 1;
      if (row.a === 0) q.addScaledVector(n, row.s * bevel);
      ao = q.y < 45.5 ? lerp(0.35, 1, Math.max(0, (q.y - 43.4) / 2.1)) : q.y > 63.5 ? 0.75 : 1;
      return [q.x, q.y, q.z, ao];
    }
    const t = cast(c, flat);
    const cw = Math.cos(w);
    const bottom = cw > 1e-3 ? Math.min(t, depth / cw) : t;
    const deep = t - bottom;
    const k = Math.min(1, deep / 0.6);
    const start = t - bevel * 0.8 * k;
    const r = lerp(start, bottom, row.cut);
    // Ohne Schnitt fallen die Zeilen auf die Oberfläche zwischen den Ebenen.
    const q = c.clone().addScaledVector(flat, r);
    const ao = lerp(1, lerp(0.5, 0.03, Math.pow(row.cut, 0.45)), Math.min(1, deep / 1.5));
    return [q.x, q.y, q.z, ao];
  }, { flip: true });
}

function buildRook(mesh, detail) {
  const R = 16.5;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 0.98, 10.4)
    .b(9.2, 18.4, 8.2, 24.0, 8.0, 32.2)
    .l(8.8, 32.3)
    .a(8.8, 33.7, 0.7)
    .l(8.3, 33.8)
    .b(8.7, 35.6, 9.8, 36.8, 11.4, 37.4)
    .l(11.4, 37.9)
    .l(10.4, 38.1)
    .l(9.5, 38.3);
  addProfile(mesh, p, detail);
  // Kopf mit Zinnen: ein geschlossenes Gitter, das zwischen Zinne und Scharte wechselt.
  const floor = 47.4, top = 52, Ro = 12.35, Ri = 8.9, f = 0.28;
  const rows = [];
  const add = (r, y, gr = r, gy = y, ao = 1) => rows.push({ r, y, gr, gy, ao });
  add(9.4, 38.2, 9.4, 38.2, 0.2);
  add(10.9, 38.35, 10.9, 38.35, 0.45);
  add(11.35, 38.7, 11.35, 38.7, 0.75);
  add(11.75, 41, 11.75, 41);
  add(12.05, 43.6);
  add(12.3, 46.2);
  add(Ro, floor - f, Ro, floor - f);
  add(Ro + 0.02, floor + 0.6, Ro - f * 0.3, floor - f * 0.3);
  add(Ro + 0.05, top - f, Ro - f, floor);
  add(Ro + 0.05 - f * 0.3, top - f * 0.3, Ro - f * 1.4, floor);
  add(Ro - f, top, Ro - f * 2, floor);
  add(Ri + f, top, Ri + f * 2, floor);
  add(Ri + f * 0.3, top - f * 0.3, Ri + f * 1.4, floor);
  add(Ri, top - f, Ri + f, floor);
  add(Ri, floor + 0.6, Ri + f * 0.3, floor - f * 0.3, 0.7);
  add(Ri, floor - f, Ri, floor - f, 0.55);
  add(Ri - 0.05, 46.3, Ri - 0.05, 46.3, 0.42);
  add(Ri - 0.5, 45.85, Ri - 0.5, 45.85, 0.45);
  add(5.5, 45.5, 5.5, 45.5, 0.6);
  add(2.6, 45.4, 2.6, 45.4, 0.66);
  add(0, 45.35, 0, 45.35, 0.68);
  const N = 6, gap = 0.36, b = f / Ro;          // Schartenbreite in rad
  const per = Math.max(2, Math.round(detail.segments / N * (1 - gap * N / TAU) * 0.9));
  const inGap = Math.max(2, Math.round(per * 0.35));
  const cols = [];
  for (let m = 0; m < N; m++) {
    const c = (m / N) * TAU, g0 = c - gap / 2, g1 = c + gap / 2, next = c + TAU / N - gap / 2;
    cols.push([g0 - b, 0, 0], [g0 - b * 0.35, 0, f * 0.3], [g0, 0, f], [g0, 1, -f * 0.6], [g0 + b * 0.8, 1, 0]);
    for (let i = 1; i < inGap; i++) cols.push([lerp(g0 + b, g1 - b, i / inGap), 1, 0]);
    cols.push([g1 - b * 0.8, 1, 0], [g1, 1, -f * 0.6], [g1, 0, f], [g1 + b * 0.35, 0, f * 0.3], [g1 + b, 0, 0]);
    for (let i = 1; i < per; i++) cols.push([lerp(g1 + b, next - b, i / per), 0, 0]);
  }
  mesh.grid(cols.length, rows.length, (j, i) => {
    const [w, isGap, drop] = cols[j], q = rows[i];
    let r = isGap ? q.gr : q.r, y = isGap ? q.gy : q.y;
    if (!isGap && drop > 0 && i >= 7 && i <= 14) {
      // Kante der Zinne ringsum brechen.
      if (y > floor + 1) y = Math.min(y, top - drop);
      const mid = (Ro + Ri) / 2;
      r = mid + (r - mid) * (1 - drop * 0.09);
    }
    let ao = q.ao;
    if (isGap && i >= 7 && i <= 14) { ao = drop < 0 ? 0.5 : 0.8; if (drop < 0) y -= drop * 0.3; }
    return [r * Math.sin(w), y, r * Math.cos(w), ao];
  });
}

function buildQueen(mesh, detail) {
  const R = 17.5;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 1.06, 8.9)
    .b(6.7, 21.0, 5.4, 32.0, 5.3, 45.4)
    .l(6.3, 45.5)
    .a(6.3, 47.0, 0.75)
    .l(5.9, 47.1)
    .b(6.7, 48.3, 8.9, 48.8, 10.3, 49.0)
    .a(10.1, 50.7, 0.85)
    .b(8.7, 51.0, 7.3, 51.4, 6.6, 52.4)
    .l(7.5, 52.5)
    .a(7.4, 54.0, 0.75)
    .l(5.9, 54.1)
    .b(6.0, 59.5, 7.4, 65.5, 9.5, 69.6)
    .l(9.1, 69.8)
    .l(9.1, 70.2)
    .l(9.0, 70.3);
  addProfile(mesh, p, detail);
  // Krone: 9 Bogen, dazwischen Spitzen; Rand folgt dem gefeilten Ausschnitt.
  const y0 = 70.15, tip = 77.0, N = 9, cutDepth = 3.3;
  const outer = (y) => 9.75 + 2.55 * Math.pow((y - y0) / (tip - y0), 0.85);
  const rim = 1.5, f = 0.22;
  const step = detail.segments >= 80 ? 12 : detail.segments >= 60 ? 10 : 6;
  const cols = [];
  for (let m = 0; m < N; m++) for (let i = 0; i < step; i++) {
    const t = i / step; // 0 = Spitze
    // Punkte zur Spitze hin verdichten
    const e = 0.5 - 0.5 * Math.cos(Math.PI * t), tt = lerp(t, e, 0.45);
    cols.push([(m + tt) / N * TAU, tt]);
  }
  const height = (t) => {
    const x = Math.min(1, Math.abs(t - 0.5) / 0.455);
    return tip - cutDepth * Math.sqrt(1 - x * x);
  };
  const outerRows = [0, 0.05, 0.25, 0.5, 0.75, 0.93];
  mesh.grid(cols.length, outerRows.length + 13, (j, i) => {
    const [w, t] = cols[j], h = height(t);
    let r, y, ao = 1;
    if (i === 0) { r = 8.9; y = y0; ao = 0.25; }
    else if (i < outerRows.length) { const k = outerRows[i]; y = lerp(y0, h, k); r = outer(y); if (i === 1) { r -= 0.15; ao = 0.55; } }
    else {
      const k = i - outerRows.length;
      const ro = outer(h);
      if (k === 0) { r = ro; y = h - f; }
      else if (k === 1) { r = ro - f * 0.35; y = h - f * 0.3; }
      else if (k === 2) { r = ro - f; y = h; }
      else if (k === 3) { r = ro - rim + f; y = h - 0.1; }
      else if (k === 4) { r = ro - rim; y = h - 0.35; ao = 0.9; }
      else if (k === 5) { y = lerp(h, 72.6, 0.5); r = lerp(ro - rim, 8.9, 0.5); ao = 0.6; }
      else {
        // Kuppel im Inneren, läuft in den Kugelhals.
        const D = [[8.9, 72.7, 0.35], [8.3, 72.75, 0.38], [6.6, 74.3, 0.62], [4.6, 75.5, 0.72], [2.7, 76.2, 0.6], [1.9, 76.6, 0.4], [0, 76.7, 0.3]];
        [r, y, ao] = D[Math.min(k - 6, 6)];
      }
    }
    return [r * Math.sin(w), y, r * Math.cos(w), ao];
  });
  const c = 81.35, rb = 3.65, by = 78.3, br = Math.sqrt(rb * rb - (c - by) ** 2);
  const ball = new Profile(3.0, 75.6).b(2.4, 76.2, 1.9, 76.6, 1.75, 77.6).l(br, by).a(0, c + rb, ballSag(br, by, 0, c + rb, c, rb));
  const pts = ball.sample(detail), open = profileOcclusion(pts);
  for (let i = 0; i < pts.length; i++) open[i] *= pts[i].y < 78.4 ? 0.65 : 1;
  mesh.lathe(pts, Math.round(detail.segments * 0.7), { open });
}

function buildKing(mesh, detail) {
  const R = 18.5;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 1.12, 9.5)
    .b(7.2, 22.5, 5.8, 36.0, 5.7, 49.4)
    .l(6.8, 49.5)
    .a(6.8, 51.1, 0.8)
    .l(6.4, 51.2)
    .b(7.2, 52.5, 9.6, 53.0, 11.1, 53.2)
    .a(10.9, 55.0, 0.9)
    .b(9.4, 55.3, 7.9, 55.8, 7.1, 56.8)
    .l(8.1, 56.9)
    .a(8.0, 58.5, 0.8)
    .l(6.4, 58.6)
    .b(6.6, 64.5, 8.2, 71.0, 10.6, 76.6)
    .l(10.1, 76.8)
    .l(10.1, 77.2)
    .l(10.9, 77.4)
    .a(10.8, 79.4, 0.7)
    .l(9.9, 79.5)
    .b(9.0, 82.0, 5.6, 83.4, 2.9, 83.9)
    .l(2.9, 84.2)
    .a(2.5, 85.9, 0.7)
    .l(0, 86.1);
  addProfile(mesh, p, detail);
  // Tatzenkreuz mit geschweiften Armen
  const s = new THREE.Shape();
  const w = 0.95, y0 = 85.4, cy = 90.5, top = 95.0 - 0.45, arm = 4.35, flare = 2.15;
  s.moveTo(-1.9, y0);
  s.lineTo(1.9, y0);
  s.quadraticCurveTo(w, 87.4, w, cy - w);
  s.quadraticCurveTo(2.6, cy - 1.15, arm, cy - flare);
  s.quadraticCurveTo(arm + 0.35, cy, arm, cy + flare);
  s.quadraticCurveTo(2.6, cy + 1.15, w, cy + w);
  s.quadraticCurveTo(1.15, cy + 2.4, flare, top - 0.3);
  s.quadraticCurveTo(0, top + 0.35, -flare, top - 0.3);
  s.quadraticCurveTo(-1.15, cy + 2.4, -w, cy + w);
  s.quadraticCurveTo(-2.6, cy + 1.15, -arm, cy + flare);
  s.quadraticCurveTo(-arm - 0.35, cy, -arm, cy - flare);
  s.quadraticCurveTo(-2.6, cy - 1.15, -w, cy - w);
  s.quadraticCurveTo(-w, 87.4, -1.9, y0);
  addExtrusion(mesh, s, 2.5, 0.42, detail, (x, y) => (y < 86.6 ? 0.6 : Math.hypot(x, y - cy) < 1.6 ? 0.9 : 1));
}

/** Extrusion mit rund gebrochenen Kanten und sauberen Normalen, zentriert in z. */
export function addExtrusion(mesh, shape, thickness, bevel, detail, open = null) {
  const seg = detail.fillet + 1;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: 0,
    bevelSegments: seg, curveSegments: detail.segments >= 80 ? 8 : 5,
  });
  g.translate(0, 0, -(thickness - 2 * bevel) / 2);
  // Flächengewichtete Normalen, an harten Kanten über den Winkel getrennt.
  const P = g.attributes.position, count = P.count;
  const buckets = new Map();
  const key = (i) => `${Math.round(P.getX(i) * 1000)},${Math.round(P.getY(i) * 1000)},${Math.round(P.getZ(i) * 1000)}`;
  const N = new Float32Array(count * 3), F = new Float32Array(count);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, i + 1); c.fromBufferAttribute(P, i + 2);
    b.sub(a); c.sub(a); b.cross(c);
    const area = b.length() || 1e-9;
    for (let k = 0; k < 3; k++) {
      N[(i + k) * 3] = b.x / area; N[(i + k) * 3 + 1] = b.y / area; N[(i + k) * 3 + 2] = b.z / area; F[i + k] = area;
      const kk = key(i + k);
      if (!buckets.has(kk)) buckets.set(kk, []);
      buckets.get(kk).push(i + k);
    }
  }
  const base = mesh.count, limit = Math.cos(50 * Math.PI / 180);
  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, z = 0;
    for (const j of buckets.get(key(i))) {
      const d = N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2];
      if (d > limit) { x += N[j * 3] * F[j]; y += N[j * 3 + 1] * F[j]; z += N[j * 3 + 2] * F[j]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    mesh.vertex(P.getX(i), P.getY(i), P.getZ(i), x / l, y / l, z / l, open ? open(P.getX(i), P.getY(i)) : 1, 0);
  }
  for (let i = 0; i < count; i += 3) mesh.tri(base + i, base + i + 1, base + i + 2);
  g.dispose();
}

/** Sockel des Springers (der Kopf kommt aus pieces-knight.js). */
export function buildKnightFoot(mesh, detail) {
  const R = 16;
  addFelt(mesh, R, detail);
  const p = footProfile(R, 0.92, 11.0).l(11.0, 13.6).b(9, 14.3, 5, 14.6, 0, 14.6);
  addProfile(mesh, p, detail);
}

const BUILDERS = { p: buildPawn, b: buildBishop, r: buildRook, q: buildQueen, k: buildKing };

export function buildTurned(type, detail) {
  const mesh = new MeshBuilder();
  BUILDERS[type](mesh, detail);
  return mesh.finish();
}
