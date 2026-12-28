// Einfache, stabile Starrkörperphysik für lose Figuren: drehsymmetrische Körper aus Ringen (gegen Flächen)
// und Kugeln (gegeneinander), sequentielle Impulse mit festem Teilschritt.
import * as THREE from 'three';
import { clamp, BODEN_Y, TISCH_X, TISCH_Z, TISCH_Y, BRETT_HALB } from './stage-math.js';

const G = 9.81, H = 1 / 240, ITER = 8, MAXK = 512;
// Ringe entlang der Achse: Höhe (Anteil), Radius (Anteil)
const RINGE = [[0, 1], [0.16, 0.92], [0.34, 0.56], [0.58, 0.48], [0.8, 0.62], [1, 0.2]];
const KUGELN = [[0.17, 0.92], [0.42, 0.52], [0.64, 0.5], [0.86, 0.56]];
const RAND_N = 10;

class Kontakt {
  constructor() {
    this.a = null; this.b = null;
    this.r = new THREE.Vector3(); this.rb = new THREE.Vector3(); this.n = new THREE.Vector3(); this.j = new THREE.Vector3();
    this.p = 0; this.kn = 1; this.kt = 1; this.soll = 0; this.mu = 0.4;
  }
}

export class Koerper {
  constructor(piece) {
    this.piece = piece;
    this.hoehe = piece.height; this.radius = piece.radius;
    this.hs = this.hoehe * 0.33;                                // beschwerter Fuß
    this.pos = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.w = new THREE.Vector3();
    this.achse = new THREE.Vector3(0, 1, 0);
    const m = 0.02 + 700 * this.radius * this.radius * this.hoehe * 0.9;
    this.im = 1 / m;
    this.ia = 1 / (0.36 * m * this.radius * this.radius);
    this.it = 1 / (m * (0.2 * this.radius * this.radius + this.hoehe * this.hoehe / 13));
    this.wach = true; this.ruhe = 0; this.energie = 0.01; this.gehalten = false; this.ziel = new THREE.Vector3(); this.kontakt = false; this.klang = 0; this.schleif = 0;
    this.ersterStoss = true; this.kugelR = Math.max(this.hoehe * 0.7, this.radius * 1.2);
  }
  vonFigur() {
    const n = this.piece.node;
    this.q.copy(n.quaternion); this.achse.set(0, 1, 0).applyQuaternion(this.q);
    this.pos.copy(n.position).addScaledVector(this.achse, this.hs);
  }
  zuFigur() {
    const n = this.piece.node;
    n.quaternion.copy(this.q); n.position.copy(this.pos).addScaledVector(this.achse, -this.hs);
  }
}

const _n = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _v = new THREE.Vector3(), _j = new THREE.Vector3(), _x = new THREE.Vector3(), _q = new THREE.Quaternion();
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _s = new THREE.Vector3(), _t = new THREE.Vector3(), OBEN = new THREE.Vector3(0, 1, 0);

/** out = I^-1 * v für einen drehsymmetrischen Körper */
function traegheit(k, v, out) {
  const a = k.achse, l = a.dot(v);
  return out.copy(v).multiplyScalar(k.it).addScaledVector(a, l * (k.ia - k.it));
}

export class Physik {
  /** figuren: iterierbare Menge aller Figuren {node,height,radius}; beiStoss(koerper, staerke) beim Aufprall, beiSchleifen(koerper, staerke) beim Rutschen */
  constructor({ figuren, beiStoss, beiSchleifen }) {
    this.figuren = figuren; this.beiStoss = beiStoss; this.beiSchleifen = beiSchleifen;
    this.koerper = [];
    this.boxen = [];
    this.kontakte = Array.from({ length: MAXK }, () => new Kontakt()); this.zahl = 0;
    this.rest = 0; this.kaefig = null;
  }

  setUmgebung(colliders, kaefig, uhrBox) {
    const B = (x0, y0, z0, x1, y1, z1, mu = 0.42, e = 0.32) => ({ min: new THREE.Vector3(x0, y0, z0), max: new THREE.Vector3(x1, y1, z1), mu, e });
    this.boxen = [
      B(-TISCH_X, TISCH_Y - 0.035, -TISCH_Z, TISCH_X, TISCH_Y, TISCH_Z),
      B(-BRETT_HALB, TISCH_Y, -BRETT_HALB, BRETT_HALB, 0, BRETT_HALB),
      B(-30, BODEN_Y - 2, -30, 30, BODEN_Y, 30, 0.5, 0.28),
    ];
    if (uhrBox) this.boxen.push(B(uhrBox.min.x, uhrBox.min.y, uhrBox.min.z, uhrBox.max.x, uhrBox.max.y, uhrBox.max.z));
    for (const c of colliders) {
      if (c.min.x < 0.05 && c.max.x > -0.05 && c.min.z < 0.05 && c.max.z > -0.05) continue;      // Tisch: oben genauer beschrieben
      if (c.max.x - c.min.x > 20 && c.max.z - c.min.z > 20) continue;
      this.boxen.push(B(c.min.x, c.min.y, c.min.z, c.max.x, c.max.y, c.max.z, 0.4, 0.3));
    }
    this.kaefig = kaefig;
    for (const k of this.koerper) this.wecke(k);
  }

