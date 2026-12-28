// Kameraführung: Sitzplatz (Kreisbahn um das Brett), Draufsicht und freies Gehen im Raum.
import * as THREE from 'three';
import { Feder, clamp, lerp, smoother, BODEN_Y, TISCH_X, TISCH_Z, TISCH_Y, BRETT_HALB } from './stage-math.js';

const GRAD = Math.PI / 180;
const AUGE = 1.7;
const KOERPER = 0.24;
const TEMPO = 5;

// Punkte, die immer im Bild bleiben sollen: Brettecken und Köpfe der Randfiguren
const RAHMEN = [
  [-BRETT_HALB, 0, -BRETT_HALB], [BRETT_HALB, 0, -BRETT_HALB], [-BRETT_HALB, 0, BRETT_HALB], [BRETT_HALB, 0, BRETT_HALB],
  [-0.2, 0.09, -0.2], [0.2, 0.09, -0.2], [-0.2, 0.09, 0.2], [0.2, 0.09, 0.2],
];

export class Kamerafuehrung {
  constructor(camera) {
    this.camera = camera;
    this.modus = 'sitz';
    this.farbe = 'w';
    this.breite = 1; this.hoehe = 1;
    this.rand = { left: 0, right: 0, top: 0, bottom: 0 };
    this.colliders = [];
    this.kaefig = new THREE.Box3(new THREE.Vector3(-2.85, BODEN_Y, -3.35), new THREE.Vector3(2.85, BODEN_Y + 2.9, 3.35));
    this.maxHoehe = 1.9;

    // Schwenk um den Tisch bei Seitenwechsel
    this.basis = 0; this._basisVon = 0; this._basisNach = 0; this._schwenk = 1; this._schwenkDauer = 1.6;
    this.dreh = new Feder(0, 0.16);
    this.neig = new Feder(42 * GRAD, 0.2);
    this.abst = new Feder(1, 0.24);
    this.sicht = new Feder(38, 0.3);
    this.vx = new Feder(0, 0.25); this.vy = new Feder(0, 0.25);
    this.zoom = 1; this.zoomOben = 1;
    this.neigWunsch = null;
    this.kino = new Feder(0, 0.5);
    this.kinoPunkt = new THREE.Vector3();

    // Freies Gehen
    this.fuss = new THREE.Vector3(0, BODEN_Y, 1.35);
    this.tempo = new THREE.Vector3();
    this.gier = 0; this.nick = -0.4;
    this.gierSoll = 0; this.nickSoll = -0.4;
    this.ducken = new Feder(0, 0.14);
    this.amBoden = true; this.weg = 0; this.fussSeite = 1; this.wipp = 0; 
    this.beiSchritt = null;                        // (staerke 0..1, pan) im Moment des Auftretens
    this.tasten = { vor: 0, seit: 0, hoch: false, runter: false, blickX: 0, blickY: 0 };
    this.stick = { x: 0, y: 0 };

    this.misch = 0; this._mischZiel = 0;
    this._pO = new THREE.Vector3(); this._qO = new THREE.Quaternion(); this._pF = new THREE.Vector3(); this._qF = new THREE.Quaternion();
    this._e = new THREE.Euler(0, 0, 0, 'YXZ'); this._t = new THREE.Vector3(); this._r = new THREE.Vector3();
    this.sprung();
  }

  get hochkant() { return this.breite - this.rand.left - this.rand.right < this.hoehe - this.rand.top - this.rand.bottom; }

  setGroesse(b, h) {
    this.breite = Math.max(1, b); this.hoehe = Math.max(1, h);
    this.camera.aspect = this.breite / this.hoehe;
    this._zieleSetzen();
  }

