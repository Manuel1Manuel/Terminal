// Bedienung mit Zeigern (Maus, Finger, Stift) und Tastatur.
import * as THREE from 'three';
import { FELD, TISCH_Y, TISCH_X, TISCH_Z, BODEN_Y, BRETT_HALB, clamp, feldX, feldZ, datei, reihe, punktZuFeld } from './stage-math.js';

const SCHWELLE = { mouse: 5, pen: 6, touch: 10 };
const TOLERANZ = { mouse: 5, pen: 9, touch: 17 };          // Pixel rund um die sichtbare Figur
const HOCH = { mouse: 0.036, pen: 0.038, touch: 0.05 };
const OBEN = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _q = new THREE.Quaternion(), _g = new THREE.Vector3();

// Bewegungen mit offener Rückmeldung (laufende Züge) dürfen nicht unterbrochen werden
const belegt = (p) => p.bew.aktiv && !!p.bew.lande;

export class Bedienung {
  constructor({ canvas, kamera, figuren, marken, physik, sende, klang, setModus }) {
    Object.assign(this, { canvas, kamera, figuren, marken, physik, sende, klang, setModus });
    this.farben = []; this.legal = null;
    this.auswahl = null; this.zuege = [];
    this.zeiger = new Map();                 // pointerId -> {x,y,...}
    this.zug = null;                         // gezogene Brettfigur
    this.offen = null;                       // optisch ausgeführter, noch unbestätigter Zug
    this.griff = null;                       // gegriffene lose Figur im Modus 'frei'
    this.pinch = null; this.vorabFeld = null;
    this.strahl = new THREE.Raycaster(); this.ndc = new THREE.Vector2();
    this.gesperrt = false; this.letzterTipp = 0; this.cursor = '';
    this.dt = 0;
    this._treffer = { p: null, t: 0, echt: false };
    this._horche();
  }

