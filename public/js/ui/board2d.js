import { h, s } from './dom.js';
import { figurBild } from './figuren2d.js';

const DATEIEN = 'abcdefgh';
const NAMEN = { p: 'Bauer', n: 'Springer', b: 'Läufer', r: 'Turm', q: 'Dame', k: 'König' };
const DAUER = 180;
const ZIEHSCHWELLE = { mouse: 3, pen: 5, touch: 7 };
const TOUCH_GROESSE = 1.7;

const spalte = (feld) => feld.charCodeAt(0) - 97;
const reihe = (feld) => feld.charCodeAt(1) - 49;
const feldAus = (d, r) => (d >= 0 && d < 8 && r >= 0 && r < 8 ? DATEIEN[d] + (r + 1) : null);
const istHell = (d, r) => (d + r) % 2 === 1;
const abstand = (a, b) => Math.hypot(spalte(a) - spalte(b), reihe(a) - reihe(b));

/** Stellung aus einer FEN: Map Feld -> 'wP'-artiger Schlüssel (Farbe + Typ klein). */
function liesFen(fen) {
  const karte = new Map();
  String(fen).split(' ')[0].split('/').forEach((zeile, i) => {
    let d = 0;
    for (const c of zeile) {
      if (c >= '1' && c <= '8') d += Number(c);
      else { const t = c.toLowerCase(); karte.set(feldAus(d, 7 - i), (c === t ? 'b' : 'w') + t); d++; }
    }
  });
  return karte;
}

/**
 * Flaches Brett von oben mit derselben Schnittstelle wie die 3D-Bühne.
 * Die Zuordnung Feld -> Figur (this.brett) ändert sich sofort und vollständig; Bewegung ist reine Anzeige.
 */
export class Board2D extends EventTarget {
  static async create({ container, quality = 'medium', onProgress } = {}) {
    const b = new Board2D(container, quality);
    onProgress?.(1);
    return b;
  }

  constructor(container) {
    super();
    this.container = container;
    this.brett = new Map(); // Feld -> { el, typ, farbe, feld }
    this.unten = 'w';
    this.farben = [];
    this.legalMoves = () => [];
    this.marken = { lastMove: null, check: null, hint: null, premove: null };
    this.gewaehlt = null;
    this.ziele = [];
    this.wartend = null; // Zug, der angezeigt, aber noch nicht bestätigt ist
    this.griff = null; // laufende Zeigergeste
    this.eigene = new Map(); // selbst gezeichnete Pfeile und Felder
    this.pausiert = false;
    this.zeiger = null; // Tastaturfeld
    this.uhren = new Set();
    this.ruhig = matchMedia('(prefers-reduced-motion: reduce)');
    this.#baue();
  }

  get dauer() { return this.ruhig.matches ? 0 : DAUER; }

  #baue() {
    this.felder = s('svg', { viewBox: '0 0 8 8', class: 'b2-ebene', 'shape-rendering': 'crispEdges', 'aria-hidden': 'true' });
    for (let d = 0; d < 8; d++) for (let r = 0; r < 8; r++) this.felder.append(s('rect', { x: d, y: 7 - r, width: 1, height: 1, class: istHell(d, r) ? 'b2-hell' : 'b2-dunkel' }));
    this.unterlage = s('svg', { viewBox: '0 0 8 8', class: 'b2-ebene', 'aria-hidden': 'true' });
    this.schrift = s('svg', { viewBox: '0 0 8 8', class: 'b2-ebene b2-schrift', 'aria-hidden': 'true' });
    this.punkte = s('svg', { viewBox: '0 0 8 8', class: 'b2-ebene', 'aria-hidden': 'true' });
    this.figuren = h('div', { class: 'b2-figuren', 'aria-hidden': 'true' });
    this.pfeile = s('svg', { viewBox: '0 0 8 8', class: 'b2-ebene b2-pfeile', 'aria-hidden': 'true' });
    this.ansage = h('span', { class: 'b2-ansage', 'aria-live': 'polite' });
    this.el = h('div', { class: 'b2', tabindex: '0', role: 'application', 'aria-label': 'Schachbrett' },
      this.felder, this.unterlage, this.schrift, this.punkte, this.figuren, this.pfeile, this.ansage);
    this.container.append(this.el);
    this.#beschrifte();