  setRand(r) {
    for (const k of ['left', 'right', 'top', 'bottom']) this.rand[k] = Math.max(0, +r?.[k] || 0);
    // Nie mehr als 60 % der Fläche verdecken lassen
    const b = this.rand.left + this.rand.right, h = this.rand.top + this.rand.bottom;
    if (b > this.breite * 0.6) { const k = this.breite * 0.6 / b; this.rand.left *= k; this.rand.right *= k; }
    if (h > this.hoehe * 0.6) { const k = this.hoehe * 0.6 / h; this.rand.top *= k; this.rand.bottom *= k; }
    this._zieleSetzen();
  }

  /** Kleinster Abstand, bei dem alle Rahmenpunkte in den freien Bildbereich passen. */
  passAbstand(neigung, fov, luft) {
    const ty = Math.tan(fov * GRAD / 2), tx = ty * this.breite / this.hoehe;
    const fx = tx * (this.breite - this.rand.left - this.rand.right) / this.breite * luft;
    const fy = ty * (this.hoehe - this.rand.top - this.rand.bottom) / this.hoehe * luft;
    const s = Math.sin(neigung), c = Math.cos(neigung);
    let d = 0.2;
    for (const p of RAHMEN) {
      const tief = -(p[1] * s + p[2] * c);          // Entfernung entlang der Blickrichtung ab Drehpunkt
      const hoch = p[1] * c - p[2] * s;
      d = Math.max(d, Math.abs(p[0]) / fx - tief, Math.abs(hoch) / fy - tief);
    }
    return d;
  }

  _zieleSetzen() {
    const oben = this.modus === 'oben';
    const std = this.hochkant ? 56 * GRAD : 43 * GRAD;
    this.neig.ziel = oben ? Math.PI / 2 : (this.neigWunsch ?? std);
    this.sicht.ziel = oben ? 32 : (this.hochkant ? 42 : 36);
    // Passabstand beim Standardwinkel, damit das Kippen nicht gleichzeitig zoomt
    const pass = this.passAbstand(oben ? Math.PI / 2 : std, this.sicht.ziel, oben ? 0.95 : 0.93);
    this.abst.ziel = clamp(pass * (oben ? this.zoomOben : this.zoom), 0.36, oben ? this.maxHoehe : 2.6);
    this.vx.ziel = (this.rand.right - this.rand.left) / 2; this.vy.ziel = (this.rand.bottom - this.rand.top) / 2;
  }

  /** Alle Federn sofort ins Ziel. */
  sprung() {
    this._zieleSetzen();
    this._schwenk = 1; this.basis = this._basisNach;
    for (const f of [this.dreh, this.neig, this.abst, this.sicht, this.vx, this.vy]) f.setze(f.ziel);
    this.misch = this._mischZiel;
  }

  setFarbe(f, animate) {
    const neu = f === 'b' ? Math.PI : 0;
    const gleich = this.farbe === f;
    this.farbe = f;
    this.dreh.ziel = 0; this.neigWunsch = null; this.zoom = 1; this.zoomOben = 1;
    this._zieleSetzen();
    if (this.modus === 'frei') {
      this.basis = this._basisNach = neu; this._schwenk = 1;
      return;
    }
    if (!animate) { this._basisNach = neu; this.sprung(); return; }
    if (gleich) return;
    this._basisVon = this.basis; this._basisNach = neu; this._schwenk = 0;
    // Weg immer mindestens ein halber Bogen, nie rückwärts springen
    this._schwenkDauer = 0.6 + 1.1 * Math.min(1, Math.abs(neu - this.basis) / Math.PI);
  }

  setModus(m) {
    if (m === this.modus) return false;
    const vorher = this.modus;
    if (m === 'frei') this._starteFrei();
    this.modus = m;
    this._mischZiel = m === 'frei' ? 1 : 0;
    if (vorher === 'frei') { this.dreh.setze(0); this.neigWunsch = null; this.stick.x = this.stick.y = 0; }
    if (m === 'oben') { this.dreh.ziel = 0; this.zoomOben = 1; }
    if (m === 'sitz') { this.dreh.ziel = 0; this.neigWunsch = null; }
    this._zieleSetzen();
    return true;
  }

