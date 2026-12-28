// Geometrie-Werkzeuge für gedrechselte Formen. Alle Maße in Millimetern,
// erst finishGeometry() rechnet in Meter um.
import * as THREE from 'three';

const EPS = 1e-6;

/** Detailstufen je Qualität. */
export const DETAIL = {
  high: { segments: 68, angle: 17, chord: 0.05, fillet: 2, knightCell: 0.65 },
  medium: { segments: 60, angle: 18, chord: 0.08, fillet: 2, knightCell: 0.84 },
  low: { segments: 34, angle: 30, chord: 0.16, fillet: 1, knightCell: 1.2 },
};

/**
 * Drehprofil aus Geraden, Bögen und Bézierkurven in der (r, y)-Ebene.
 * Aufwärts gezeichnet liegt das Äußere rechts (positives r). Konvexe Knicke
 * bekommen automatisch eine winzige Fase, konkave bleiben scharfe Rillen.
 */
export class Profile {
  constructor(r, y) { this.cur = [r, y]; this.segs = []; }

  l(r, y) {
    const [r0, y0] = this.cur;
    const len = Math.hypot(r - r0, y - y0);
    if (len > EPS) {
      this.segs.push({ kind: 'l', len, p: (t) => [r0 + (r - r0) * t, y0 + (y - y0) * t], d: () => [(r - r0) / len, (y - y0) / len] });
      this.cur = [r, y];
    }
    return this;
  }

  /** Kreisbogen zum Punkt (r, y) mit Pfeilhöhe s; s > 0 wölbt nach außen. */
  a(r, y, s) {
    const [r0, y0] = this.cur;
    const cx = r - r0, cy = y - y0, c = Math.hypot(cx, cy);
    if (c < EPS || Math.abs(s) < 1e-4) return this.l(r, y);
    const ux = cx / c, uy = cy / c, nx = uy, ny = -ux; // nach außen
    const R = (c * c / 4 + s * s) / (2 * Math.abs(s));
    const sign = Math.sign(s);
    const half = 2 * Math.atan2(2 * Math.abs(s), c); // halber Öffnungswinkel
    const mx = r0 + cx / 2, my = y0 + cy / 2;
    const ox = mx + nx * (s - sign * R), oy = my + ny * (s - sign * R);
    const at = (t) => {
      const w = -half + 2 * half * t, sw = Math.sin(w), cw = Math.cos(w);
      return [sw, cw];
    };
    this.segs.push({
      kind: 'c', len: 2 * half * R, turn: 2 * half,
      p: (t) => { const [sw, cw] = at(t); return [ox + R * (ux * sw + sign * nx * cw), oy + R * (uy * sw + sign * ny * cw)]; },
      d: (t) => { const [sw, cw] = at(t); return [ux * cw - sign * nx * sw, uy * cw - sign * ny * sw]; },
    });
    this.cur = [r, y];
    return this;
  }

  /** Kubische Bézierkurve. */
  b(ar, ay, br, by, r, y) {
    const [r0, y0] = this.cur;
    const p = (t) => {
      const m = 1 - t, a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
      return [a * r0 + b * ar + c * br + d * r, a * y0 + b * ay + c * by + d * y];
    };
    const d = (t) => {
      const m = 1 - t;
      let x = m * m * (ar - r0) + 2 * m * t * (br - ar) + t * t * (r - br);
      let z = m * m * (ay - y0) + 2 * m * t * (by - ay) + t * t * (y - by);
      const l = Math.hypot(x, z) || 1;
      return [x / l, z / l];
    };
    let len = 0, turn = 0, prev = p(0), pd = d(0);
    for (let i = 1; i <= 24; i++) {
      const q = p(i / 24), qd = d(i / 24);
      len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      turn += Math.abs(Math.atan2(pd[0] * qd[1] - pd[1] * qd[0], pd[0] * qd[0] + pd[1] * qd[1]));
      prev = q; pd = qd;
    }
    this.segs.push({ kind: 'c', len, turn, p, d });
    this.cur = [r, y];
    return this;
  }

