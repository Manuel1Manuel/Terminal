// Geometrie-Werkzeuge: Rohteile werden je Material zu einer einzigen Geometrie verschmolzen.
import * as THREE from 'three';

export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();

export class Batch {
  constructor(name, opts = {}) { this.name = name; this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.occluder = opts.occluder !== false; }
  add(g, m, tint = 1, uvOff) {
    const b = this.p.length / 3, r = Array.isArray(tint) ? tint : [tint, tint, tint], ou = uvOff ? uvOff[0] : 0, ov = uvOff ? uvOff[1] : 0;
    if (m) _nm.getNormalMatrix(m);
    const flip = m && m.determinant() < 0;
    for (let k = 0; k < g.p.length; k += 3) {
      _v.set(g.p[k], g.p[k + 1], g.p[k + 2]); _n.set(g.n[k], g.n[k + 1], g.n[k + 2]);
      if (m) { _v.applyMatrix4(m); _n.applyMatrix3(_nm).normalize(); }
      this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z); this.c.push(r[0], r[1], r[2]);
    }
    for (let k = 0; k < g.t.length; k += 2) this.t.push(g.t[k] + ou, g.t[k + 1] + ov);
    for (let k = 0; k < g.i.length; k += 3) flip ? this.i.push(g.i[k] + b, g.i[k + 2] + b, g.i[k + 1] + b) : this.i.push(g.i[k] + b, g.i[k + 1] + b, g.i[k + 2] + b);
    return this;
  }
  get count() { return this.p.length / 3; }
  // Umlaufsinn an die Punktnormalen angleichen.
  orient() {
    const { p, n, i } = this;
    for (let k = 0; k < i.length; k += 3) {
      const a = i[k] * 3, b = i[k + 1] * 3, c = i[k + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      if ((uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]) < 0) { i[k + 1] = c / 3; i[k + 2] = b / 3; }
    }
  }
  build(idBase) {
    this.orient();
    const g = new THREE.BufferGeometry(), ids = new Float32Array(this.count); for (let k = 0; k < ids.length; k++) ids[k] = idBase + k;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('bakeId', new THREE.BufferAttribute(ids, 1)); g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}

const G = () => ({ p: [], n: [], t: [], i: [] });
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
export function at(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}
export const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);

function axisStops(len, b, cell) { const h = len / 2, inner = len - 2 * b, k = Math.max(1, Math.round(inner / cell)), s = [-h]; for (let j = 0; j <= k; j++) s.push(-h + b + inner * j / k); s.push(h); return s; }

// Quader mit gerundeten Kanten; Maserung (u) entlang grain ('x','y','z'; Vorgabe: längste Achse).
export function rbox(w, h, d, b = .003, cell = .1, grain) {
  const g = G(), L = [w, h, d], H = [w / 2, h / 2, d / 2]; b = Math.min(b, w * .49, h * .49, d * .49);
  const gr = grain ? 'xyz'.indexOf(grain) : (w >= h && w >= d ? 0 : h >= d ? 1 : 2);
  const st = L.map(l => axisStops(l, b, cell));
  for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3, A = st[u], B = st[v], base = g.p.length / 3;
    for (const bv of B) for (const au of A) {
      const q = [0, 0, 0]; q[ax] = s * H[ax]; q[u] = au; q[v] = bv;
      const c = q.map((x, k) => Math.max(-H[k] + b, Math.min(H[k] - b, x))); let dx = q.map((x, k) => x - c[k]); const l = Math.hypot(...dx) || 1; dx = dx.map(x => x / l);
      g.p.push(c[0] + dx[0] * b, c[1] + dx[1] * b, c[2] + dx[2] * b); g.n.push(...dx);
      if (ax === gr) g.t.push(q[u] * .15 + s, q[v]); else { const o = u === gr ? v : u; g.t.push(q[gr], q[o] + (ax * .37 + s * .21) * L[ax]); }
    }
    const W = A.length; for (let y = 0; y < B.length - 1; y++) for (let x = 0; x < W - 1; x++) { const a = base + y * W + x; s > 0 ? g.i.push(a, a + 1, a + W + 1, a, a + W + 1, a + W) : g.i.push(a, a + W + 1, a + 1, a, a + W, a + W + 1); }
  }
  return g;
}