  _starteFrei() {
    if (this.misch > 0.5) return;
    const p = this.camera.position;
    const vz = this.farbe === 'b' ? -1 : 1;
    this.fuss.set(p.x, BODEN_Y, p.z);
    // Aus der Draufsicht oder zu dicht am Tisch: an die eigene Tischseite treten
    if (Math.abs(p.x) < TISCH_X + KOERPER && Math.abs(p.z) < TISCH_Z + KOERPER + 0.05) this.fuss.set(0.0, BODEN_Y, vz * (TISCH_Z + 0.55));
    this._freierPlatz();
    this.tempo.set(0, 0, 0); this.amBoden = true;
    const dx = -this.fuss.x, dz = -this.fuss.z, w = Math.hypot(dx, dz) || 1;
    this.gier = this.gierSoll = Math.atan2(-dx, -dz);
    this.nick = this.nickSoll = Math.atan2(0 - (BODEN_Y + AUGE), w);
  }

  /** Falls der Startpunkt in einem Hindernis (z. B. Stuhl) liegt: nächsten freien Platz suchen. */
  _freierPlatz() {
    const x0 = this.fuss.x, z0 = this.fuss.z;
    if (this._frei(x0, z0)) return;
    for (let r = 0.1; r < 2.5; r += 0.1) for (let i = 0; i < 16; i++) {
      const w = i / 16 * Math.PI * 2, x = x0 + Math.cos(w) * r, z = z0 + Math.sin(w) * r;
      if (this._frei(x, z)) { this.fuss.x = x; this.fuss.z = z; return; }
    }
  }

  _frei(x, z) {
    const k = this.kaefig;
    if (x < k.min.x + KOERPER || x > k.max.x - KOERPER || z < k.min.z + KOERPER || z > k.max.z - KOERPER) return false;
    for (const b of this.colliders) {
      if (b.max.y < BODEN_Y + 0.12 || b.min.y > BODEN_Y + AUGE) continue;
      const dx = x - clamp(x, b.min.x, b.max.x), dz = z - clamp(z, b.min.z, b.max.z);
      if (dx * dx + dz * dz < KOERPER * KOERPER) return false;
    }
    return true;
  }

  // ---- Eingaben ----
  drehen(dx, dy) {
    if (this.modus === 'frei') { this.umsehen(dx, dy); return; }
    if (this.modus === 'oben') return;
    this.dreh.ziel = clamp(this.dreh.ziel - dx * 0.0062, -2.5, 2.5);
    this.neigWunsch = clamp((this.neigWunsch ?? this.neig.ziel) + dy * 0.0048, 13 * GRAD, 86 * GRAD);
    this.neig.ziel = this.neigWunsch;
  }
  umsehen(dx, dy) {
    this.gierSoll -= dx * 0.0036;
    this.nickSoll = clamp(this.nickSoll - dy * 0.0036, -1.45, 1.4);
  }
  zoomen(faktor) {
    if (this.modus === 'frei') return;
    if (this.modus === 'oben') this.zoomOben = clamp(this.zoomOben * faktor, 0.45, 1.35);
    else this.zoom = clamp(this.zoom * faktor, 0.42, 1.6);
    this._zieleSetzen();
  }
  zuruecksetzen() { this.zoom = 1; this.zoomOben = 1; this.neigWunsch = null; this.dreh.ziel = 0; this._zieleSetzen(); }

  get inBewegung() { return this._schwenk < 1 || (this.misch !== this._mischZiel); }