    this.beobachter = new ResizeObserver(() => this.#messe());
    this.beobachter.observe(this.container);
    this.#messe();

    this.hoerer = {
      pointerdown: (e) => this.#runter(e), pointermove: (e) => this.#bewegt(e), pointerup: (e) => this.#hoch(e),
      pointercancel: (e) => { if (e.pointerId === this.griff?.id) this.#brichAb(); },
      lostpointercapture: (e) => { if (e.pointerId === this.griff?.id) this.#brichAb(); },
      contextmenu: (e) => e.preventDefault(),
      mousedown: (e) => e.preventDefault(),
      keydown: (e) => this.#taste(e),
      blur: () => { this.zeiger = null; this.#zeichneUnterlage(); },
    };
    for (const [n, f] of Object.entries(this.hoerer)) this.el.addEventListener(n, f);
    this.fensterBlur = () => this.#brichAb();
    addEventListener('blur', this.fensterBlur);
  }

  /** Kantenlänge auf ganze Gerätepixel je Feld abrunden, damit alle Felder gleich groß und scharf sind. */
  #messe() {
    const breite = Math.min(this.container.clientWidth, this.container.clientHeight);
    if (!breite) return;
    const dpr = window.devicePixelRatio || 1;
    this.groesse = Math.floor((breite * dpr) / 8) * 8 / dpr;
    this.el.style.width = this.el.style.height = `${this.groesse}px`;
    const klein = this.groesse < 500;
    if (klein !== this.klein) { this.klein = klein; this.#beschrifte(); }
  }

  // ---- Koordinaten
  #ort(feld) { return this.unten === 'w' ? [spalte(feld), 7 - reihe(feld)] : [7 - spalte(feld), reihe(feld)]; }

  #feldBei(x, y) {
    const k = this.el.getBoundingClientRect();
    const a = Math.floor(((x - k.left) / k.width) * 8); const b = Math.floor(((y - k.top) / k.height) * 8);
    return this.unten === 'w' ? feldAus(a, 7 - b) : feldAus(7 - a, b);
  }

  #pan(feld) { return Math.round(((this.#ort(feld)[0] - 3.5) / 3.5) * 60) / 100; }

  #ton(kind, feld, extra = {}) {
    if (this.pausiert) return;
    this.dispatchEvent(new CustomEvent('sound', { detail: { kind, strength: 1, ...(feld ? { pan: this.#pan(feld) } : {}), ...extra } }));
  }

  #spaeter(ms, fn) {
    if (ms <= 0) { fn(); return; }
    const u = setTimeout(() => { this.uhren.delete(u); fn(); }, ms);
    this.uhren.add(u);
  }

  #warte(ms) { return ms <= 0 ? Promise.resolve() : new Promise((r) => { setTimeout(r, ms); }); }

  // ---- Figuren
  #neu(typ, farbe, feld) {
    const f = { el: h('div', { class: 'b2-figur' }), typ: null, farbe, feld };
    this.#setzeTyp(f, typ);
    this.#stelle(f, false);
    this.figuren.append(f.el);
    return f;
  }

  #setzeTyp(f, typ) {
    if (f.typ === typ) return;
    f.typ = typ;
    f.el.style.backgroundImage = figurBild(typ, f.farbe);
  }

  /** Figur an ihr logisches Feld (oder an `feld`) bringen. */
  #stelle(f, animiert, feld = f.feld) {
    const [x, y] = this.#ort(feld);
    f.el.classList.remove('b2-gezogen');
    f.el.style.width = f.el.style.height = '';
    f.el.classList.toggle('b2-gleitet', animiert && this.dauer > 0);
    f.el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    f.sicht = feld;
  }

  #entferne(f, nach = 0) {
    f.el.classList.add('b2-weg');
    this.#spaeter(nach, () => f.el.remove());
  }

  #alleNeuStellen(animiert) { for (const f of this.brett.values()) if (this.griff?.figur !== f) this.#stelle(f, animiert, this.wartend?.figur === f ? this.wartend.to : f.feld); }

  #stimmt(fen) {
    if (!fen) return true;
    const soll = liesFen(fen);
    if (soll.size !== this.brett.size) return false;
    for (const [feld, k] of soll) { const f = this.brett.get(feld); if (!f || f.farbe + f.typ !== k) return false; }
    return true;
  }

  /** Bringt das Brett exakt auf die FEN. Liefert die Zahl der bewegten, neuen und entfernten Figuren. */
  #gleicheAb(fen, animiert) {
    const soll = liesFen(fen);
    const neu = new Map();
    const frei = [];
    for (const [feld, f] of this.brett) {
      if (soll.get(feld) === f.farbe + f.typ) { neu.set(feld, f); soll.delete(feld); } else frei.push(f);
    }
    const bewegt = [];
    const paare = [];
    for (const [feld, k] of soll) for (const f of frei) if (f.farbe + f.typ === k) paare.push([abstand(feld, f.feld), feld, f]);
    paare.sort((a, b) => a[0] - b[0]);
    const vergeben = new Set();
    for (const [, feld, f] of paare) {
      if (!soll.has(feld) || vergeben.has(f)) continue;
      vergeben.add(f); soll.delete(feld);
      f.feld = feld; neu.set(feld, f); bewegt.push(f);
    }
    const weg = frei.filter((f) => !vergeben.has(f));
    const dazu = [...soll].map(([feld, k]) => { const f = this.#neu(k[1], k[0], feld); neu.set(feld, f); return f; });
    this.brett = neu;
    if (this.griff?.figur && !this.brett.has(this.griff.figur.feld)) this.#vergissGriff();
    if (weg.includes(this.griff?.figur) || bewegt.includes(this.griff?.figur)) this.#vergissGriff();
    for (const f of weg) this.#entferne(f, animiert ? this.dauer : 0);
    for (const f of neu.values()) {
      if (f === this.griff?.figur) continue;
      f.el.classList.remove('b2-weg');
      if (f.sicht !== f.feld || f.el.classList.contains('b2-gezogen')) this.#stelle(f, animiert);
    }
    if (animiert && this.dauer) for (const f of dazu) f.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: this.dauer });
    return { bewegt, weg, dazu };
  }