  neu(piece) {
    const k = new Koerper(piece); k.vonFigur(); this.koerper.push(k); piece.koerper = k; return k;
  }
  entferne(piece) {
    const i = this.koerper.indexOf(piece.koerper); if (i >= 0) this.koerper.splice(i, 1);
    piece.koerper = null;
    for (const k of this.koerper) this.wecke(k);
  }
  wecke(k) { if (!k.wach) k.energie = 0.01; k.wach = true; k.ruhe = 0; }
  weckeNahe(x, z, r) { for (const k of this.koerper) if (Math.hypot(k.pos.x - x, k.pos.z - z) < r) this.wecke(k); }
  get aktiv() { for (const k of this.koerper) if (k.wach || k.gehalten) return true; return false; }

  /** Rückgabe true, wenn sich etwas bewegt hat. */
  schritt(dt) {
    if (!this.aktiv) { this.rest = 0; return false; }
    this.rest = Math.min(this.rest + dt, 0.05);
    while (this.rest >= H) { this.rest -= H; this._teil(); }
    for (const k of this.koerper) if (k.wach || k.gehalten) k.zuFigur();
    return true;
  }

  _teil() {
    for (const k of this.koerper) {
      if (!k.wach && !k.gehalten) continue;
      k.kontakt = false; if (k.klang > 0) k.klang -= H; if (k.schleif > 0) k.schleif -= H;
      if (k.gehalten) {
        // Geführt: weich zur Hand ziehen, Figur richtet sich auf
        _d.subVectors(k.ziel, k.pos);
        const l = _d.length(), vmax = 7;
        _d.multiplyScalar(Math.min(26, vmax / Math.max(l, 1e-4)));
        k.v.lerp(_d, 0.16);
        _x.crossVectors(k.achse, OBEN).multiplyScalar(7);
        k.w.lerp(_x, 0.08);
      } else {
        k.v.y -= G * H;
        k.v.multiplyScalar(1 - 0.12 * H); k.w.multiplyScalar(1 - 0.5 * H);
      }
      const w = k.w.length(); if (w > 45) k.w.multiplyScalar(45 / w);
    }
    this.zahl = 0;
    for (let i = 0; i < this.koerper.length; i++) {
      const k = this.koerper[i];
      if (!k.wach && !k.gehalten) continue;
      this._gegenBoxen(k);
      for (const f of this.figuren) if (f !== k.piece && !f.koerper && !f.wartet && !f.gezogen) this._gegenFigur(k, null, f);
      for (let j = 0; j < this.koerper.length; j++) {
        const o = this.koerper[j];
        if (o === k || ((o.wach || o.gehalten) && j < i)) continue;
        this._gegenFigur(k, o, o.piece);
      }
    }
    for (let i = 0; i < this.zahl; i++) this._vorbereiten(this.kontakte[i]);
    for (let n = 0; n < ITER; n++) for (let i = 0; i < this.zahl; i++) this._loese(this.kontakte[i]);
    for (const k of this.koerper) {
      if (!k.wach && !k.gehalten) continue;
      k.pos.addScaledVector(k.v, H);
      const w = k.w.length();
      if (w > 1e-6) { _q.setFromAxisAngle(_x.copy(k.w).multiplyScalar(1 / w), w * H); k.q.premultiply(_q).normalize(); k.achse.set(0, 1, 0).applyQuaternion(k.q); }
      if (k.kontakt && !k.gehalten) {
        // Rollreibung: Filzfuß und unrunde Form bremsen spürbar
        const b = 1 - (1.4 + 0.5 / (0.25 + w)) * H; k.w.multiplyScalar(Math.max(0, b));
        const glatt = Math.hypot(k.v.x, k.v.z);
        if (glatt > 0.28 && k.achse.y > 0.97 && Math.abs(k.v.y) < 0.05) { if (k.schleif <= 0) this.beiSchleifen?.(k, clamp(glatt / 1.6, 0.1, 1)); k.schleif = 0.3; }
      }
      // Einschlafen nach geglätteter Bewegungsenergie: kurzes Abheben beim Ausschaukeln zählt noch als Ruhe
      k.energie += (k.v.lengthSq() + w * w * 0.0004 - k.energie) * H * 4;
      if (k.gehalten) k.energie = 1;
      else if (k.energie < 0.0007) {
        const steht = Math.abs(k.achse.y); k.ruhe += H;
        if (k.ruhe > (steht > 0.9995 || steht < 0.3 ? 0.35 : 2)) { k.wach = false; k.v.set(0, 0, 0); k.w.set(0, 0, 0); }
      } else k.ruhe = 0;
      const f = this.kaefig;
      if (f) {
        // Letzte Sicherung: nie aus dem Raum
        for (let a = 0; a < 3; a++) {
          const c = a === 0 ? 'x' : a === 1 ? 'y' : 'z', r = a === 1 ? 0.002 : k.radius;
          if (k.pos[c] < f.min[c] + r) { k.pos[c] = f.min[c] + r; if (k.v[c] < 0) k.v[c] *= -0.3; }
          if (k.pos[c] > f.max[c] - r) { k.pos[c] = f.max[c] - r; if (k.v[c] > 0) k.v[c] *= -0.3; }
        }
      }
      if (!Number.isFinite(k.pos.x + k.pos.y + k.pos.z + k.q.x + k.q.w)) { k.pos.set(0.4, 0.2, 0.3); k.q.identity(); k.achse.set(0, 1, 0); k.v.set(0, 0, 0); k.w.set(0, 0, 0); }
    }
  }