  /** Abtastung: Liste { r, y, nr, ny }; doppelte Punkte = harte Kante. */
  sample(detail, bevel = 0.16) {
    const out = [];
    const push = (p, d) => out.push({ r: Math.max(0, p[0]), y: p[1], nr: d[1], ny: -d[0] });
    const n = this.segs.length;
    const trims = [];
    for (let i = 0; i < n; i++) trims.push([0, 1]);
    const corner = [];
    for (let i = 0; i < n - 1; i++) {
      const A = this.segs[i], B = this.segs[i + 1];
      const da = A.d(1), db = B.d(0);
      const cross = da[0] * db[1] - da[1] * db[0];
      const ang = Math.atan2(cross, da[0] * db[0] + da[1] * db[1]);
      // Drehung gegen den Uhrzeigersinn (cross > 0) ist bei Außen=rechts konvex.
      if (ang > 0.12) {
        const w = Math.min(bevel, A.len * 0.33, B.len * 0.33);
        trims[i][1] = 1 - w / A.len;
        trims[i + 1][0] = w / B.len;
        corner[i] = 'konvex';
      } else corner[i] = Math.abs(ang) < 0.12 ? 'glatt' : 'rille';
    }
    for (let i = 0; i < n; i++) {
      const S = this.segs[i], [t0, t1] = trims[i];
      let steps = 1;
      if (S.kind === 'c') {
        const byAngle = S.turn / (detail.angle * Math.PI / 180);
        const R = S.len / Math.max(S.turn, 1e-3);
        const bySag = S.len / Math.sqrt(8 * detail.chord * Math.max(R, 0.05));
        steps = Math.max(2, Math.ceil(Math.min(byAngle, Math.max(bySag, byAngle * 0.4))));
        // Lange, flache Schwünge brauchen genug Stützstellen für eine ruhige Kontur.
        if (S.len > 6) steps = Math.max(steps, Math.ceil(S.len / (22 * detail.chord ** 0.5 / 1.6)));
      }
      const start = i > 0 && corner[i - 1] === 'glatt' ? 1 : 0;
      for (let k = start; k <= steps; k++) {
        const t = t0 + (t1 - t0) * (k / steps);
        push(S.p(t), S.d(t));
      }
      if (corner[i] === 'konvex') {
        const B = this.segs[i + 1];
        const p0 = S.p(t1), p2 = B.p(trims[i + 1][0]), c = S.p(1);
        const d0 = S.d(t1), d2 = B.d(trims[i + 1][0]);
        const m = detail.fillet;
        for (let k = 1; k < m; k++) {
          const t = k / m, u = 1 - t;
          const dx = u * d0[0] + t * d2[0], dy = u * d0[1] + t * d2[1], l = Math.hypot(dx, dy) || 1;
          push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1]], [dx / l, dy / l]);
        }
      }
    }
    return out;
  }
}

/** Umgebungsverdeckung im Profilschnitt: Strahlen in den freien Halbraum. */
export function profileOcclusion(points, reach = 9, blockers = points) {
  const RAYS = 13;
  const result = new Float32Array(points.length);
  const segs = [];
  for (let i = 1; i < blockers.length; i++) {
    const a = blockers[i - 1], b = blockers[i];
    if (Math.hypot(a.r - b.r, a.y - b.y) > 1e-4) segs.push(a.r, a.y, b.r - a.r, b.y - a.y);
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i], ox = p.r + p.nr * 0.03, oy = p.y + p.ny * 0.03;
    let open = 0, total = 0;
    for (let k = 0; k < RAYS; k++) {
      const w = ((k + 0.5) / RAYS - 0.5) * Math.PI, c = Math.cos(w), s = Math.sin(w);
      const dx = p.nr * c - p.ny * s, dy = p.ny * c + p.nr * s;
      let hit = reach;
      for (let j = 0; j < segs.length; j += 4) {
        const ex = segs[j + 2], ey = segs[j + 3], den = dx * ey - dy * ex;
        if (den < 1e-9 && den > -1e-9) continue;
        const wx = segs[j] - ox, wy = segs[j + 1] - oy;
        const t = (wx * ey - wy * ex) / den;
        if (t < 1e-3 || t >= hit) continue;
        const u = (wx * dy - wy * dx) / den;
        if (u >= -1e-4 && u <= 1.0001) hit = t;
      }
      total += c;
      open += c * Math.min(1, hit / reach) ** 0.7;
    }
    result[i] = open / total;
  }
  return result;
}

/** Sammelt indizierte Teilnetze mit Position, Normale und aSurf. */
export class MeshBuilder {
  constructor() { this.pos = []; this.nor = []; this.srf = []; this.idx = []; }
  get count() { return this.pos.length / 3; }