  setPosition(fen, { animate = false } = {}) {
    if (this.tot) return;
    this.#vergissWartend();
    const { bewegt, weg, dazu } = this.#gleicheAb(fen, animate);
    if (animate && bewegt.length + weg.length + dazu.length > 0) {
      const ziel = (bewegt[0] || dazu[0] || weg[0]).feld;
      if (bewegt.length + dazu.length > 4) this.#ton('setup');
      else this.#ton(weg.length === 1 && bewegt.length === 1 ? 'capture' : 'place', ziel, { strength: 0.6 });
    }
    this.eigene.clear();
    this.#auswahlPruefen();
    this.#zeichneAlles();
  }

  playMove(zug) {
    if (this.tot) return Promise.resolve();
    // Sollte die Anzeige je von der Partie abweichen, gilt immer die FEN.
    if (zug.before && !this.#stimmt(zug.before)) { this.#vergissWartend(); this.#gleicheAb(zug.before, false); }
    const f = this.brett.get(zug.from);
    if (!f) { if (zug.after) this.setPosition(zug.after, { animate: true }); return Promise.resolve(); }

    const schonDort = this.wartend?.figur === f && this.wartend.to === zug.to;
    const restzeit = schonDort ? Math.max(0, this.wartend.bis - performance.now()) : this.dauer;
    if (!schonDort) this.#vergissWartend();
    this.wartend = null;
    if (this.griff?.figur === f) this.#vergissGriff();

    const flags = zug.flags || '';
    const opferFeld = flags.includes('e') ? zug.to[0] + zug.from[1] : zug.to;
    const opfer = this.brett.get(opferFeld);
    if (opfer && opfer !== f) {
      this.brett.delete(opferFeld);
      if (this.griff?.figur === opfer) this.#vergissGriff();
      this.#entferne(opfer, restzeit + 40);
    }
    this.brett.delete(zug.from);
    f.feld = zug.to;
    this.brett.set(zug.to, f);
    f.el.classList.remove('b2-weg');
    this.figuren.append(f.el); // ziehende Figur liegt oben
    this.#stelle(f, !schonDort || restzeit > 0);

    const rochade = flags.includes('k') || flags.includes('q');
    if (rochade) {
      const r = zug.from[1];
      const [von, nach] = flags.includes('k') ? [`h${r}`, `f${r}`] : [`a${r}`, `d${r}`];
      const turm = this.brett.get(von);
      if (turm) { this.brett.delete(von); turm.feld = nach; this.brett.set(nach, turm); this.#stelle(turm, true); }
    }
    if (zug.promotion) {
      if (restzeit > 0) { f.typ = zug.promotion; this.#spaeter(restzeit, () => { f.el.style.backgroundImage = figurBild(f.typ, f.farbe); }); }
      else this.#setzeTyp(f, zug.promotion);
    }
    if (zug.after && !this.#stimmt(zug.after)) this.#gleicheAb(zug.after, false);

    const kind = zug.promotion ? 'promote' : rochade ? 'castle' : opfer ? 'capture' : 'place';
    this.#spaeter(restzeit * 0.85, () => this.#ton(kind, zug.to, { piece: zug.promotion || zug.piece, color: zug.color }));
    this.eigene.clear();
    this.#auswahlPruefen();
    this.#zeichneAlles();
    return this.#warte(Math.max(restzeit, rochade ? this.dauer : 0));
  }

  undoMove(zug, fenDanach) {
    if (this.tot) return Promise.resolve();
    this.#vergissWartend();
    const f = this.brett.get(zug.to);
    if (f && !this.brett.has(zug.from)) {
      if (this.griff) this.#vergissGriff();
      this.brett.delete(zug.to);
      if (zug.promotion) this.#setzeTyp(f, 'p');
      f.feld = zug.from;
      this.brett.set(zug.from, f);
      this.figuren.append(f.el);
      this.#stelle(f, true);
      const flags = zug.flags || '';
      if (zug.captured) {
        const feld = flags.includes('e') ? zug.to[0] + zug.from[1] : zug.to;
        this.brett.set(feld, this.#neu(zug.captured, zug.color === 'w' ? 'b' : 'w', feld));
        this.figuren.append(f.el);
      }
      if (flags.includes('k') || flags.includes('q')) {
        const r = zug.from[1];
        const [von, nach] = flags.includes('k') ? [`f${r}`, `h${r}`] : [`d${r}`, `a${r}`];
        const turm = this.brett.get(von);
        if (turm) { this.brett.delete(von); turm.feld = nach; this.brett.set(nach, turm); this.#stelle(turm, true); }
      }
      this.#ton('place', zug.from, { strength: 0.7, piece: zug.piece, color: zug.color });
    }
    if (fenDanach && !this.#stimmt(fenDanach)) this.#gleicheAb(fenDanach, true);
    this.eigene.clear();
    this.#auswahlPruefen();
    this.#zeichneAlles();
    return this.#warte(this.dauer);
  }

  rejectMove() {
    if (!this.wartend) return;
    this.#vergissWartend(true);
    this.#zeichneAlles();
  }

  #vergissWartend(animiert = false) {
    const w = this.wartend;
    if (!w) return;
    this.wartend = null;
    w.opfer?.el.classList.remove('b2-weg');
    if (this.brett.get(w.figur.feld) === w.figur) this.#stelle(w.figur, animiert);
  }

  setOrientation(farbe, { animate = false } = {}) {
    if ((farbe !== 'w' && farbe !== 'b') || farbe === this.unten) return;
    this.#brichAb();
    this.unten = farbe;
    this.#alleNeuStellen(animate);
    this.#beschrifte();
    this.#zeichneAlles();
  }

  setInteractive({ colors = [], legalMoves } = {}) {
    this.farben = colors;
    this.legalMoves = legalMoves || (() => []);
    if (this.griff?.figur && !colors.includes(this.griff.figur.farbe)) this.#brichAb();
    this.#auswahlPruefen();
    this.#zeichneAlles();
  }

  setHighlights(marken = {}) {
    this.marken = { ...this.marken, ...marken };
    this.#zeichneUnterlage();
    this.#zeichnePfeile();
  }

  setPaused(aus) {
    if (aus && !this.pausiert) this.#brichAb();
    this.pausiert = Boolean(aus);
  }

  // Nur in 3D sinnvoll; hier bewusst ohne Wirkung.
  setClock() {}
  setSeason() {}
  setQuality() {}
  setCameraMode() {}
  resetPieces() { this.#alleNeuStellen(false); }
  toppleKing(farbe) {
    for (const f of this.brett.values()) if (f.typ === 'k' && f.farbe === farbe) this.#ton('topple', f.feld, { piece: 'k', color: farbe });
    return Promise.resolve();
  }

  dispose() {
    this.tot = true;
    for (const u of this.uhren) clearTimeout(u);
    this.uhren.clear();
    this.beobachter.disconnect();
    removeEventListener('blur', this.fensterBlur);
    this.el.remove();
    delete this.container.dataset.umwandlung;
  }

  // ---- Auswahl
  #waehle(feld) {
    if (feld === this.gewaehlt) return;
    this.gewaehlt = feld;
    this.ziele = feld ? this.legalMoves(feld) || [] : [];
    this.#zeichneUnterlage();
    this.#zeichnePunkte();
    this.dispatchEvent(new CustomEvent('select', { detail: { square: feld } }));
  }

  #auswahlPruefen() {
    const feld = this.gewaehlt;
    if (!feld) return;
    const f = this.brett.get(feld);
    if (!f || !this.farben.includes(f.farbe)) this.#waehle(null);
    else this.ziele = this.legalMoves(feld) || [];
  }

  /** Legales Ziel; beim Ziehen gilt auch der eigene Turm als Rochadeziel. */
  #zielZug(von, nach, ziehend) {
    if (!nach || von === nach) return null;
    const direkt = this.ziele.find((z) => z.to === nach);
    if (direkt || !ziehend) return direkt || null;
    const f = this.brett.get(von); const t = this.brett.get(nach);
    if (f?.typ !== 'k' || t?.typ !== 'r' || t.farbe !== f.farbe) return null;
    return this.ziele.find((z) => (z.flags || '').includes(nach[0] === 'h' ? 'k' : 'q') && spalte(z.to) !== spalte(von)) || null;
  }

  #ziehe(zug, von, sofort) {
    const figur = this.brett.get(von);
    const { to } = zug;
    const opferFeld = (zug.flags || '').includes('e') ? to[0] + von[1] : to;
    const opfer = this.brett.get(opferFeld);
    const promotionNeeded = figur.typ === 'p' && (to[1] === '8' || to[1] === '1');
    this.#waehle(null);
    this.eigene.clear();
    this.figuren.append(figur.el);
    this.#stelle(figur, !sofort, to);
    this.wartend = { figur, from: von, to, opfer: opfer && opfer !== figur ? opfer : null, bis: performance.now() + (sofort ? 0 : this.dauer) };
    this.wartend.opfer?.el.classList.add('b2-weg');
    // Der Umwandlungsdialog legt sich an die Spalte des Bauern.
    const [x, y] = this.#ort(to);
    this.container.dataset.umwandlung = `${x},${y}`;
    this.dispatchEvent(new CustomEvent('move', { detail: { from: von, to, promotionNeeded } }));
    this.#zeichneAlles();
  }

  // ---- Zeiger
  #runter(e) {
    if (this.pausiert || this.griff) { if (this.griff && e.pointerId !== this.griff.id && this.griff.art === 'touch') this.#brichAb(); return; }
    const feld = this.#feldBei(e.clientX, e.clientY);
    if (!feld) return;
    if (e.button === 2) {
      this.griff = { id: e.pointerId, zeichnen: true, von: feld, bis: feld, klasse: e.shiftKey ? 'rot' : 'gelb' };
      this.#fange(e);
      return;
    }
    if (e.button !== 0) return;
    if (this.eigene.size) { this.eigene.clear(); this.#zeichnePfeile(); }
    if (this.wartend) return;
    const f = this.brett.get(feld);
    const zug = this.gewaehlt && this.#zielZug(this.gewaehlt, feld, false);
    if (zug) { this.#ziehe(zug, this.gewaehlt, false); return; }
    if (!f || !this.farben.includes(f.farbe)) { this.#waehle(null); return; }
    const warGewaehlt = this.gewaehlt === feld;
    this.#waehle(feld);
    if (!warGewaehlt) this.#ton('pick', feld, { piece: f.typ, color: f.farbe });
    this.griff = { id: e.pointerId, art: e.pointerType, figur: f, von: feld, x: e.clientX, y: e.clientY, warGewaehlt, zieht: false, ueber: null };
    this.#fange(e);
  }

  #fange(e) { try { this.el.setPointerCapture(e.pointerId); } catch { /* Zeiger schon weg */ } }

  #bewegt(e) {
    const g = this.griff;
    if (!g || e.pointerId !== g.id) return;
    if (g.zeichnen) {
      const feld = this.#feldBei(e.clientX, e.clientY);
      if (feld !== g.bis) { g.bis = feld; this.#zeichnePfeile(); }
      return;
    }
    if (!g.zieht) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < (ZIEHSCHWELLE[g.art] ?? 4)) return;
      g.zieht = true;
      this.figuren.append(g.figur.el);
      g.figur.el.classList.remove('b2-gleitet');
      g.figur.el.classList.add('b2-gezogen');
      this.el.classList.add('b2-zieht');
    }
    const k = this.el.getBoundingClientRect();
    const feldPx = k.width / 8;
    const gross = feldPx * (g.art === 'touch' ? TOUCH_GROESSE : 1.08);
    // Mit dem Finger steht die Figur darüber, sonst mittig unter dem Zeiger.
    const oben = g.art === 'touch' ? gross * 0.98 : gross / 2;
    g.figur.el.style.width = g.figur.el.style.height = `${gross}px`;
    g.figur.el.style.transform = `translate(${e.clientX - k.left - gross / 2}px, ${e.clientY - k.top - oben}px)`;
    const feld = this.#feldBei(e.clientX, e.clientY);
    if (feld !== g.ueber) { g.ueber = feld; this.#zeichnePunkte(); }
  }

  #hoch(e) {
    const g = this.griff;
    if (!g || e.pointerId !== g.id) return;
    if (g.zeichnen) {
      this.griff = null;
      if (g.bis) {
        const k = `${g.von}${g.bis}`;
        if (this.eigene.get(k)?.klasse === g.klasse) this.eigene.delete(k);
        else this.eigene.set(k, { von: g.von, bis: g.bis, klasse: g.klasse });
      }
      this.#zeichnePfeile();
      return;
    }
    this.#bewegt(e);
    this.griff = null;
    this.el.classList.remove('b2-zieht');
    if (!g.zieht) { if (g.warGewaehlt) this.#waehle(null); return; }
    const feld = this.#feldBei(e.clientX, e.clientY);
    const zug = this.#zielZug(g.von, feld, true);
    if (zug) { this.#ziehe(zug, g.von, true); return; }
    this.#stelle(g.figur, true);
    if (feld && feld !== g.von) this.#ton('illegal', g.von, { strength: 0.7, piece: g.figur.typ, color: g.figur.farbe });
    this.#zeichnePunkte();
  }

  #vergissGriff() {
    this.griff = null;
    this.el.classList.remove('b2-zieht');
    this.#zeichnePunkte();
  }

  #brichAb() {
    const g = this.griff;
    if (!g) return;
    this.#vergissGriff();
    if (g.figur && this.brett.get(g.figur.feld) === g.figur) this.#stelle(g.figur, true);
    this.#zeichnePfeile();
  }

  // ---- Tastatur: Pfeiltasten bewegen ein Feld, Enter/Leertaste wählt und zieht
  #taste(e) {
    if (this.pausiert) return;
    const schritt = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    const wahl = e.key === 'Enter' || e.key === ' ';
    if (!schritt && !wahl) return;
    e.preventDefault(); e.stopPropagation();
    if (!this.zeiger) this.zeiger = this.gewaehlt || (this.unten === 'w' ? 'e2' : 'e7');
    else if (schritt) {
      const v = this.unten === 'w' ? 1 : -1;
      this.zeiger = feldAus(spalte(this.zeiger) + schritt[0] * v, reihe(this.zeiger) + schritt[1] * v) || this.zeiger;
    } else if (!this.wartend) {
      const f = this.brett.get(this.zeiger);
      const zug = this.gewaehlt && this.#zielZug(this.gewaehlt, this.zeiger, false);
      if (zug) this.#ziehe(zug, this.gewaehlt, false);
      else if (f && this.farben.includes(f.farbe) && this.gewaehlt !== this.zeiger) { this.#waehle(this.zeiger); this.#ton('pick', this.zeiger, { piece: f.typ, color: f.farbe }); }
      else this.#waehle(null);
    }
    const f = this.brett.get(this.zeiger);
    this.ansage.textContent = `${this.zeiger}${f ? `, ${NAMEN[f.typ]} ${f.farbe === 'w' ? 'Weiß' : 'Schwarz'}` : ''}${this.gewaehlt === this.zeiger ? ', gewählt' : ''}`;
    this.#zeichneUnterlage();
  }

  // ---- Zeichnen
  #zeichneAlles() { this.#zeichneUnterlage(); this.#zeichnePunkte(); this.#zeichnePfeile(); }

  #beschrifte() {
    const teile = [];
    const g = this.klein ? 0.25 : 0.2; // auf kleinen Brettern verhältnismäßig größer
    this.schrift.style.fontSize = `${g}px`;
    for (let i = 0; i < 8; i++) {
      const r = this.unten === 'w' ? 7 - i : i; const d = this.unten === 'w' ? i : 7 - i;
      const links = this.unten === 'w' ? 0 : 7; const unten = this.unten === 'w' ? 0 : 7;
      teile.push(s('text', { x: 0.05, y: i + g + 0.02, class: istHell(links, r) ? 'b2-auf-hell' : 'b2-auf-dunkel' }, String(r + 1)));
      teile.push(s('text', { x: i + 0.955, y: 7.945, 'text-anchor': 'end', class: istHell(d, unten) ? 'b2-auf-hell' : 'b2-auf-dunkel' }, DATEIEN[d]));
    }
    this.schrift.replaceChildren(...teile);
  }

  #kachel(feld, klasse) { const [x, y] = this.#ort(feld); return s('rect', { x, y, width: 1, height: 1, class: klasse }); }

  #zeichneUnterlage() {
    const { lastMove, check, premove, hint } = this.marken;
    const t = [];
    if (lastMove) t.push(this.#kachel(lastMove.from, 'b2-letzter'), this.#kachel(lastMove.to, 'b2-letzter'));
    if (this.wartend) t.push(this.#kachel(this.wartend.from, 'b2-letzter'), this.#kachel(this.wartend.to, 'b2-letzter'));
    if (premove) t.push(this.#kachel(premove.from, 'b2-voraus'), this.#kachel(premove.to, 'b2-voraus'));
    if (hint) t.push(this.#kachel(hint.from, 'b2-tipp'), this.#kachel(hint.to, 'b2-tipp'));
    if (this.gewaehlt) t.push(this.#kachel(this.gewaehlt, 'b2-gewaehlt'));
    if (check && !this.wartend) {
      t.push(this.#kachel(check, 'b2-schach'));
    }
    if (this.zeiger) { const [x, y] = this.#ort(this.zeiger); t.push(s('rect', { x: x + 0.035, y: y + 0.035, width: 0.93, height: 0.93, class: 'b2-zeiger' })); }
    this.unterlage.replaceChildren(...t);
  }

  #zeichnePunkte() {
    const t = [];
    const gesehen = new Set();
    for (const z of this.gewaehlt ? this.ziele : []) {
      if (gesehen.has(z.to)) continue;
      gesehen.add(z.to);
      const [x, y] = this.#ort(z.to);
      const schlag = this.brett.has(z.to) || (z.flags || '').includes('e');
      t.push(s('circle', { cx: x + 0.5, cy: y + 0.5, r: schlag ? 0.44 : 0.155, class: schlag ? 'b2-ring' : 'b2-punkt' }));
    }
    const g = this.griff;
    if (g?.zieht && g.ueber) {
      const [x, y] = this.#ort(g.ueber);
      if (g.art === 'touch') t.push(s('circle', { cx: x + 0.5, cy: y + 0.5, r: 1, class: 'b2-finger' }));
      t.push(s('rect', { x: x + 0.03, y: y + 0.03, width: 0.94, height: 0.94, class: 'b2-ueber' }));
    }
    this.punkte.replaceChildren(...t);
  }

  #pfeil(von, bis, klasse) {
    const [x1, y1] = this.#ort(von).map((v) => v + 0.5); const [x2, y2] = this.#ort(bis).map((v) => v + 0.5);
    const l = Math.hypot(x2 - x1, y2 - y1); const ux = (x2 - x1) / l; const uy = (y2 - y1) / l;
    const p = (a, q) => `${(x1 + ux * a - uy * q).toFixed(3)} ${(y1 + uy * a + ux * q).toFixed(3)}`;
    const b = 0.085; const hals = l - 0.4;
    return s('path', { d: `M${p(0.3, b)}L${p(hals, b)}L${p(hals, 0.23)}L${p(l - 0.02, 0)}L${p(hals, -0.23)}L${p(hals, -b)}L${p(0.3, -b)}Z`, class: `b2-pfeil b2-pfeil-${klasse}` });
  }

  #zeichnePfeile() {
    const t = [];
    const zeige = ({ von, bis, klasse }) => {
      if (von !== bis) { t.push(this.#pfeil(von, bis, klasse)); return; }
      const [x, y] = this.#ort(von);
      t.push(s('rect', { x: x + 0.04, y: y + 0.04, width: 0.92, height: 0.92, class: `b2-feldmarke b2-feldmarke-${klasse}` }));
    };
    if (this.marken.hint) zeige({ von: this.marken.hint.from, bis: this.marken.hint.to, klasse: 'tipp' });
    for (const m of this.eigene.values()) zeige(m);
    const g = this.griff;
    if (g?.zeichnen && g.bis && g.bis !== g.von) zeige(g);
    this.pfeile.replaceChildren(...t);
  }

  /** Für Tests: aktuelle Belegung als FEN-Brettteil. */
  belegung() {
    const zeilen = [];
    for (let r = 7; r >= 0; r--) {
      let z = ''; let leer = 0;
      for (let d = 0; d < 8; d++) {
        const f = this.brett.get(feldAus(d, r));
        if (!f) { leer++; continue; }
        if (leer) { z += leer; leer = 0; }
        z += f.farbe === 'w' ? f.typ.toUpperCase() : f.typ;
      }
      zeilen.push(z + (leer || ''));
    }
    return zeilen.join('/');
  }
}