// Ebenes Gitter: Ursprung o, Kanten U und V (Vektoren), Normale U x V; uv in Metern.
export function grid(o, U, V, cell = .1, uv0 = [0, 0], uvRot = false) {
  const g = G(), lu = Math.hypot(...U), lv = Math.hypot(...V), nu = Math.max(1, Math.round(lu / cell)), nv = Math.max(1, Math.round(lv / cell));
  const n = [U[1] * V[2] - U[2] * V[1], U[2] * V[0] - U[0] * V[2], U[0] * V[1] - U[1] * V[0]], l = Math.hypot(...n);
  for (let y = 0; y <= nv; y++) for (let x = 0; x <= nu; x++) { const a = x / nu, b = y / nv; g.p.push(o[0] + U[0] * a + V[0] * b, o[1] + U[1] * a + V[1] * b, o[2] + U[2] * a + V[2] * b); g.n.push(n[0] / l, n[1] / l, n[2] / l); uvRot ? g.t.push(uv0[0] + b * lv, uv0[1] + a * lu) : g.t.push(uv0[0] + a * lu, uv0[1] + b * lv); }
  const W = nu + 1; for (let y = 0; y < nv; y++) for (let x = 0; x < nu; x++) { const a = y * W + x; g.i.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  return g;
}

// Drehkörper: Profil [[r,y],...] von unten nach oben (Außenseite). Knicke über ~40 Grad bleiben scharf.
export function lathe(prof, seg = 24, crease = .75) {
  const g = G(), P = prof, dirs = []; for (let k = 0; k < P.length - 1; k++) { const dx = P[k + 1][0] - P[k][0], dy = P[k + 1][1] - P[k][1], l = Math.hypot(dx, dy) || 1; dirs.push([dy / l, -dx / l]); }
  const rows = []; let len = 0;
  for (let k = 0; k < P.length; k++) { if (k) len += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]); const a = dirs[k - 1], b = dirs[k];
    if (a && b && a[0] * b[0] + a[1] * b[1] < crease) { rows.push([P[k], a, len, true]); rows.push([P[k], b, len, false]); } else { const n = a && b ? [a[0] + b[0], a[1] + b[1]] : (a || b), l = Math.hypot(...n) || 1; rows.push([P[k], [n[0] / l, n[1] / l], len, false]); } }
  for (const [q, n, l] of rows) for (let s = 0; s <= seg; s++) { const a = s / seg * Math.PI * 2, c = Math.cos(a), i = Math.sin(a); g.p.push(q[0] * c, q[1], q[0] * i); g.n.push(n[0] * c, n[1], n[0] * i); g.t.push(l, s / seg * Math.max(.12, 2 * Math.PI * q[0])); }
  const W = seg + 1; for (let r = 0; r < rows.length - 1; r++) { if (rows[r][3]) continue; for (let s = 0; s < seg; s++) { const a = r * W + s; g.i.push(a, a + W, a + W + 1, a, a + W + 1, a + 1); } }
  return g;
}
// Weiche Interpolation eines Profils (Catmull-Rom), Punkte mit drittem Eintrag 1 bleiben Ecken.
export function smooth(pts, sub = 4) {
  const out = []; for (let k = 0; k < pts.length - 1; k++) { const a = pts[k], b = pts[k + 1], p = a[2] ? a : pts[Math.max(0, k - 1)], q = b[2] ? b : pts[Math.min(pts.length - 1, k + 2)];
    for (let j = 0; j < sub; j++) { const t = j / sub, t2 = t * t, t3 = t2 * t; out.push([0, 1].map(c => .5 * (2 * a[c] + (b[c] - p[c]) * t + (2 * p[c] - 5 * a[c] + 4 * b[c] - q[c]) * t2 + (3 * a[c] - p[c] - 3 * b[c] + q[c]) * t3))); } }
  out.push(pts[pts.length - 1].slice(0, 2)); return out.map(q => [Math.max(0, q[0]), q[1]]);
}