  _horche() {
    const c = this.canvas;
    c.style.touchAction = 'none'; c.style.userSelect = 'none'; c.style.webkitUserSelect = 'none'; c.style.webkitTouchCallout = 'none';
    this._ab = new AbortController();
    const o = { signal: this._ab.signal }, op = { signal: this._ab.signal, passive: false };
    c.addEventListener('pointerdown', (e) => this._runter(e), op);
    c.addEventListener('pointermove', (e) => this._bewege(e), op);
    c.addEventListener('pointerup', (e) => this._hoch(e), op);
    c.addEventListener('pointercancel', (e) => this._abbruch(e), op);
    c.addEventListener('lostpointercapture', (e) => { if (this.zeiger.has(e.pointerId)) this._abbruch(e); }, o);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this._rad(e); }, op);
    c.addEventListener('contextmenu', (e) => e.preventDefault(), op);
    // iOS Safari: Doppeltipp-Zoom und Seitengeste auf der Zeichenfläche unterdrücken
    c.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, op);
    c.addEventListener('gesturestart', (e) => e.preventDefault(), op);
    window.addEventListener('keydown', (e) => this._taste(e, true), o);
    window.addEventListener('keyup', (e) => this._taste(e, false), o);
    window.addEventListener('blur', () => { this._tastenLos(); this._alleLos(); }, o);
    document.addEventListener('focusin', (e) => { if (this._tipptText(e.target)) this._tastenLos(); }, o);
  }

  // ---- Spielschnittstelle ----
  setInteractive({ colors = [], legalMoves = null } = {}) {
    this.farben = [...colors]; this.legal = legalMoves;
    if (this.zug && !this.farben.includes(this.zug.p.color)) this._zugAbbruch(true);
    this.aktualisiere();
  }

  /** Auswahl nach Stellungs- oder Regeländerung neu bewerten. */
  aktualisiere() {
    if (!this.auswahl) return;
    const p = this.figuren.felder.get(this.auswahl);
    if (!p || !this.farben.includes(p.color)) { this.waehle(null); return; }
    this.zuege = this._legale(this.auswahl); this._zeigeAuswahl();
  }

  _legale(feld) { try { return this.legal?.(feld) || []; } catch (e) { console.error('legalMoves', e); return []; } }
  _zeigeAuswahl() { this.marken.setAuswahl(this.auswahl, this.zuege, (f) => this.figuren.felder.has(f)); }

  waehle(feld) {
    const alt = this.auswahl;
    this.auswahl = feld; this.zuege = feld ? this._legale(feld) : [];
    this._zeigeAuswahl();
    if (alt !== feld) this.sende('select', { square: feld });
  }

  setPremove(v) { this.vorabFeld = v || null; }

  rejectMove() {
    const o = this.offen;
    if (!o || o.bestaetigt) return;
    this.offen = null;
    // Als Vorauszug angenommen ist kein Fehler: dann nur leise zurückstellen
    const vorab = this.vorabFeld && this.vorabFeld.from === o.from && this.vorabFeld.to === o.to;
    if (o.p.feld === o.from) this.figuren.heim(o.p, vorab ? 'place' : 'illegal');
  }

  bestaetige(z) { if (this.offen && z.from === this.offen.from && z.to === this.offen.to) this.offen.bestaetigt = true; }

  /** Vor jeder ausgeführten Bewegung: Ziehen, Vorgriff und Auswahl in Einklang bringen. */
  vorZug(z) {
    const o = this.offen;
    if (o) {
      this.offen = null;
      if (!z || z.from !== o.from || z.to !== o.to) { o.p.gezogen = false; if (o.p.feld === o.from && !(z && z.to === o.from)) this.figuren.heim(o.p); }
    }
    if (this.zug) {
      const f = this.zug.p.feld;
      if (!z || z.from === f || z.to === f) this._zugAbbruch(!z);
    }
    if (this.auswahl && (!z || z.from === this.auswahl || z.to === this.auswahl)) this.waehle(null);
  }

  /** Stellung wird hart gesetzt: alles Laufende vergessen. */
  vergiss() {
    this.offen = null;
    if (this.zug) this._zugAbbruch(false);
    if (this.auswahl) this.waehle(null);
  }

  // ---- Strahlen und Treffer ----
  _ziele(x, y) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2);
    this.strahl.setFromCamera(this.ndc, this.kamera.camera);
    return this.strahl.ray;
  }

  /** Schnitt des Strahls mit der Ebene y=h, null wenn er nach oben zeigt. */
  _ebene(ray, h, out) {
    if (ray.direction.y > -1e-4) return null;
    const t = (h - ray.origin.y) / ray.direction.y;
    return t > 0 ? out.copy(ray.direction).multiplyScalar(t).add(ray.origin) : null;
  }

  /** Vorderste Figur unter dem Strahl; ohne echten Treffer die nächstliegende innerhalb der Toleranz. */
  _figurBei(ray, filter, tolPx) {
    const proPx = 2 * Math.tan(this.kamera.camera.fov * Math.PI / 360) / Math.max(1, this.canvas.clientHeight);
    const D = ray.direction, O = ray.origin, aus = this._treffer;
    aus.p = null; aus.echt = false; aus.t = Infinity;
    let nahWert = Infinity;
    for (const p of this.figuren.alle) {
      if (!p.node.visible || p.wartet || p.ort === 'weg' || p.ort === 'weg-bald' || !filter(p)) continue;
      const B = p.node.position; _a.copy(OBEN).applyQuaternion(p.node.quaternion);
      _w.subVectors(O, B);
      const b = D.dot(_a), d = D.dot(_w), e = _a.dot(_w), n = 1 - b * b;
      const s = n < 1e-3 ? 0 : clamp((e - b * d) / n, 0, p.height);
      let t = s * b - d;
      if (t <= 0) continue;
      let ab = _p.copy(_w).addScaledVector(D, t).addScaledVector(_a, -s).length() - (s < p.height * 0.22 ? p.radius : s > p.height * 0.985 ? p.radius * 0.2 : p.radius * 0.66);
      // zusätzlich der breite Fuß
      const t0 = -d, ab0 = _p.copy(_w).addScaledVector(D, t0).length() - p.radius * 0.95;
      if (ab0 < ab) { ab = ab0; t = t0; }
      if (ab <= 0) { if (!aus.echt || t < aus.t) { aus.p = p; aus.t = t; aus.echt = true; } } else if (!aus.echt) {
        const px = ab / (t * proPx);
        if (px < tolPx && px < nahWert) { nahWert = px; aus.p = p; aus.t = t; }
      }
    }
    return aus.p ? aus : null;
  }

  _eigen = (p) => p.ort === 'brett' && p.feld && this.farben.includes(p.color);
  _lose = (p) => (p.ort === 'ablage' || p.ort === 'reserve') && !p.bew.aktiv;
  _brett = (p) => p.ort === 'brett' && !!p.feld;

  /** Zielfeld für Tippen und Loslassen: legale Figur im Vordergrund, dann Bodenfeld, dann nächstes legales Feld. */
  _zielFeld(ray, boden, tolPx, eigenes) {
    const legal = (f) => this.zuege.some((z) => z.to === f);
    const t = this._figurBei(ray, (p) => p.ort === 'brett' && p.feld && p.feld !== eigenes && legal(p.feld), Math.min(tolPx, 6));
    if (t && t.echt) return t.p.feld;
    if (!boden) return null;
    const f = punktZuFeld(boden.x, boden.z, FELD * 0.35);
    if (f && (legal(f) || f === eigenes)) return f;
    let best = null, bd = FELD * 0.78;
    for (const z of this.zuege) { const d = Math.hypot(feldX(z.to) - boden.x, feldZ(z.to) - boden.z); if (d < bd) { bd = d; best = z.to; } }
    return best || f;
  }

  /** Legales Zielfeld, dessen Mitte der Strahl trifft, sonst null. */
  _zielMitte(ray) {
    const b = this._ebene(ray, 0, _g), f = b && punktZuFeld(b.x, b.z);
    return f && this.zuege.some((m) => m.to === f) && Math.hypot(feldX(f) - b.x, feldZ(f) - b.z) < FELD * 0.36 ? f : null;
  }

  /** König auf den eigenen Turm gezogen bedeutet Rochade. */
  _rochadeZiel(p, feld) {
    if (!feld || p.type !== 'k') return feld;
    const q = this.figuren.felder.get(feld);
    if (!q || q.type !== 'r' || q.color !== p.color || reihe(feld) !== reihe(p.feld)) return feld;
    const s = Math.sign(datei(feld) - datei(p.feld));
    const z = this.zuege.find((m) => m.from === p.feld && datei(m.to) - datei(p.feld) === 2 * s);
    return z ? z.to : feld;
  }

  // ---- Zeiger ----
  _runter(e) {
    if (this.gesperrt) return;
    e.preventDefault();
    const a = document.activeElement; if (a && a !== document.body && a !== this.canvas && this._tipptText(a)) a.blur();
    const art = SCHWELLE[e.pointerType] ? e.pointerType : 'mouse';
    const z = { id: e.pointerId, art, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, knopf: e.button, rolle: 'tipp', bewegt: false, p: null, warGewaehlt: false, zeit: performance.now() };
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* Zeiger bereits weg */ }

    if (this.zeiger.size >= 1 && art === 'touch') {
      if (this.zug || this.griff) { z.rolle = 'nichts'; this.zeiger.set(z.id, z); return; }
      if (this.kamera.modus !== 'frei') {
        const erster = [...this.zeiger.values()].find((q) => q.art === 'touch' && q.rolle !== 'nichts');
        this.zeiger.set(z.id, z);
        if (erster && !this.pinch) { erster.rolle = 'pinch'; z.rolle = 'pinch'; this.pinch = { a: erster, b: z, d: Math.hypot(erster.x - z.x, erster.y - z.y) || 1, mx: (erster.x + z.x) / 2, my: (erster.y + z.y) / 2 }; } else z.rolle = 'nichts';
        return;
      }
    }
    this.zeiger.set(z.id, z);
    if (z.knopf !== 0) { z.rolle = 'kamera'; return; }

    const ray = this._ziele(e.clientX, e.clientY), tol = TOLERANZ[art];
    if (this.kamera.modus === 'frei' && !this.griff) {
      const l = this._figurBei(ray, this._lose, tol), lt = l ? l.t : Infinity, lp = l ? l.p : null, echt = l && l.echt;
      if (lp) { const br = this._figurBei(ray, this._brett, 0); if (!(br && br.t < lt) || (echt && br.t > lt)) { this._greife(lp, lt, z); return; } }
    }
    if (this.farben.length && !this.zug && !(this.offen && !this.offen.bestaetigt)) {
      let t = this._figurBei(ray, this._eigen, tol), p = t ? t.p : null;
      if (t) {
        // Liegt davor eine schlagbare Figur, gilt der Tipp ihr
        const tt = t.t, echt = t.echt;
        if (this.auswahl) { const g = this._figurBei(ray, (q) => q.ort === 'brett' && q.feld && this.zuege.some((m) => m.to === q.feld), 0); if (g && (g.t < tt || !echt)) p = null; }
      }
      if (!p) {
        const b = this._ebene(ray, 0, _g), f = b && punktZuFeld(b.x, b.z);
        const q = f && this.figuren.felder.get(f);
        // Nicht echt getroffen, aber das Feld angetippt – außer es ist gerade ein legales Ziel
        if (q && this._eigen(q) && !this.zuege.some((m) => m.to === f)) p = q;
      }
      // Verdeckt eine unbewegliche Figur (z. B. der Königskopf vor dem e-Bauern) eine ziehbare, ist die ziehbare gemeint
      if (p && !this._legale(p.feld).length) {
        const vorn = p, h = this._figurBei(ray, (q) => q !== vorn && this._eigen(q), 0);
        let k = h && this._legale(h.p.feld).length ? h.p : null;
        if (!k) { const b = this._ebene(ray, 0, _g), f = b && punktZuFeld(b.x, b.z), q = f && this.figuren.felder.get(f); if (q && q !== vorn && this._eigen(q) && this._legale(f).length) k = q; }
        if (k) p = k;
      }
      // Tipp genau auf die Mitte eines legalen Zielfelds, das der Kopf einer eigenen Figur davor verdeckt: Zug hat Vorrang
      if (p && this.auswahl && p.feld !== this.auswahl && this._zielMitte(ray)) p = null;
      if (p && !belegt(p)) {
        z.p = p; z.rolle = 'figur'; z.warGewaehlt = this.auswahl === p.feld;
        z.vorher = this.auswahl; z.vorherZuege = this.zuege;
        // Rochade durch Antippen des Turms bleibt möglich: Turm wird erst beim Loslassen gewählt
        if (!z.warGewaehlt) this.waehle(p.feld);
        return;
      }
    }
    if (this.kamera.modus === 'frei' && art === 'touch') {
      const r = this.canvas.getBoundingClientRect(), links = e.clientX - r.left < r.width * 0.45;
      z.rolle = links && ![...this.zeiger.values()].some((q) => q !== z && q.rolle === 'stick') ? 'stick' : 'tipp';
    }
  }

  _bewege(e) {
    const z = this.zeiger.get(e.pointerId);
    if (!z) { if (e.pointerType === 'mouse') this._schweben(e); return; }
    e.preventDefault();
    const dx = e.clientX - z.x, dy = e.clientY - z.y;
    z.x = e.clientX; z.y = e.clientY;
    if (!z.bewegt && Math.hypot(z.x - z.x0, z.y - z.y0) > SCHWELLE[z.art]) {
      z.bewegt = true;
      if (z.rolle === 'figur') this._zugStart(z);
      else if (z.rolle === 'tipp') z.rolle = 'kamera';
    }
    if (z.rolle === 'kamera' && z.bewegt) this.kamera.drehen(dx * (z.art === 'touch' ? 1.15 : 1), dy);
    else if (z.rolle === 'stick') {
      const sx = z.x - z.x0, sy = z.y - z.y0, l = Math.hypot(sx, sy), m = Math.min(1, Math.max(0, l - 6) / 54);
      this.kamera.stick.x = l > 0 ? sx / l * m : 0; this.kamera.stick.y = l > 0 ? -sy / l * m : 0;
    } else if (z.rolle === 'pinch' && this.pinch) {
      const q = this.pinch, d = Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y) || 1, mx = (q.a.x + q.b.x) / 2, my = (q.a.y + q.b.y) / 2;
      this.kamera.zoomen(clamp(q.d / d, 0.7, 1.4));
      this.kamera.drehen(mx - q.mx, my - q.my);
      q.d = d; q.mx = mx; q.my = my;
    }
  }

  _hoch(e) {
    const z = this.zeiger.get(e.pointerId);
    if (!z) return;
    e.preventDefault();
    z.x = e.clientX; z.y = e.clientY;
    this.zeiger.delete(e.pointerId);
    if (this.zug && this.zug.z === z) { this._ablegen(); return; }
    if (this.griff && this.griff.z === z) { this._loslassen(); return; }
    if (z.rolle === 'stick') { this.kamera.stick.x = this.kamera.stick.y = 0; if (!z.bewegt) this._tipp(z); return; }
    if (z.rolle === 'pinch') { this._pinchEnde(z); return; }
    if (z.rolle === 'figur') { this._tippFigur(z); return; }
    if (z.rolle === 'tipp') this._tipp(z);
  }

  _abbruch(e) {
    const z = this.zeiger.get(e.pointerId);
    if (!z) return;
    this.zeiger.delete(e.pointerId);
    if (this.zug && this.zug.z === z) this._zugAbbruch(true);
    if (this.griff && this.griff.z === z) this._loslassen();
    if (z.rolle === 'stick') this.kamera.stick.x = this.kamera.stick.y = 0;
    if (z.rolle === 'pinch') this._pinchEnde(z);
  }

  _alleLos() { for (const z of [...this.zeiger.values()]) this._abbruch({ pointerId: z.id }); }

  _pinchEnde(z) {
    if (!this.pinch) return;
    const rest = this.pinch.a === z ? this.pinch.b : this.pinch.a;
    rest.rolle = 'kamera'; rest.bewegt = true; this.pinch = null;       // der liegen gebliebene Finger dreht weiter, tippt aber nicht
  }

  _rad(e) {
    const s = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 200 : 1;
    if (this.griff) { this.griff.abstand = clamp(this.griff.abstand * Math.exp(-e.deltaY * s * 0.001), 0.3, 1.8); return; }
    this.kamera.zoomen(Math.exp(clamp(e.deltaY * s, -160, 160) * 0.0014));
  }

  _schweben(e) {
    if (this.zug || this.griff) return;
    const jetzt = performance.now(); if (jetzt - (this._schwebZeit || 0) < 60) return; this._schwebZeit = jetzt;
    const ray = this._ziele(e.clientX, e.clientY);
    let c = 'default';
    if (this.farben.length && this._figurBei(ray, this._eigen, 3)) c = 'grab';
    else if (this.auswahl && this._zielLegal(ray)) c = 'pointer';
    else if (this.kamera.modus === 'frei' && this._figurBei(ray, this._lose, 3)) c = 'grab';
    this._setCursor(c);
  }
  _setCursor(c) { if (c !== this.cursor) { this.cursor = c; this.canvas.style.cursor = c; } }
  _zielLegal(ray) { const f = this._zielFeld(ray, this._ebene(ray, 0, _g), 4, this.auswahl); return f && this.zuege.some((z) => z.to === f); }

  // ---- Tippen ----
  _tippFigur(z) {
    if (z.warGewaehlt && this.auswahl === z.p.feld) {
      const f = this._zielMitte(this._ziele(z.x, z.y));
      if (f) { this._ziehe(z.p, this.auswahl, f, false); return; }
    }
    // Beim Aufsetzen wurde die Figur schon gewählt; ein zweiter Tipp auf dieselbe wählt sie ab
    if (z.warGewaehlt && this.auswahl === z.p.feld) this.waehle(null);
  }

  _tipp(z) {
    const ray = this._ziele(z.x, z.y), b = this._ebene(ray, 0, _g);
    if (this.auswahl && this.zuege.length) {
      const von = this.auswahl, f = this._zielFeld(ray, b, TOLERANZ[z.art], von);
      if (f && this.zuege.some((m) => m.to === f)) { this._ziehe(this.figuren.felder.get(von), von, f, false); return; }
    }
    if (this.auswahl) { this.waehle(null); return; }
    const jetzt = performance.now(), daneben = !b || Math.abs(b.x) > BRETT_HALB || Math.abs(b.z) > BRETT_HALB;
    if (daneben) { if (jetzt - this.letzterTipp < 330) { this.kamera.zuruecksetzen(); this.letzterTipp = 0; } else this.letzterTipp = jetzt; }
  }

  // ---- Ziehen einer Brettfigur ----
  _zugStart(z) {
    const p = z.p;
    if (!p.feld || !this._eigen(p) || this.figuren.felder.get(p.feld) !== p || belegt(p)) { z.rolle = 'kamera'; return; }
    if (this.auswahl !== p.feld) this.waehle(p.feld);
    const ray = this._ziele(z.x0, z.y0), b = this._ebene(ray, 0, _g);
    this.zug = {
      p, z, x: p.node.position.x, y: 0, vh: 0, zz: p.node.position.z, vx: 0, vz: 0, zeit: 0,
      ox: b ? p.node.position.x - b.x : 0, oz: b ? p.node.position.z - b.z : 0, ziel: p.feld, nx: 0, nz: 0,
    };
    p.gezogen = true; p.bew.halt();
    this._setCursor('grabbing');
    this.klang('pick', 0.4, p);
  }

  _bodenPunkt(d) {
    const ray = this._ziele(d.z.x, d.z.y), b = this._ebene(ray, 0, _g);
    if (!b) return null;
    // Der Griffpunkt (z. B. der Kopf) wandert auf den ersten Pixeln unter den Zeiger
    const weg = Math.hypot(d.z.x - d.z.x0, d.z.y - d.z.y0), k = clamp(1 - weg / 70, 0, 1);
    b.x += d.ox * k; b.z += d.oz * k;
    return b;
  }

  schritt(dt) {
    this.dt = dt;
    if (this.zug) this._zugSchritt(dt);
    if (this.griff) this._griffSchritt();
    return !!this.zug;
  }

  _zugSchritt(dt) {
    const d = this.zug, p = d.p, b = this._bodenPunkt(d);
    d.zeit += dt;
    let zx = d.x, zz = d.zz;
    if (b) {
      zx = clamp(b.x, -0.46, 0.46); zz = clamp(b.z, -0.4, 0.4);
      const f = this._rochadeZiel(p, this._zielFeld(this.strahl.ray, b, 6, p.feld));
      d.ziel = f; this.marken.setSchwebe(f && f !== p.feld && this.zuege.some((m) => m.to === f) ? f : null);
    }
    // Draufsicht mit Finger: Figur im Bild nach oben versetzen, sonst liegt sie unter der Kuppe
    if (d.z.art === 'touch' && this.kamera.modus === 'oben') { const s = this.kamera.farbe === 'b' ? 1 : -1; zz += s * 0.03 * clamp(d.zeit / 0.15, 0, 1); }
    // Über andere Figuren hinwegheben
    let hoch = HOCH[d.z.art];
    for (const q of this.figuren.felder.values()) {
      if (q === p) continue;
      const a = Math.hypot(q.node.position.x - d.x, q.node.position.z - d.zz);
      if (a < q.radius + p.radius) hoch = Math.max(hoch, q.height + 0.006);
    }
    const teile = Math.max(1, Math.ceil(dt / 0.012)), h = dt / teile;
    for (let i = 0; i < teile; i++) {
      // Feder-Dämpfer: folgt zügig mit einem Hauch Trägheit
      const K = 620, C = 44;
      d.vx += ((zx - d.x) * K - d.vx * C) * h; d.vz += ((zz - d.zz) * K - d.vz * C) * h; d.vh += ((hoch - d.y) * 420 - d.vh * 40) * h;
      d.x += d.vx * h; d.zz += d.vz * h; d.y = Math.max(0, d.y + d.vh * h);
    }
    const g = 1 - Math.exp(-dt * 16);
    d.nx += (clamp(d.vx * 0.3, -0.26, 0.26) - d.nx) * g; d.nz += (clamp(d.vz * 0.3, -0.26, 0.26) - d.nz) * g;
    const n = p.node; n.position.set(d.x, d.y, d.zz);
    const l = Math.hypot(d.nx, d.nz);
    if (l > 1e-4) n.quaternion.setFromAxisAngle(_p.set(d.nz / l, 0, -d.nx / l), l); else n.quaternion.identity();
  }

  _zugEnde() { const d = this.zug; this.zug = null; if (d) { d.p.gezogen = false; this.marken.setSchwebe(null); this._setCursor(''); } return d; }

  _zugAbbruch(zurueck) {
    const d = this._zugEnde();
    if (!d) return;
    d.z.rolle = 'nichts'; d.z.bewegt = true;
    if (zurueck && d.p.feld) this.figuren.heim(d.p);
  }

  _ablegen() {
    const d = this.zug, b = this._bodenPunkt(d);
    const ziel = b ? this._rochadeZiel(d.p, this._zielFeld(this.strahl.ray, b, 6, d.p.feld)) : null;
    this._zugEnde();
    const p = d.p, von = p.feld;
    if (!von) return;
    if (ziel && ziel !== von && this.zuege.some((m) => m.to === ziel)) { this._ziehe(p, von, ziel, true); return; }
    // Zurück aufs eigene Feld: bleibt ausgewählt (Antippen geht weiter); anderswo: abgewiesen
    this.figuren.heim(p, ziel === von || !ziel ? 'place' : 'illegal');
  }

  _ziehe(p, von, nach, gezogen) {
    if (!p) return;
    const promotionNeeded = this.zuege.some((m) => m.to === nach && m.promotion);
    const o = this.offen = { p, from: von, to: nach, bestaetigt: false };
    this.waehle(null);
    this.sende('move', { from: von, to: nach, promotionNeeded });
    if (this.offen !== o || o.bestaetigt || p.feld !== von) return;
    // Das Spiel antwortet erst später (Server, Umwandlungswahl): Figur schon einmal hinstellen
    let y = 0; const g = this.figuren.felder.get(nach);
    if (g) y = g.height + 0.008;
    p.gezogen = true;
    this.figuren.bewege(p, _p.set(feldX(nach), y, feldZ(nach)), { hub: p.type === 'n' ? 0.082 : 0.03, schweb: y > 0, dauer: gezogen ? 0.16 : undefined });
  }

  // ---- Lose Figuren im Raum greifen und werfen ----
  _greife(p, t, z) {
    const k = p.koerper || this.physik.neu(p);
    this.physik.wecke(k); k.gehalten = true;
    z.rolle = 'griff';
    this.griff = { k, z, abstand: clamp(t, 0.35, 1.6) };
    this._setCursor('grabbing'); this.klang('pick', 0.35, p);
    this._griffSchritt();
  }
  _griffSchritt() {
    const g = this.griff, ray = this._ziele(g.z.x, g.z.y), ziel = g.k.ziel;
    if (!this.figuren.alle.has(g.k.piece) || g.k.piece.koerper !== g.k) { this.griff = null; return; }
    ziel.copy(ray.direction).multiplyScalar(g.abstand).add(ray.origin);
    const tisch = Math.abs(ziel.x) < TISCH_X && Math.abs(ziel.z) < TISCH_Z && g.k.pos.y > TISCH_Y - 0.05;
    if (tisch) ziel.y = Math.max(ziel.y, TISCH_Y + 0.055);
    ziel.y = Math.max(ziel.y, BODEN_Y + 0.05);
  }
  _loslassen() {
    const g = this.griff; this.griff = null; this._setCursor('');
    if (!g) return;
    const k = g.k; k.gehalten = false; this.physik.wecke(k);
    if (k.v.length() > 6) k.v.setLength(6);
    if (k.v.lengthSq() > 0.6) k.w.add(_p.set(k.v.z, 0, -k.v.x).multiplyScalar(3.2));     // Wurf bekommt Drall
  }

  // ---- Tastatur ----
  _tipptText(el) { return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || '')); }
  _taste(e, an) {
    const t = this.kamera.tasten;
    if (an && (this.gesperrt || e.ctrlKey || e.metaKey || e.altKey || this._tipptText(e.target) || this._tipptText(document.activeElement))) return;
    if (!this._gedrueckt) this._gedrueckt = new Set();
    const g = this._gedrueckt, c = e.code, frei = this.kamera.modus === 'frei';
    const gehen = c === 'KeyW' || c === 'KeyA' || c === 'KeyS' || c === 'KeyD';
    const blick = c === 'ArrowLeft' || c === 'ArrowRight' || c === 'ArrowUp' || c === 'ArrowDown';
    const sonst = c === 'Space' || c === 'KeyQ' || c === 'ShiftLeft' || c === 'ShiftRight';
    if (c === 'Escape' && an) { if (this.zug) this._zugAbbruch(true); else if (this.auswahl) this.waehle(null); return; }
    if (!gehen && !blick && !sonst) return;
    if (an) {
      if (gehen && !frei) { if (e.repeat) return; this.setModus('frei'); }
      if (!gehen && !frei) return;
      if (c === 'Space' && /^(BUTTON|A)$/.test(document.activeElement?.tagName || '')) document.activeElement.blur();
      if (c === 'Space' || blick) e.preventDefault();
      g.add(c);
    } else g.delete(c);
    const h = (k) => (g.has(k) ? 1 : 0);
    t.vor = h('KeyW') - h('KeyS'); t.seit = h('KeyD') - h('KeyA');
    t.hoch = g.has('Space'); t.runter = g.has('KeyQ') || g.has('ShiftLeft') || g.has('ShiftRight');
    t.blickX = h('ArrowRight') - h('ArrowLeft'); t.blickY = h('ArrowUp') - h('ArrowDown');
  }
  _tastenLos() { this._gedrueckt?.clear(); const t = this.kamera.tasten; t.vor = t.seit = t.blickX = t.blickY = 0; t.hoch = t.runter = false; }

  modusGewechselt(m) {
    if (m !== 'frei') { this._tastenLos(); this.kamera.stick.x = this.kamera.stick.y = 0; if (this.griff) this._loslassen(); }
  }

  sperre(an) { this.gesperrt = an; if (an) { this._tastenLos(); this._alleLos(); } }
  dispose() { this._alleLos(); this._ab.abort(); }
}
