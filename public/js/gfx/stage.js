// Bühne: verbindet Renderer, Kamera, Raum, Brett, Figuren, Bedienung und Physik. Vertrag: docs/ARCHITEKTUR.md (G3).
import * as THREE from 'three';
import { createRoom } from './room.js';
import { createPieceFactory } from './pieces.js';
import { createBoard, createClock } from './board.js';
import { Bildkette } from './stage-render.js';
import { Kamerafuehrung } from './stage-camera.js';
import { Figuren } from './stage-pieces.js';
import { Markierungen } from './stage-marks.js';
import { Physik } from './stage-physics.js';
import { Bedienung } from './stage-input.js';
import { TISCH_Y, FELD, clamp, feldX, feldZ, istFeld, datei, reihe } from './stage-math.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const OBEN = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Stage extends EventTarget {
  static async create({ canvas, quality = 'medium', onProgress = null }) {
    const s = new Stage(canvas, quality);
    try { await s._starte(onProgress || (() => {})); } catch (e) { s.dispose(); throw e; }
    return s;
  }

  constructor(canvas, quality) {
    super();
    this.canvas = canvas;
    this.quality = ['low', 'medium', 'high'].includes(quality) ? quality : 'medium';
    this.kette = new Bildkette({ canvas, quality: this.quality });
    this.renderer = this.kette.renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.02, 40);
    this.scene.add(this.camera);
    this.kamera = new Kamerafuehrung(this.camera);
    this.kamera.beiSchritt = (staerke, pan) => this._sende('sound', { kind: 'step', strength: staerke, pan });
    this.season = null; this.tageszeit = null;
    this.room = null; this.board = null; this.clock = null; this.factory = null;
    this._uhr = null;
    this._pausiert = false; this._verloren = false; this._zerstoert = false; this._raf = 0; this._bereit = false;
    this._zeit = 0; this._letzte = 0; this._schattenNach = 2; this._schattenTakt = 0;
    this._lichter = []; this._lichtStand = new Float64Array(0);
    this._aufbau = 0; this._sturz = null; this._kinoRest = 0;
    this._ab = new AbortController();
    this._bild = this._bild.bind(this);
  }

  _sende(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  /** Geräusch im Moment des Kontakts; pan aus der Lage im Bild. */
  _klang(kind, strength, piece) {
    let pan = 0;
    if (piece) {
      _p.copy(piece.node.position).project(this.camera);
      pan = _p.z < 1 ? clamp(_p.x * 0.75, -1, 1) : clamp(-Math.sign(_p.x) * 0.6, -1, 1);
    }
    const d = { kind, strength: clamp(strength, 0, 1), pan: Number.isFinite(pan) ? pan : 0 };
    if (piece) { d.piece = piece.type; d.color = piece.color; }
    this._sende('sound', d);
  }

  // ---- Aufbau ----
  async _starte(melde) {
    melde(0.02);
    this._messeGroesse();
    const teile = await this._ladeTeile(this.quality, (f) => melde(0.02 + f * 0.78));
    this.figuren = new Figuren({
      szene: this.scene, factory: teile.factory,
      klang: (k, s, p) => this._klang(k, s, p),
      wecke: (x, z, r) => this.physik.weckeNahe(x, z, r),
    });
    this.physik = new Physik({
      figuren: this.figuren.alle,
      beiStoss: (k, s) => this._stoss(k, s),
      beiSchleifen: (k, s) => this._klang('slide', s, k.piece),
    });
    this.marken = new Markierungen(this.scene);
    this._setzeTeile(teile);
    this.bedienung = new Bedienung({
      canvas: this.canvas, kamera: this.kamera, figuren: this.figuren, marken: this.marken, physik: this.physik,
      sende: (n, d) => this._sende(n, d), klang: (k, s, p) => this._klang(k, s, p), setModus: (m) => this.setCameraMode(m),
    });
    const f = this.figuren;
    f.beiLoesen = (p) => this.physik.entferne(p);
    f.vorZug = (z) => { this._richteKoenigAuf(); this.bedienung.vorZug(z); };
    f.beiAenderung = () => this.bedienung.aktualisiere();
    f.beiAbbruch = () => { this._sturz = null; this._kinoEnde(); this.bedienung.vergiss(); };
    f.setPosition(START, false);

    const o = { signal: this._ab.signal };
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); this._verloren = true; this._stoppe(); this.figuren.verborgen = true; this.figuren.spule();
      this._sende('context', { state: 'verloren' });
    }, o);
    this.canvas.addEventListener('webglcontextrestored', () => { this._nachVerlust(); }, o);
    document.addEventListener('visibilitychange', () => this._pruefeLauf(), o);
    window.addEventListener('pageshow', () => this._pruefeLauf(), o);
    window.addEventListener('resize', () => this._messeGroesse(), o);
    window.addEventListener('orientationchange', () => setTimeout(() => this._messeGroesse(), 250), o);
    this._beobachter = new ResizeObserver(() => this._messeGroesse());
    this._beobachter.observe(this.canvas);

    melde(0.82);
    await this._waermeAuf((x) => melde(0.82 + x * 0.17));
    this._bereit = true;
    melde(1);
    this._pruefeLauf();
  }

  async _ladeTeile(quality, melde = () => {}) {
    const { scene, renderer, camera } = this;
    const pause = () => new Promise((r) => setTimeout(r, 0));     // Ladeanzeige zeichnen lassen
    await pause();
    const factory = await createPieceFactory({ renderer, quality }); melde(0.3); await pause();
    const board = await createBoard({ renderer, quality }); melde(0.45); await pause();
    const clock = await createClock({ renderer, quality }); melde(0.5); await pause();
    let room = this.room;
    if (!room) { room = await createRoom({ scene, renderer, quality, camera }); }
    melde(1);
    return { factory, board, clock, room };
  }

  _setzeTeile({ factory, board, clock, room }) {
    this.factory = factory; this.board = board; this.clock = clock; this.room = room;
    this.scene.add(board.group);
    clock.group.position.set(0.40, TISCH_Y, 0); clock.group.rotation.y = -Math.PI / 2;
    clock.group.visible = !!this._uhr;
    this.scene.add(clock.group);
    if (this._uhr) clock.setTimes(this._uhr.w, this._uhr.b, this._uhr.a);
    if (this.season !== null) room.setSeason?.(this.season, true);
    if (this.tageszeit !== null) room.setTimeOfDay?.(this.tageszeit);
    const c = room.colliders || [];
    this._raumGrenzen(c, room.bounds);
    this.kamera.colliders = c;
    this._umgebung();
    this._sammleLichter();
    this._schattenNach = 3;
  }

  /** Innenmaß des Raums aus den Wandhindernissen ableiten (lange Kästen, die nicht über die Mitte reichen). */
  _raumGrenzen(kaesten, vorgabe) {
    const k = this.kamera.kaefig;
    if (vorgabe?.isBox3) { k.copy(vorgabe); return; }
    let x0 = -Infinity, x1 = Infinity, z0 = -Infinity, z1 = Infinity;
    for (const b of kaesten) {
      if (b.max.y - b.min.y < 1.8) continue;
      const lx = b.max.x - b.min.x, lz = b.max.z - b.min.z;
      if (lz > 3) { if (b.max.x < -1.5) x0 = Math.max(x0, b.max.x); if (b.min.x > 1.5) x1 = Math.min(x1, b.min.x); }
      if (lx > 3) { if (b.max.z < -1.5) z0 = Math.max(z0, b.max.z); if (b.min.z > 1.5) z1 = Math.min(z1, b.min.z); }
    }
    if (Number.isFinite(x0)) k.min.x = x0;
    if (Number.isFinite(x1)) k.max.x = x1;
    if (Number.isFinite(z0)) k.min.z = z0;
    if (Number.isFinite(z1)) k.max.z = z1;
  }

  _umgebung() {
    this.clock.group.updateMatrixWorld(true);
    const box = this.clock.group.visible ? new THREE.Box3().setFromObject(this.clock.group) : null;
    this.physik.setUmgebung(this.room.colliders || [], this.kamera.kaefig, box);
  }

  _sammleLichter() {
    this._lichter.length = 0;
    this.scene.traverse((o) => { if (o.isLight && o.shadow) this._lichter.push(o); });
    this._lichtStand = new Float64Array(this._lichter.length * 8).fill(NaN);
  }

  /** Hat sich ein schattenwerfendes Licht (Sonnenstand, Jahreszeit) geändert? */
  _lichtGeaendert() {
    let neu = false;
    const s = this._lichtStand;
    for (let i = 0, k = 0; i < this._lichter.length; i++) {
      const l = this._lichter[i], e = l.matrixWorld.elements, t = l.target ? l.target.matrixWorld.elements : null;
      for (let j = 0; j < 8; j++, k++) {
        const w = j < 3 ? e[12 + j] : j < 6 ? (t ? t[12 + j - 3] : 0) : j === 6 ? (l.castShadow && l.visible && l.intensity > 0 ? 1 : 0) : (l.shadow.camera.right || 0);
        if (!(Math.abs(s[k] - w) < 1e-4)) { s[k] = w; neu = true; }
      }
    }
    return neu;
  }

  /** Alle Shader und Texturen vorab auf die Grafikkarte bringen. */
  async _waermeAuf(melde = () => {}) {
    const { renderer, kette, scene, camera, marken } = this;
    this.kamera.sprung(); this.kamera.schritt(0);
    this.room.update?.(0, this._zeit);
    const uhr = this.clock.group.visible, mark = marken.mesh.visible;
    this.clock.group.visible = true; marken.mesh.visible = true;
    kette.setzeZielFuerKompilierung();
    const warte = renderer.compileAsync(scene, camera).catch((e) => console.warn('Vorabkompilierung:', e));
    // Manche Treiber melden nie „fertig“ – dann übernimmt das erste echte Bild
    await Promise.race([warte, new Promise((r) => setTimeout(r, 20000))]);
    renderer.setRenderTarget(null); melde(0.6);
    if (this._verloren) return;
    renderer.shadowMap.needsUpdate = true;
    const cull = [];
    scene.traverse((o) => { if (o.frustumCulled) { cull.push(o); o.frustumCulled = false; } });
    kette.rendere(scene, camera, true);
    for (const o of cull) o.frustumCulled = true;
    melde(0.9);
    this.clock.group.visible = uhr; marken.mesh.visible = mark;
    marken.schritt(0, 0, kette.direkt);
    renderer.shadowMap.needsUpdate = true; this._schattenNach = 2;
    kette.rendere(scene, camera);
    melde(1);
  }

  async _nachVerlust() {
    // Inhalte von Render-Zielen (Umgebungslicht, Schatten) sind weg: Teile neu aufbauen
    const lauf = ++this._aufbau;
    try {
      const alt = { factory: this.factory, board: this.board, clock: this.clock, room: this.room };
      const altB = alt.room; this.room = null;
      altB?.dispose?.(); altB?.group?.removeFromParent(); this.scene.environment = null;
      this.board.group.removeFromParent(); this.clock.group.removeFromParent();
      this.kette.setQuality(this.quality);
      const t = await this._ladeTeile(this.quality);
      if (this._zerstoert || lauf !== this._aufbau) return;
      this.figuren.setFactory(t.factory);
      this._setzeTeile(t);
      alt.factory.dispose?.(); alt.board.dispose?.(); alt.clock.dispose?.();
      this._verloren = false;
      await this._waermeAuf();
    } catch (e) { console.error('Wiederherstellung nach Kontextverlust fehlgeschlagen', e); this._sende('context', { state: 'fehler' }); return; }
    this._sende('context', { state: 'wiederhergestellt' });
    this._pruefeLauf();
  }

  // ---- Größe ----
  _messeGroesse() {
    const b = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || window.innerHeight;
    const pr = window.devicePixelRatio || 1;
    if (!b || !h || (b === this._b && h === this._h && pr === this._pr)) return;
    this._b = b; this._h = h; this._pr = pr;
    this.kette.setGroesse(b, h);
    this.kamera.setGroesse(b, h);
    if (this._bereit) { this.kamera.setRand({ ...this._randWunsch }); if (!this._raf && !this._verloren) { this.kamera.sprung(); this.kamera.schritt(0); this.kette.rendere(this.scene, this.camera); } }
  }

  /** Zusatz: vom Overlay verdeckte Ränder in CSS-Pixeln; Brett wird in die freie Fläche eingepasst. */
  setViewInsets(rand) { this._randWunsch = { ...rand }; this.kamera.setRand(rand || {}); }

  // ---- Schleife ----
  _pruefeLauf() {
    const an = this._bereit && !this._pausiert && !this._verloren && !this._zerstoert && !document.hidden;
    if (an) {
      this.figuren.verborgen = false;
      if (!this._raf) { this._letzte = 0; this._raf = requestAnimationFrame(this._bild); }
    } else {
      this._stoppe();
      if (this.figuren) { this.figuren.verborgen = true; this.figuren.spule(); }
      if (this.bedienung) { this.bedienung._alleLos(); this.bedienung._tastenLos(); }
      this._schattenNach = 2;
    }
  }
  _stoppe() { if (this._raf) cancelAnimationFrame(this._raf); this._raf = 0; }

  _bild(t) {
    if (this._zerstoert) return;
    this._raf = requestAnimationFrame(this._bild);
    const roh = this._letzte ? (t - this._letzte) / 1000 : 1 / 60;
    this._letzte = t;
    if (roh <= 0) return;
    this.kette.messeBild(roh);
    this.schritt(Math.min(roh, 0.1));
    this.kette.rendere(this.scene, this.camera);
  }

  /** Ein Simulationsschritt ohne Bildausgabe. */
  schritt(dt) {
    this._zeit += dt;
    this.kamera.schritt(dt);
    let bewegt = this.bedienung.schritt(dt);
    bewegt = this.figuren.schritt(dt) || bewegt;
    if (this._sturz) { this._sturzSchritt(dt); bewegt = true; }
    bewegt = this.physik.schritt(dt) || bewegt;
    this.marken.schritt(dt, this._zeit, this.kette.direkt);
    if (this.clock.group.visible) this.clock.update?.(dt);
    this.room.update?.(dt, this._zeit);
    this._kinoSchritt(dt);
    // Schatten nur bei Bewegung; danach noch zwei Bilder, damit der Endstand sicher stimmt.
    // Zusätzlich gemächlich nachführen, falls der Raum bewegte Schattenwerfer hat (Laub im Wind).
    if (bewegt || this._lichtGeaendert()) this._schattenNach = 2;
    this._schattenTakt += dt;
    const traege = this.room.dynamicShadows && this._schattenTakt > (this.quality === 'high' ? 0.05 : 0.12);
    if (this._schattenNach > 0 || traege) { this._schattenNach = Math.max(0, this._schattenNach - 1); this._schattenTakt = 0; this.renderer.shadowMap.needsUpdate = true; }
  }

  // ---- Vertrag: Stellung und Züge ----
  setPosition(fen, { animate = false } = {}) { this.figuren.setPosition(fen, animate); }

  playMove(move) {
    this.bedienung.bestaetige(move);
    return this.figuren.playMove(move);
  }
  undoMove(move, fenAfterUndo) { return this.figuren.undoMove(move, fenAfterUndo); }
  rejectMove() { this.bedienung.rejectMove(); }

  setInteractive(o) { this.bedienung.setInteractive(o || {}); }
  setHighlights(h = {}) {
    this.marken.setHighlights(h); this.bedienung.setPremove(h?.premove);
  }

  setOrientation(farbe, { animate = true } = {}) {
    this.orientation = farbe === 'b' ? 'b' : 'w';
    this.kamera.setFarbe(this.orientation, animate && !!this._raf);
  }

  setCameraMode(m) {
    if (!['sitz', 'oben', 'frei'].includes(m)) return;
    if (this.kamera.setModus(m)) { this._kinoEnde(); this.bedienung.modusGewechselt(m); this._sende('camera', { mode: m }); }
  }
  get cameraMode() { return this.kamera.modus; }

  setClock(whiteMs, blackMs, active = null) {
    const war = !!this._uhr;
    this._uhr = whiteMs == null && blackMs == null ? null : { w: whiteMs ?? 0, b: blackMs ?? 0, a: active };
    if (this._uhr) this.clock.setTimes(this._uhr.w, this._uhr.b, active);
    if (war !== !!this._uhr) { this.clock.group.visible = !!this._uhr; this._umgebung(); this._schattenNach = 2; }
    if (this._uhrAktiv !== active) { this._uhrAktiv = active; this._schattenNach = 12; }
  }

  setSeason(n, immediate = false) { this.season = clamp(Math.round(n) || 1, 1, 4); this.room.setSeason?.(this.season, immediate || !this._raf); this._schattenNach = 3; }
  setTimeOfDay(h) { this.tageszeit = h; this.room.setTimeOfDay?.(h); this._schattenNach = 3; }

  async setQuality(q) {
    if (!['low', 'medium', 'high'].includes(q) || q === this.quality) return;
    this.quality = q;
    this.kette.setQuality(q);
    this.room.setQuality?.(q); this._sammleLichter();
    this._schattenNach = 3;
    // Figuren, Brett und Uhr in neuer Güte nachladen; bis dahin bleiben die alten stehen
    const lauf = ++this._aufbau;
    const t = await this._ladeTeile(q);
    if (this._zerstoert || lauf !== this._aufbau || this._verloren) { t.factory.dispose?.(); t.board.dispose?.(); t.clock.dispose?.(); return; }
    const alt = { factory: this.factory, board: this.board, clock: this.clock };
    this.figuren.setFactory(t.factory);
    alt.board.group.removeFromParent(); alt.clock.group.removeFromParent();
    this._setzeTeile(t);
    alt.factory.dispose?.(); alt.board.dispose?.(); alt.clock.dispose?.();
  }

  /** Aufräumen: Brettfiguren exakt aufs Feld, lose und geschlagene Figuren zurück in ihre Reihen. */
  resetPieces() {
    if (this.bedienung.griff) this.bedienung._loslassen();
    this._richteKoenigAuf(false);
    this.figuren.ordne();
    if (this.figuren.verborgen) this.figuren.spule();
  }

  setPaused(an) { this._pausiert = !!an; this._pruefeLauf(); }

  // ---- Matt: König fällt ----
  /** Kippt den König physikalisch um. Die logische Stellung bleibt unverändert; setPosition/undoMove/playMove richtet ihn wieder auf. */
  toppleKing(color) {
    return this.figuren.reihe((fertig) => {
      let k = null;
      for (const p of this.figuren.felder.values()) if (p.type === 'k' && p.color === color) k = p;
      if (!k || this.figuren.sofort || k.koerper) { fertig(); return; }
      k.bew.halt();
      const s = this._sturz = { k, t: 0, dauer: 0.62, winkel: 0, phase: 0, fertig, ruhe: 0, achse: new THREE.Vector3(), dreh: new THREE.Vector3(), basis: k.node.position.clone(), gehoert: false };
      this._sturzRichtung(k, s);
      s.grenz = Math.atan2(k.radius, k.height * 0.33) + 0.05;
      k.gekippt = true;
      this.kamera.kinoPunkt.copy(k.node.position);
      if (this.kamera.modus === 'sitz') this.kamera.kino.ziel = 1;
      this._kinoRest = 4.5;
    }, () => { const s = this._sturz; if (s && !s.gemeldet) { s.gemeldet = true; s.fertig(); } });
  }

  _sturzRichtung(k, s) {
    // In die Richtung mit dem meisten Platz fallen
    let best = -Infinity, bx = 0, bz = 1;
    const x = k.node.position.x, z = k.node.position.z;
    for (let i = 0; i < 16; i++) {
      const w = i / 16 * Math.PI * 2 + 0.13, dx = Math.sin(w), dz = Math.cos(w);
      let frei = 0.2;
      for (const q of this.figuren.felder.values()) {
        if (q === k) continue;
        const rx = q.node.position.x - x, rz = q.node.position.z - z, l = rx * dx + rz * dz;
        if (l <= 0 || l > k.height + 0.02) continue;
        frei = Math.min(frei, Math.hypot(rx - dx * l, rz - dz * l));
      }
      const e = Math.max(Math.abs(x + dx * k.height), Math.abs(z + dz * k.height));
      const wert = Math.min(frei, 0.05) - (e > 0.23 ? 0.02 : 0) + 0.002 * Math.sin(i * 2.4);
      if (wert > best) { best = wert; bx = dx; bz = dz; }
    }
    s.dreh.set(bx, 0, bz); s.achse.crossVectors(OBEN, s.dreh);
  }

  _sturzSchritt(dt) {
    const s = this._sturz, k = s.k, n = k.node;
    s.t += dt;
    if (s.phase === 0) {
      // Fingerstoß: über die Fußkante kippen, bis der Schwerpunkt übersteht
      const u = Math.min(1, s.t / s.dauer), w = s.grenz * u * u;
      _q.setFromAxisAngle(s.achse, w);
      n.quaternion.copy(_q);
      _p.copy(s.dreh).multiplyScalar(-k.radius).applyQuaternion(_q);
      n.position.copy(s.basis).addScaledVector(s.dreh, k.radius).add(_p);
      if (u >= 1) {
        s.phase = 1; s.t = 0;
        const b = this.physik.neu(k), om = 2 * s.grenz / s.dauer;
        b.w.copy(s.achse).multiplyScalar(om);
        _p.copy(b.pos).sub(s.basis).addScaledVector(s.dreh, -k.radius);
        b.v.crossVectors(b.w, _p);
      }
      return;
    }
    const b = k.koerper;
    if (!b || !b.wach || s.t > 4) {
      if (!s.gemeldet) { s.gemeldet = true; s.fertig(); }
      this._sturz = null;
    }
  }

  _richteKoenigAuf(animiert = true) {
    const s = this._sturz; this._sturz = null;
    for (const p of this.figuren.felder.values()) {
      if (!p.gekippt) continue;
      p.gekippt = false;
      if (p.koerper) this.physik.entferne(p);
      if (animiert) this.figuren.bewege(p, _p.set(feldX(p.feld), 0, feldZ(p.feld)), { hub: 0.05 });
    }
    this._kinoEnde();
    if (s && !s.gemeldet) { s.gemeldet = true; s.fertig(); }
  }

  _stoss(k, staerke) {
    const p = k.piece;
    if (p.gekippt) { if (k.ersterStoss && k.achse.y < 0.5) this._klang('topple', Math.max(0.4, staerke), p); else k.ersterStoss = true; return; }
    if (staerke < 0.07 || k.gehalten) return;
    this._klang(staerke < 0.22 && k.achse.y > 0.95 ? 'place' : 'drop', staerke, p);
  }

  _kinoEnde() { this._kinoRest = 0; this.kamera.kino.ziel = 0; }
  _kinoSchritt(dt) {
    if (this._kinoRest > 0) { this._kinoRest -= dt; if (this._kinoRest <= 0) this._kinoEnde(); }
    const k = this.kamera.kino.wert;
    this.kette.dof = k < 0.02 ? 0 : k * 0.75;
    if (k >= 0.02) this.kette.fokus = Math.max(0.1, this.camera.position.distanceTo(this.kamera.kinoPunkt));
  }

  // ---- Auskunft (Zusätze für Tests und Overlay) ----
  /** Figurenteil des FEN aus der logischen bzw. sichtbaren Stellung. */
  getPlacement() { return this.figuren.placement(); }
  getVisiblePlacement() { return this.figuren.sichtbareStellung(); }
  /** Bildschirmpunkt (CSS-Pixel, relativ zum Fenster) eines Feldes in Höhe h. */
  squareToScreen(feld, h = 0) {
    if (!istFeld(feld)) return null;
    this.camera.updateMatrixWorld(true);
    _p.set((datei(feld) - 3.5) * FELD, h, (3.5 - reihe(feld)) * FELD).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (_p.x + 1) / 2 * r.width, y: r.top + (1 - _p.y) / 2 * r.height };
  }
  get dynamicResolution() { return this.kette.dynamisch; }
  set dynamicResolution(an) { this.kette.dynamisch = !!an; if (!an) { this.kette.skala = 1; this.kette.setGroesse(this._b, this._h); } }

  dispose() {
    if (this._zerstoert) return;
    this._zerstoert = true; this._stoppe(); this._ab.abort(); this._beobachter?.disconnect();
    this.bedienung?.dispose(); this.figuren?.dispose(); this.marken?.dispose();
    this.board?.dispose?.(); this.clock?.dispose?.(); this.factory?.dispose?.(); this.room?.dispose?.();
    this.kette.dispose();
  }
}