  // ---- je Bild ----
  schritt(dt) {
    if (this._schwenk < 1) {
      this._schwenk = Math.min(1, this._schwenk + dt / this._schwenkDauer);
      this.basis = lerp(this._basisVon, this._basisNach, smoother(this._schwenk));
      if (this._schwenk === 1) this.basis = this._basisNach;
    }
    this.dreh.schritt(dt); this.neig.schritt(dt); this.abst.schritt(dt); this.sicht.schritt(dt); this.vx.schritt(dt); this.vy.schritt(dt); this.kino.schritt(dt);
    if (this.misch !== this._mischZiel) {
      const r = dt / 0.95;
      this.misch = this._mischZiel > this.misch ? Math.min(1, this.misch + r) : Math.max(0, this.misch - r);
    }
    if (this.misch < 1) this._bahn();
    if (this.modus === 'frei') this._gehen(dt);
    const cam = this.camera;
    const m = smoother(this.misch);
    if (this.misch > 0) this._augen();
    if (m <= 0) { cam.position.copy(this._pO); cam.quaternion.copy(this._qO); }
    else if (m >= 1) { cam.position.copy(this._pF); cam.quaternion.copy(this._qF); }
    else {
      cam.position.lerpVectors(this._pO, this._pF, m);
      // Auf dem Weg nicht durch Tisch und Figuren schneiden
      if (Math.abs(cam.position.x) < TISCH_X + 0.1 && Math.abs(cam.position.z) < TISCH_Z + 0.1) cam.position.y = Math.max(cam.position.y, 0.16);
      cam.quaternion.slerpQuaternions(this._qO, this._qF, m);
    }
    const fovFrei = this.hochkant ? 72 : 58;
    const fov = lerp(this.sicht.wert, fovFrei, m);
    const vx = this.vx.wert * (1 - m), vy = this.vy.wert * (1 - m);
    if (Math.abs(cam.fov - fov) > 1e-4 || this._vx !== vx || this._vy !== vy || this._b !== this.breite || this._h !== this.hoehe) {
      cam.fov = fov; this._vx = vx; this._vy = vy; this._b = this.breite; this._h = this.hoehe;
      cam.aspect = this.breite / this.hoehe;
      if (vx || vy) cam.setViewOffset(this.breite, this.hoehe, vx, vy, this.breite, this.hoehe);
      else if (cam.view?.enabled) cam.clearViewOffset();
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }

  _bahn() {
    const bogen = this._schwenk < 1 ? Math.sin(Math.PI * smoother(this._schwenk)) : 0;
    const gier = this.basis + this.dreh.wert;
    const neig = Math.min(Math.PI / 2, this.neig.wert);
    const k = this.kino.wert;
    const d = this.abst.wert * (1 + 0.1 * bogen) * (1 - 0.16 * k);
    const c = Math.cos(neig);
    const r = this._r.set(Math.sin(gier) * c, Math.sin(neig), Math.cos(gier) * c);
    // Drehpunkt: Brettmitte, im Kinomoment ein Stück zum König
    const t = this._t.set(this.kinoPunkt.x * 0.45 * k, 0, this.kinoPunkt.z * 0.45 * k);
    const frei = this._freieStrecke(t, r, d);
    this._pO.copy(r).multiplyScalar(frei).add(t);
    if (this._pO.y < 0.09) this._pO.y = 0.09;
    this._e.set(-neig, gier, 0);
    this._qO.setFromEuler(this._e);
  }

  /** Strahl vom Brett zur Kamera: vor Wänden, Decke und Möbeln anhalten. */
  _freieStrecke(o, r, d) {
    let max = d;
    const k = this.kaefig;
    for (let a = 0; a < 3; a++) {
      const w = a === 0 ? 'x' : a === 1 ? 'y' : 'z';
      if (r[w] > 1e-5) max = Math.min(max, (k.max[w] - 0.14 - o[w]) / r[w]);
      else if (r[w] < -1e-5) max = Math.min(max, (k.min[w] + 0.14 - o[w]) / r[w]);
    }
    for (const b of this.colliders) {
      if (b.min.x < 0.05 && b.max.x > -0.05 && b.min.z < 0.05 && b.max.z > -0.05) continue; // Tisch selbst
      let ein = 0, aus = max;
      let trifft = true;
      for (let a = 0; a < 3; a++) {
        const w = a === 0 ? 'x' : a === 1 ? 'y' : 'z';
        const lo = b.min[w] - 0.07, hi = b.max[w] + 0.07;
        if (Math.abs(r[w]) < 1e-6) { if (o[w] < lo || o[w] > hi) { trifft = false; break; } continue; }
        let t0 = (lo - o[w]) / r[w], t1 = (hi - o[w]) / r[w];
        if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
        if (t0 > ein) ein = t0;
        if (t1 < aus) aus = t1;
        if (ein > aus) { trifft = false; break; }
      }
      if (trifft && ein > 0.45) max = Math.min(max, ein);
    }
    return Math.max(0.34, max);
  }

  _gehen(dt) {
    const t = this.tasten;
    this.gierSoll -= t.blickX * dt * 1.9;
    this.nickSoll = clamp(this.nickSoll + t.blickY * dt * 1.5, -1.45, 1.4);
    const glatt = 1 - Math.exp(-dt * 26);
    this.gier += (this.gierSoll - this.gier) * glatt;
    this.nick += (this.nickSoll - this.nick) * glatt;
    let vor = t.vor + this.stick.y, seit = t.seit + this.stick.x;
    const l = Math.hypot(vor, seit);
    if (l > 1) { vor /= l; seit /= l; }
    const s = Math.sin(this.gier), c = Math.cos(this.gier);
    const zx = (-s * vor + c * seit) * TEMPO, zz = (-c * vor - s * seit) * TEMPO;
    // sanft anlaufen, zügiger bremsen
    const a = (l > 0.01 ? 11 : 17) * (this.amBoden ? 1 : 0.45) * dt;
    const dvx = zx - this.tempo.x, dvz = zz - this.tempo.z, dv = Math.hypot(dvx, dvz);
    if (dv <= a) { this.tempo.x = zx; this.tempo.z = zz; } else { this.tempo.x += dvx / dv * a; this.tempo.z += dvz / dv * a; }
    // Hoch: vom Boden abspringen, gehalten weiter steigen; runter: ducken bzw. schneller sinken
    if (t.hoch) {
      if (this.amBoden) { this.tempo.y = 2.6; this.amBoden = false; } else if (this.tempo.y < 1.7) this.tempo.y = Math.min(1.7, this.tempo.y + 26 * dt);
      else this.tempo.y -= 9.81 * dt;
    } else this.tempo.y -= 9.81 * dt;
    if (t.runter && !this.amBoden) this.tempo.y -= 8 * dt;
    this.ducken.ziel = t.runter && this.amBoden ? 0.75 : 0;
    this.ducken.schritt(dt);

    const teile = Math.max(1, Math.ceil(Math.max(Math.abs(this.tempo.x), Math.abs(this.tempo.y), Math.abs(this.tempo.z)) * dt / 0.08));
    const h = dt / teile;
    for (let i = 0; i < teile; i++) {
      this.fuss.x += this.tempo.x * h; this.fuss.z += this.tempo.z * h; this.fuss.y += this.tempo.y * h;
      this._stoss();
    }
    const v = Math.hypot(this.tempo.x, this.tempo.z);
    if (this.amBoden && v > 0.25) {
      // Schrittlänge wächst mit dem Tempo: gehen ca. 0,8 m, laufen ca. 1,6 m
      this.weg += v * dt / (0.62 + 0.2 * v);
      if (this.weg >= 1) { this.weg %= 1; this.fussSeite = -this.fussSeite; this.beiSchritt?.(clamp(0.3 + v * 0.13 - this.ducken.wert * 0.25, 0.1, 1), this.fussSeite * 0.14); }
    } else if (v < 0.1) this.weg = 0.55;            // nach dem Losgehen folgt der erste Tritt bald
    this.wipp += ((this.amBoden ? Math.min(1, v / 2) : 0) - this.wipp) * (1 - Math.exp(-dt * 8));
  }

  _stoss() {
    const p = this.fuss, k = this.kaefig;
    const kopf = AUGE + 0.12 - this.ducken.wert;
    for (let n = 0; n < 3; n++) {
      let bewegt = false;
      for (const b of this.colliders) {
        if (b.max.y <= p.y + 0.12 || b.min.y >= p.y + kopf) continue;
        const cx = clamp(p.x, b.min.x, b.max.x), cz = clamp(p.z, b.min.z, b.max.z);
        let dx = p.x - cx, dz = p.z - cz;
        const q = dx * dx + dz * dz;
        if (q >= KOERPER * KOERPER) continue;
        bewegt = true;
        if (q > 1e-9) {
          const w = Math.sqrt(q); dx /= w; dz /= w;
          p.x = cx + dx * KOERPER; p.z = cz + dz * KOERPER;
        } else {
          // Mittelpunkt im Hindernis: zur nächsten Seite hinaus
          const l = p.x - b.min.x, r = b.max.x - p.x, v = p.z - b.min.z, h = b.max.z - p.z, m = Math.min(l, r, v, h);
          dx = 0; dz = 0;
          if (m === l) { p.x = b.min.x - KOERPER; dx = -1; } else if (m === r) { p.x = b.max.x + KOERPER; dx = 1; } else if (m === v) { p.z = b.min.z - KOERPER; dz = -1; } else { p.z = b.max.z + KOERPER; dz = 1; }
        }
        const vn = this.tempo.x * dx + this.tempo.z * dz;
        if (vn < 0) { this.tempo.x -= vn * dx; this.tempo.z -= vn * dz; }
      }
      if (!bewegt) break;
    }
    if (p.x < k.min.x + KOERPER) { p.x = k.min.x + KOERPER; this.tempo.x = Math.max(0, this.tempo.x); }
    if (p.x > k.max.x - KOERPER) { p.x = k.max.x - KOERPER; this.tempo.x = Math.min(0, this.tempo.x); }
    if (p.z < k.min.z + KOERPER) { p.z = k.min.z + KOERPER; this.tempo.z = Math.max(0, this.tempo.z); }
    if (p.z > k.max.z - KOERPER) { p.z = k.max.z - KOERPER; this.tempo.z = Math.min(0, this.tempo.z); }
    let boden = BODEN_Y;
    for (const b of this.colliders) {
      if (b.max.y > p.y + 0.121 || b.max.y < boden) continue;
      const dx = p.x - clamp(p.x, b.min.x, b.max.x), dz = p.z - clamp(p.z, b.min.z, b.max.z);
      if (dx * dx + dz * dz < 0.02) boden = b.max.y;
    }
    // Auf dem Tisch steht man auf der Platte, nicht in ihr
    if (Math.abs(p.x) < TISCH_X && Math.abs(p.z) < TISCH_Z && p.y > TISCH_Y - 0.12) boden = Math.max(boden, TISCH_Y);
    if (p.y <= boden) {
      p.y = boden;
      if (!this.amBoden && this.tempo.y < -0.8) { this.weg = 0; this.beiSchritt?.(clamp(-this.tempo.y / 4.5, 0.25, 1), 0); }
      if (this.tempo.y < 0) this.tempo.y = 0; this.amBoden = true;
    } else if (p.y > boden + 0.02) this.amBoden = false;
    const decke = k.max.y - kopf;
    if (p.y > decke) { p.y = decke; if (this.tempo.y > 0) this.tempo.y = 0; }
  }

  _augen() {
    this._pF.set(this.fuss.x, this.fuss.y + AUGE - this.ducken.wert + Math.cos(this.weg * Math.PI * 2) * -0.013 * this.wipp, this.fuss.z);
    this._e.set(this.nick, this.gier, 0);
    this._qF.setFromEuler(this._e);
  }
}