  _neuKontakt(a, b, punkt, n, tiefe, mu, e) {
    if (this.zahl >= MAXK) return;
    const k = this.kontakte[this.zahl++];
    k.a = a; k.b = b; k.n.copy(n); k.r.subVectors(punkt, a.pos); if (b) k.rb.subVectors(punkt, b.pos);
    k.tiefe = tiefe; k.mu = mu; k.e = e; k.p = 0; k.j.set(0, 0, 0);
    a.kontakt = true;
    if (b) b.kontakt = true;
  }

  _gegenBoxen(k) {
    for (const b of this.boxen) {
      const r = k.kugelR;
      if (k.pos.x + r < b.min.x || k.pos.x - r > b.max.x || k.pos.y + r < b.min.y || k.pos.y - r > b.max.y || k.pos.z + r < b.min.z || k.pos.z - r > b.max.z) continue;
      // Seite wählen, auf der der Schwerpunkt liegt (größter Abstand nach außen)
      let best = -Infinity, sx = 0, sy = 0, sz = 0;
      const pruef = (d, x, y, z) => { if (d > best) { best = d; sx = x; sy = y; sz = z; } };
      pruef(k.pos.y - b.max.y + 0.001, 0, 1, 0); pruef(b.min.y - k.pos.y, 0, -1, 0);
      pruef(k.pos.x - b.max.x, 1, 0, 0); pruef(b.min.x - k.pos.x, -1, 0, 0);
      pruef(k.pos.z - b.max.z, 0, 0, 1); pruef(b.min.z - k.pos.z, 0, 0, -1);
      _n.set(sx, sy, sz);
      const c = _n.dot(k.achse);
      const ebene = sx > 0 ? b.max.x : sx < 0 ? -b.min.x : sy > 0 ? b.max.y : sy < 0 ? -b.min.y : sz > 0 ? b.max.z : -b.min.z;
      const steht = Math.abs(c) > 0.995;
      for (let i = 0; i < RINGE.length; i++) {
        const h = RINGE[i][0] * k.hoehe - k.hs, rad = RINGE[i][1] * k.radius;
        if (steht && i > 0 && i < RINGE.length - 1) continue;
        _s.copy(k.pos).addScaledVector(k.achse, h);
        if (_s.dot(_n) - rad > ebene) continue;
        const rand = (i === 0 || i === RINGE.length - 1) && Math.abs(c) > 0.9;
        if (rand) {
          // Fläche steht fast eben auf: fester Punktekranz trägt stabil
          _e1.set(1, 0, 0); if (Math.abs(k.achse.x) > 0.8) _e1.set(0, 0, 1);
          _e2.crossVectors(k.achse, _e1).normalize(); _e1.crossVectors(_e2, k.achse);
          for (let a = 0; a < RAND_N; a++) {
            const w = a / RAND_N * Math.PI * 2;
            _p.copy(_s).addScaledVector(_e1, Math.cos(w) * rad).addScaledVector(_e2, Math.sin(w) * rad);
            this._punkt(k, b, _p, _n, ebene);
          }
        } else {
          _d.copy(k.achse).multiplyScalar(c).sub(_n);
          const l = _d.length();
          _p.copy(_s); if (l > 1e-4) _p.addScaledVector(_d, rad / l);
          this._punkt(k, b, _p, _n, ebene);
        }
      }
    }
  }