// Abgerundeter Querschnitt entlang eines Pfades. at(t) -> {p:[x,y,z], w, h}; Breite w in Richtung side, Höhe h senkrecht dazu.
export function sweep(path, side = [1, 0, 0], seg = 12, power = 4) {
  const g = G(), n = path.length, S = new THREE.Vector3(...side); let len = 0; const T = new THREE.Vector3(), N = new THREE.Vector3(), X = new THREE.Vector3();
  for (let k = 0; k < n; k++) { const a = path[Math.max(0, k - 1)].p, b = path[Math.min(n - 1, k + 1)].p, c = path[k]; T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(); N.crossVectors(T, S).normalize(); X.crossVectors(N, T).normalize(); if (k) len += Math.hypot(...c.p.map((x, j) => x - path[k - 1].p[j]));
    for (let s = 0; s <= seg; s++) { const f = s / seg * Math.PI * 2, co = Math.cos(f), si = Math.sin(f), e = 2 / power, x = Math.sign(co) * Math.abs(co) ** e * c.w / 2, y = Math.sign(si) * Math.abs(si) ** e * c.h / 2; let nx = Math.sign(co) * Math.abs(co) ** (2 - e) / c.w, ny = Math.sign(si) * Math.abs(si) ** (2 - e) / c.h; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      g.p.push(c.p[0] + X.x * x + N.x * y, c.p[1] + X.y * x + N.y * y, c.p[2] + X.z * x + N.z * y); g.n.push(X.x * nx + N.x * ny, X.y * nx + N.y * ny, X.z * nx + N.z * ny); g.t.push(len, s / seg * 2 * (c.w + c.h)); } }
  const W = seg + 1; for (let r = 0; r < n - 1; r++) for (let s = 0; s < seg; s++) { const a = r * W + s; g.i.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  for (const e of [0, n - 1]) { const c = path[e], b = g.p.length / 3, o = path[e ? n - 2 : 1].p, d = new THREE.Vector3(c.p[0] - o[0], c.p[1] - o[1], c.p[2] - o[2]).normalize(); g.p.push(...c.p); g.n.push(d.x, d.y, d.z); g.t.push(0, 0); for (let s = 0; s <= seg; s++) { const a = (e * W + s) * 3; g.p.push(g.p[a], g.p[a + 1], g.p[a + 2]); g.n.push(d.x, d.y, d.z); g.t.push(.01 * Math.cos(s), .01 * Math.sin(s)); } for (let s = 0; s < seg; s++) e ? g.i.push(b, b + 1 + s, b + 2 + s) : g.i.push(b, b + 2 + s, b + 1 + s); }
  return g;
}

// Leistenprofil [[aus, hoch],...] von a nach b; out = Richtung weg von der Wand; Gehrung ma/mb (+1 Innenecke, -1 Außenecke, 0 gerade).
export function run(prof, a, b, out, up = [0, 1, 0], ma = 0, mb = 0, cell = .12) {
  const g = G(), A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), L = D.length(); D.normalize(); const O = new THREE.Vector3(...out), U = new THREE.Vector3(...up);
  const ns = Math.max(1, Math.round(L / cell)); let v = 0; const flip = new THREE.Vector3().crossVectors(D, U).dot(O) < 0;
  for (let k = 0; k < prof.length - 1; k++) { const p = prof[k], q = prof[k + 1], du = q[0] - p[0], dv = q[1] - p[1], l = Math.hypot(du, dv); if (l < 1e-6) continue; const nx = dv / l, ny = -du / l, base = g.p.length / 3;
    const soft = (j, s) => { const r = prof[j - 1], c = prof[j], w = prof[j + 1]; if (!r || !w) return [nx, ny]; const a1 = [c[1] - r[1], -(c[0] - r[0])], b1 = [w[1] - c[1], -(w[0] - c[0])], la = Math.hypot(...a1) || 1, lb = Math.hypot(...b1) || 1; if ((a1[0] * b1[0] + a1[1] * b1[1]) / la / lb < .8) return [nx, ny]; const m = [a1[0] / la + b1[0] / lb, a1[1] / la + b1[1] / lb], lm = Math.hypot(...m); return [m[0] / lm, m[1] / lm]; };
    [[p, soft(k), v], [q, soft(k + 1), v + l]].forEach(([c, n, vv]) => { for (let s = 0; s <= ns; s++) { const x0 = ma * c[0], x1 = L - mb * c[0], x = x0 + (x1 - x0) * s / ns; g.p.push(A.x + D.x * x + O.x * c[0] + U.x * c[1], A.y + D.y * x + O.y * c[0] + U.y * c[1], A.z + D.z * x + O.z * c[0] + U.z * c[1]); g.n.push(O.x * n[0] + U.x * n[1], O.y * n[0] + U.y * n[1], O.z * n[0] + U.z * n[1]); g.t.push(x, vv); } });
    const W = ns + 1; for (let s = 0; s < ns; s++) { const e = base + s; flip ? g.i.push(e, e + W + 1, e + 1, e, e + W, e + W + 1) : g.i.push(e, e + 1, e + W + 1, e, e + W + 1, e + W); } v += l; }
  return g;
}