  vertex(x, y, z, nx, ny, nz, open = 1, felt = 0) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.srf.push(open, felt);
    return this.count - 1;
  }

  tri(a, b, c) {
    const p = this.pos, A = a * 3, B = b * 3, C = c * 3;
    const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2];
    const vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz > 1e-14) this.idx.push(a, b, c);
  }

  /** Dreht ein abgetastetes Profil um die y-Achse. */
  lathe(points, segments, { open = null, felt = 0 } = {}) {
    const base = this.count, n = points.length;
    for (let j = 0; j < segments; j++) {
      const w = (j / segments) * Math.PI * 2, c = Math.cos(w), s = Math.sin(w);
      for (let i = 0; i < n; i++) {
        const p = points[i];
        this.vertex(p.r * s, p.y, p.r * c, p.nr * s, p.ny, p.nr * c, open ? open[i] : 1, felt);
      }
    }
    for (let j = 0; j < segments; j++) {
      const a = base + j * n, b = base + ((j + 1) % segments) * n;
      for (let i = 0; i < n - 1; i++) {
        this.tri(a + i, b + i, b + i + 1);
        this.tri(a + i, b + i + 1, a + i + 1);
      }
    }
    return this;
  }

  /**
   * Regelmäßiges Gitter (Spalten umlaufend geschlossen). `at(col,row)` liefert
   * [x, y, z, open]. Normalen flächengewichtet über verschweißte Punkte, so
   * dürfen Zeilen örtlich zusammenfallen und kleine Fasen fangen das Licht.
   */
  grid(cols, rows, at, { flip = false } = {}) {
    const base = this.count;
    for (let j = 0; j < cols; j++) {
      for (let i = 0; i < rows; i++) {
        const v = at(j, i);
        this.vertex(v[0], v[1], v[2], 0, 0, 0, v[3] ?? 1, 0);
      }
    }
    const from = this.idx.length;
    for (let j = 0; j < cols; j++) {
      const a = base + j * rows, b = base + ((j + 1) % cols) * rows;
      for (let i = 0; i < rows - 1; i++) {
        if (flip) { this.tri(a + i, b + i + 1, b + i); this.tri(a + i, a + i + 1, b + i + 1); } else {
          this.tri(a + i, b + i, b + i + 1); this.tri(a + i, b + i + 1, a + i + 1);
        }
      }
    }
    this.weldNormals(base, from);
    return this;
  }

  weldNormals(vertexFrom, indexFrom) {
    const map = new Map(), p = this.pos, sum = [];
    const id = new Int32Array(this.count - vertexFrom);
    for (let v = vertexFrom; v < this.count; v++) {
      const k = `${Math.round(p[v * 3] * 500)},${Math.round(p[v * 3 + 1] * 500)},${Math.round(p[v * 3 + 2] * 500)}`;
      let g = map.get(k);
      if (g === undefined) { g = sum.length / 3; map.set(k, g); sum.push(0, 0, 0); }
      id[v - vertexFrom] = g;
    }
    for (let t = indexFrom; t < this.idx.length; t += 3) {
      const a = this.idx[t], b = this.idx[t + 1], c = this.idx[t + 2];
      const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
      const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) {
        const g = id[v - vertexFrom] * 3;
        sum[g] += nx; sum[g + 1] += ny; sum[g + 2] += nz;
      }
    }
    for (let v = vertexFrom; v < this.count; v++) {
      const g = id[v - vertexFrom] * 3, l = Math.hypot(sum[g], sum[g + 1], sum[g + 2]) || 1;
      this.nor[v * 3] = sum[g] / l; this.nor[v * 3 + 1] = sum[g + 1] / l; this.nor[v * 3 + 2] = sum[g + 2] / l;
    }
  }

  /** Übernimmt eine three.js-Geometrie (mm), optional transformiert. */
  add(geometry, { matrix = null, open = 1, felt = 0 } = {}) {
    const g = geometry, P = g.attributes.position, N = g.attributes.normal;
    const base = this.count, v = new THREE.Vector3(), n = new THREE.Vector3();
    const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i);
      if (matrix) { v.applyMatrix4(matrix); n.applyMatrix3(nm).normalize(); }
      this.vertex(v.x, v.y, v.z, n.x, n.y, n.z, typeof open === 'function' ? open(v, n) : open, felt);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) this.idx.push(base + i);
    return this;
  }

  /** Fertige BufferGeometry in Metern (scale = 1 behält Millimeter). */
  finish(scale = 0.001) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(this.pos.length);
    for (let i = 0; i < pos.length; i++) pos[i] = this.pos[i] * scale;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(this.srf), 2));
    g.setIndex(new THREE.BufferAttribute(this.count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