  _punkt(k, b, p, n, ebene) {
    const t = ebene - p.dot(n);
    if (t <= -0.0002) return;
    const e = 0.0005;
    if ((n.x === 0 && (p.x < b.min.x - e || p.x > b.max.x + e)) || (n.y === 0 && (p.y < b.min.y - e || p.y > b.max.y + e)) || (n.z === 0 && (p.z < b.min.z - e || p.z > b.max.z + e))) return;
    this._neuKontakt(k, null, p, n, t, b.mu, b.e);
  }

  /** Körper k gegen Figur f; o = deren Körper oder null (steht fest). */
  _gegenFigur(k, o, f) {
    const hf = f.height, rf = f.radius;
    if (o) _t.copy(o.pos).addScaledVector(o.achse, -o.hs); else { _t.copy(f.node.position); if (_t.y > 0.4) return; }
    const grob = k.kugelR + Math.max(hf, rf) + 0.01;
    if (_t.distanceToSquared(k.pos) > grob * grob) return;
    const ax = o ? o.achse : OBEN;
    for (let i = 0; i < KUGELN.length; i++) {
      _s.copy(k.pos).addScaledVector(k.achse, KUGELN[i][0] * k.hoehe - k.hs);
      const ri = KUGELN[i][1] * k.radius;
      for (let j = 0; j < KUGELN.length; j++) {
        _p.copy(_t).addScaledVector(ax, KUGELN[j][0] * hf);
        const rj = KUGELN[j][1] * rf;
        _n.subVectors(_s, _p);
        const l = _n.length(), t = ri + rj - l;
        if (t <= 0) continue;
        if (l < 1e-5) _n.set(1, 0, 0); else _n.multiplyScalar(1 / l);
        _p.addScaledVector(_n, rj - t * 0.5);
        this._neuKontakt(k, o, _p, _n, t, 0.3, 0.35);
      }
    }
  }

  _tempo(c, out) {
    _x.crossVectors(c.a.w, c.r); out.copy(c.a.v).add(_x);
    if (c.b) { _x.crossVectors(c.b.w, c.rb); out.sub(c.b.v).sub(_x); }
    return out;
  }

  _masse(c, d) {
    _x.crossVectors(c.r, d); traegheit(c.a, _x, _e1); let k = c.a.im + _x.dot(_e1);
    if (c.b && (c.b.wach || c.b.gehalten)) { _x.crossVectors(c.rb, d); traegheit(c.b, _x, _e1); k += c.b.im + _x.dot(_e1); }
    return k;
  }

  _vorbereiten(c) {
    this._tempo(c, _v);
    const vn = _v.dot(c.n);
    if (c.b && !c.b.wach && vn < -0.06) this.wecke(c.b);
    c.kn = this._masse(c, c.n);
    _d.copy(_v).addScaledVector(c.n, -vn);
    const l = _d.length(); if (l > 1e-5) _d.multiplyScalar(1 / l); else { _d.set(c.n.y, c.n.z, c.n.x).cross(c.n).normalize(); }
    c.kt = this._masse(c, _d);
    c.soll = Math.max(vn < -0.12 ? -c.e * vn : 0, Math.min(0.35, Math.max(0, c.tiefe - 0.0003) * 45));
    if (vn < -0.16 && c.a.klang <= 0) {
      c.a.klang = 0.07; this.beiStoss(c.a, clamp(-vn / 2.6, 0.04, 1)); c.a.ersterStoss = false;
    }
  }

  _stoss(c, j) {
    c.a.v.addScaledVector(j, c.a.im); _x.crossVectors(c.r, j); traegheit(c.a, _x, _e1); c.a.w.add(_e1);
    if (c.b && (c.b.wach || c.b.gehalten)) { c.b.v.addScaledVector(j, -c.b.im); _x.crossVectors(c.rb, j); traegheit(c.b, _x, _e1); c.b.w.sub(_e1); }
  }

  _loese(c) {
    this._tempo(c, _v);
    const vn = _v.dot(c.n);
    const p = Math.max(0, c.p + (c.soll - vn) / c.kn), dp = p - c.p; c.p = p;
    if (dp !== 0) this._stoss(c, _j.copy(c.n).multiplyScalar(dp));
    this._tempo(c, _v);
    _d.copy(_v).addScaledVector(c.n, -_v.dot(c.n)).multiplyScalar(-1 / c.kt);
    _j.copy(c.j).add(_d);
    const max = c.mu * c.p, l = _j.length();
    if (l > max) _j.multiplyScalar(l > 0 ? max / l : 0);
    _d.subVectors(_j, c.j); c.j.copy(_j);
    this._stoss(c, _d);
  }
}