// Tischplatte: abgerundetes Rechteck mit Kantenprofil [[einzug, y],...] und konzentrisch unterteilter Oberseite.
export function slab(w, d, rad, prof, cell = .03, uvOrigin = [w / 2, d / 2]) {
  const g = G(), per = []; const nx = Math.round(w / cell), nz = Math.round(d / cell), nc = 8;
  const hw = w / 2 - rad, hd = d / 2 - rad, push = (cx, cz, dx, dz) => per.push([cx, cz, dx, dz]);
  for (let k = 0; k <= nx; k++) push(-hw + 2 * hw * k / nx, -hd, 0, -1); for (let k = 1; k < nc; k++) { const a = k / nc * Math.PI / 2; push(hw, -hd, Math.sin(a), -Math.cos(a)); }
  for (let k = 0; k <= nz; k++) push(hw, -hd + 2 * hd * k / nz, 1, 0); for (let k = 1; k < nc; k++) { const a = k / nc * Math.PI / 2; push(hw, hd, Math.cos(a), Math.sin(a)); }
  for (let k = 0; k <= nx; k++) push(hw - 2 * hw * k / nx, hd, 0, 1); for (let k = 1; k < nc; k++) { const a = k / nc * Math.PI / 2; push(-hw, hd, -Math.sin(a), Math.cos(a)); }
  for (let k = 0; k <= nz; k++) push(-hw, hd - 2 * hd * k / nz, -1, 0); for (let k = 1; k <= nc; k++) { const a = k / nc * Math.PI / 2; push(-hw, -hd, -Math.cos(a), -Math.sin(a)); }
  const last = prof[prof.length - 1], rings = prof.map(q => [q[0], q[1], null]); const lim = Math.min(w, d) / 2; for (let s = last[0] + cell; s < lim; s += cell) rings.push([s, last[1], 1]); rings.push([lim - 1e-4, last[1], 1]);
  const M = per.length;
  rings.forEach((r, k) => { let nr = 0, ny = 1; if (!r[2]) { const a = rings[Math.max(0, k - 1)], b = rings[Math.min(rings.length - 1, k + 1)], du = -(b[0] - a[0]), dy = b[1] - a[1], l = Math.hypot(du, dy) || 1; nr = dy / l; ny = -du / l; if (k === prof.length - 1) { nr = 0; ny = 1; } }
    for (const [cx, cz, dx, dz] of per) { const rr = rad - r[0]; let x = cx + dx * rr, z = cz + dz * rr; if (rr < 0) { const lx = w / 2 - r[0], lz = d / 2 - r[0]; x = Math.max(-lx, Math.min(lx, cx + dx * Math.max(0, rr))); z = Math.max(-lz, Math.min(lz, cz + dz * Math.max(0, rr))); if (dx === 1 || dx === -1) x = dx * lx; if (dz === 1 || dz === -1) z = dz * lz; } g.p.push(x, r[1], z); g.n.push(dx * nr, ny, dz * nr); g.t.push(x + uvOrigin[0], z + uvOrigin[1] + (r[2] ? 0 : (last[1] - r[1]) * dz)); } });
  for (let k = 0; k < rings.length - 1; k++) for (let s = 0; s < M; s++) { const a = k * M + s, b = k * M + (s + 1) % M; g.i.push(a, a + M, b, b, a + M, b + M); }
  return g;
}

// Parametrische Fläche mit numerischen Normalen: f(u,v) -> [x,y,z]
export function surface(f, nu, nv, su = 1, sv = 1, flip = false) {
  const g = G(), e = 1e-3; for (let y = 0; y <= nv; y++) for (let x = 0; x <= nu; x++) { const u = x / nu, v = y / nv, p = f(u, v), a = f(u + e, v), a0 = f(u - e, v), b = f(u, v + e), b0 = f(u, v - e); const A = [0, 1, 2].map(k => a[k] - a0[k]), B = [0, 1, 2].map(k => b[k] - b0[k]); let n = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]]; const l = (Math.hypot(...n) || 1) * (flip ? -1 : 1); g.p.push(...p); g.n.push(n[0] / l, n[1] / l, n[2] / l); g.t.push(u * su, v * sv); }
  const W = nu + 1; for (let y = 0; y < nv; y++) for (let x = 0; x < nu; x++) { const a = y * W + x; flip ? g.i.push(a, a + W + 1, a + 1, a, a + W, a + W + 1) : g.i.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  return g;
}
