// Figurenstand und Bewegung. `felder` ist die alleinige Wahrheit über die Brettstellung; Animationen sind nur Optik.
import * as THREE from 'three';
import { FELD, TISCH_Y, clamp, lerp, smooth, smoother, feldX, feldZ, datei, leseFen, schreibeFen, istFeld } from './stage-math.js';

const ANFANG = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
// Plätze der geschlagenen Figuren: hinten die schweren, vorne die Bauern
const PLATZ = { q: [0], r: [1, 2], b: [3, 4], n: [5, 6], k: [7], p: [8, 9, 10, 11, 12, 13, 14, 15] };
const HUB = { p: 0.026, b: 0.03, r: 0.028, q: 0.034, k: 0.03, n: 0.082 };
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
const gegner = (c) => (c === 'w' ? 'b' : 'w');
const gerade = (n) => Math.abs(n.quaternion.w) > 0.9999999;

class Bewegung {
  constructor() {
    this.p0 = new THREE.Vector3(); this.p1 = new THREE.Vector3(); this.q0 = new THREE.Quaternion(); this.q1 = new THREE.Quaternion();
    this.kipp = new THREE.Vector3(); this.aktiv = false; this.gelandet = true; this.lande = null; this.fertig = null; this.t = 0; this.dauer = 1; this.warte = 0;
  }
  halt() { this.aktiv = false; this.lande = null; this.fertig = null; }
}

export class Figuren {
  /** klang(kind, strength, piece): im Moment des Kontakts; wecke(x,z,r): lose Figuren in der Nähe aufwecken */
  constructor({ szene, factory, klang, wecke }) {
    this.gruppe = new THREE.Group(); this.gruppe.name = 'Figuren'; szene.add(this.gruppe);
    this.factory = factory; this.klang = klang; this.wecke = wecke;
    this.alle = new Set(); this.felder = new Map();
    this.ablage = { w: [], b: [] };                // ablage.w = von Weiß geschlagene (schwarze) Figuren
    this.reserve = { w: [], b: [] };               // umgewandelte Bauern neben dem Brett
    this.warteschlange = []; this.laufend = null; this.letzterRuf = -1e9; this.eile = 1;
    this.bewegt = false; this.sofort = false; this.verborgen = false;
    this.beiAenderung = null; this.vorZug = null; this.beiAbbruch = null; this.beiLoesen = null;
  }

  // ---- Figuren anlegen ----
  _neu(type, color) {
    const node = new THREE.Group();
    const p = { type, color, node, model: null, feld: null, ort: 'brett', platz: -1, halter: null, height: 0.05, radius: 0.015, bew: new Bewegung(), koerper: null, gezogen: false, wartet: false, nachfolger: null };
    this._modell(p);
    node.userData.piece = p;
    this.gruppe.add(node); this.alle.add(p);
    return p;
  }
  _modell(p) {
    if (p.model) p.node.remove(p.model);
    p.model = this.factory.create(p.type, p.color);
    p.height = p.model.userData.height || p.height; p.radius = p.model.userData.radius || p.radius;
    p.node.add(p.model);
    p.model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }
  setFactory(f) { this.factory = f; for (const p of this.alle) this._modell(p); this.bewegt = true; }
  _loesche(p) {
    if (p.koerper) this.beiLoesen?.(p);
    this.gruppe.remove(p.node); this.alle.delete(p); p.ort = 'weg'; p.feld = null; p.bew.halt();
  }

  placement() { return schreibeFen((f) => this.felder.get(f)); }

  /** Stellung aus den tatsächlichen 3D-Positionen (Selbstprüfung und Tests). */
  sichtbareStellung() {
    const m = new Map();
    for (const p of this.alle) {
      if (p.ort !== 'brett') continue;
      const n = p.node.position, d = Math.round(n.x / FELD + 3.5), r = Math.round(3.5 - n.z / FELD);
      const feld = String.fromCharCode(97 + d, 49 + r);
      if (!istFeld(feld) || m.has(feld) || Math.abs(n.y) > 1e-6 || Math.hypot(n.x - feldX(feld), n.z - feldZ(feld)) > 1e-6
        || !gerade(p.node) || !p.node.visible || p.node.scale.x !== 1) return `abweichend:${p.color}${p.type}@${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)}`;
      m.set(feld, p);
    }
    return schreibeFen((f) => m.get(f));
  }

  // ---- Plätze neben dem Brett ----
  platzOrt(farbe, i, out) {
    const s = farbe === 'w' ? 1 : -1;
    return out.set(s * (0.312 + (i % 4) * 0.041), TISCH_Y, s * (0.142 + Math.floor(i / 4) * 0.042));
  }
  reserveOrt(farbe, i, out) {
    const s = farbe === 'w' ? 1 : -1;
    return out.set(-s * (0.315 + (i % 3) * 0.041), TISCH_Y, s * (0.226 - Math.floor(i / 3) * 0.041));
  }
  _freierPlatz(farbe, type) {
    const a = this.ablage[farbe];
    for (const i of PLATZ[type]) if (!a[i]) return i;
    if (!a[7]) return 7;
    for (let i = 16; ; i++) if (!a[i]) return i;
  }
  /** Bucht die Figur in die Ablage und liefert den Ort (gemeinsamer Vektor!). */
  _inAblage(p, schlaeger) {
    const i = this._freierPlatz(schlaeger, p.type);
    this.ablage[schlaeger][i] = p; p.ort = 'ablage'; p.platz = i; p.feld = null; p.halter = schlaeger;
    return this.platzOrt(schlaeger, i, _v);
  }
  _inReserve(p) {
    const r = this.reserve[p.color]; let i = 0; while (r[i]) i++;
    r[i] = p; p.ort = 'reserve'; p.platz = i; p.feld = null; p.halter = p.color;
    return this.reserveOrt(p.color, i, _v);
  }
  _ausLager(p) {
    if (p.ort === 'ablage') this.ablage[p.halter][p.platz] = undefined;
    if (p.ort === 'reserve') this.reserve[p.color][p.platz] = undefined;
    p.platz = -1;
    if (p.koerper) this.beiLoesen?.(p);
  }
  _suche(liste, type, color) { let g = null; for (const p of liste) if (p && p.type === type && p.color === color) g = p; return g; }

  // ---- Bewegungen ----
  /** Startet die Bewegung zu ziel (wird kopiert). klang ist standardmäßig aus, damit je Vorgang nur ein Geräusch entsteht. */
  bewege(p, ziel, o = {}) {
    const b = p.bew;
    b.p0.copy(p.node.position); b.q0.copy(p.node.quaternion);
    b.p1.copy(ziel); b.q1.identity();
    const d = Math.hypot(b.p1.x - b.p0.x, b.p1.z - b.p0.z), nah = d < 0.028;
    b.dauer = o.dauer ?? (nah ? 0.17 : 0.36 + d * 0.62);
    b.warte = o.warte ?? 0; b.t = 0;
    b.hub = nah && !o.immerHub ? 0 : Math.max(0.008, (o.hub ?? 0.03) - Math.max(0, b.p0.y - b.p1.y));
    b.s0 = o.s0 ?? p.node.scale.x; b.s1 = o.s1 ?? 1;
    b.neige = nah ? 0 : Math.min(0.13, 0.05 + d * 0.22);
    if (d > 1e-5) b.kipp.set((b.p1.z - b.p0.z) / d, 0, -(b.p1.x - b.p0.x) / d); else b.kipp.set(1, 0, 0);
    b.klang = o.klang ?? null; b.kraft = o.kraft ?? 0.5; b.lande = o.lande ?? null; b.fertig = o.fertig ?? null;
    b.schweb = !!o.schweb;
    b.aktiv = true; b.gelandet = false;
    this.bewegt = true;
    if (this.sofort) this._ende(p);
  }

  _ende(p) {
    const b = p.bew;
    if (!b.aktiv) return;
    b.aktiv = false;
    p.node.position.copy(b.p1); p.node.quaternion.copy(b.q1); p.node.scale.setScalar(b.s1 || 0.001);
    this.bewegt = true;
    const f = b.fertig, l = b.lande; b.fertig = null; b.lande = null;
    if (!b.gelandet) { b.gelandet = true; l?.(); }
    f?.();
  }

  _schrittBewegung(p, dt) {
    const b = p.bew, n = p.node;
    if (b.warte > 0) { b.warte -= dt; if (b.warte > 0) return; dt = -b.warte; b.warte = 0; }
    b.t += dt;
    const u = Math.min(1, b.t / b.dauer);
    if (u < 1) {
      const w = smoother((u - 0.05) / 0.87);
      const steig = b.hub ? smooth(u / 0.4) : 0;
      // Absetzen mit Restschwung: zügig hinunter, kurz vor dem Holz abgebremst
      const f = clamp((u - 0.56) / 0.44, 0, 1), sink = 1 - f * f * (2.2 - 1.2 * f);
      const y = b.hub ? lerp(b.p0.y, b.p1.y, smooth(u * 1.15 - 0.15)) : lerp(b.p0.y, b.p1.y, u * u * (1.8 - 0.8 * u));
      n.position.set(lerp(b.p0.x, b.p1.x, w), y + b.hub * steig * sink, lerp(b.p0.z, b.p1.z, w));
      n.quaternion.slerpQuaternions(b.q0, b.q1, smooth(u / 0.7));
      if (b.neige) { _q.setFromAxisAngle(b.kipp, b.neige * Math.sin(w * Math.PI * 2) * smooth(u * 5)); n.quaternion.premultiply(_q); }
      n.scale.setScalar(Math.max(0.001, b.s1 < b.s0 ? lerp(b.s0, b.s1, smooth((u - 0.7) / 0.3)) : lerp(b.s0, b.s1, smooth(u / 0.25))));
      return;
    }
    if (!b.gelandet) {
      b.gelandet = true; n.position.copy(b.p1); n.scale.setScalar(b.s1 || 0.001);
      if (b.klang) this.klang(b.klang, b.kraft, p);
      const l = b.lande; b.lande = null; l?.();
      if (!b.aktiv || !b.gelandet) return;            // lande() hat eine neue Bewegung gestartet
    }
    // kurzes Nachwackeln auf dem Fuß
    const r = b.t - b.dauer;
    if (r >= 0.16 || b.schweb || !b.neige) { this._ende(p); return; }
    n.quaternion.copy(b.q1); _q.setFromAxisAngle(b.kipp, 0.02 * Math.exp(-r * 24) * Math.sin(r * 75)); n.quaternion.premultiply(_q);
  }

  schritt(dt) {
    this.bewegt = false;
    if (this.warteschlange.length > 8) { this.spule(); return true; }
    if (this.warteschlange.length) this.laufend?.eil?.();
    // Je mehr Züge warten, desto schneller läuft alles
    const tempo = this.eile * (1 + this.warteschlange.length * 1.3);
    for (const p of this.alle) if (p.bew.aktiv) { this._schrittBewegung(p, dt * tempo); this.bewegt = true; }
    return this.bewegt;
  }

  // ---- Warteschlange ----
  /** eil (optional): beendet einen Vorgang vorzeitig, der nicht aus Bewegungen besteht. */
  reihe(lauf, eil = null) {
    const jetzt = performance.now(), d = jetzt - this.letzterRuf; this.letzterRuf = jetzt;
    this.eile = d < 250 ? 2.6 : d < 500 ? 1.9 : d < 900 ? 1.35 : 1;
    return new Promise((resolve) => {
      this.warteschlange.push({ lauf, eil, resolve });
      if (this.verborgen) this.spule(); else this._naechster();
    });
  }
  _naechster() {
    while (!this.laufend && this.warteschlange.length) {
      const e = this.warteschlange.shift();
      this.laufend = e;
      let synchron = true;
      const fertig = () => { if (this.laufend !== e) return; this.laufend = null; e.resolve(true); if (!synchron) this._naechster(); };
      try { e.lauf(fertig); } catch (err) { console.error('Bühne: Zug nicht darstellbar', err); fertig(); }
      synchron = false;
    }
  }
  _alleEnden() { for (const p of [...this.alle]) if (p.bew.aktiv) this._ende(p); }
  /** Alles Ausstehende sofort und lautlos ausführen (Tab verborgen, Pause, Rückstau). */
  spule() {
    this.sofort = true;
    try {
      for (let i = 0; i < 2000 && (this.laufend || this.warteschlange.length); i++) { this._alleEnden(); this.laufend?.eil?.(); if (!this.laufend) this._naechster(); }
      for (let i = 0; i < 4; i++) this._alleEnden();
    } finally { this.sofort = false; }
    this.bewegt = true;
  }
  _abbruch() {
    const offen = this.warteschlange; this.warteschlange = [];
    const l = this.laufend; this.laufend = null;
    for (const p of [...this.alle]) { p.bew.halt(); if (p.ort === 'weg-bald') this._loesche(p); }
    this.beiAbbruch?.();
    l?.resolve(false); for (const e of offen) e.resolve(false);
  }

  // ---- Stellung hart setzen ----
  setPosition(fen, animate = false) {
    const soll = leseFen(fen);                         // wirft bei ungültigem FEN, bevor etwas verändert wird
    this._abbruch();
    this._gleicheAb(soll, animate && !this.verborgen);
    this.beiAenderung?.();
  }

  _gleicheAb(soll, animate) {
    // Zielplätze: Brett, dazu geschlagene und umgewandelte Figuren aus der fehlenden Grundausstattung
    const ziele = [];
    const zahl = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 } };
    for (const [feld, s] of soll) { ziele.push({ ort: 'brett', feld, color: s[0], type: s[1], p: null }); zahl[s[0]][s[1]]++; }
    for (const c of ['w', 'b']) {
      let um = 0;
      for (const t of ['q', 'r', 'b', 'n']) {
        um += Math.max(0, zahl[c][t] - ANFANG[t]);
        for (let i = zahl[c][t]; i < ANFANG[t]; i++) ziele.push({ ort: 'ablage', color: c, type: t, p: null });
      }
      const fehlt = Math.max(0, 8 - zahl[c].p), u = Math.min(um, fehlt);
      for (let i = 0; i < fehlt; i++) ziele.push({ ort: i < u ? 'reserve' : 'ablage', color: c, type: 'p', p: null });
    }
    const passt = (p, z) => p.type === z.type && p.color === z.color;
    const frei = new Set(this.alle);
    // 1. richtig stehende Brettfiguren behalten, 2. Lagerfiguren behalten, 3. nächste passende Figur
    for (const z of ziele) if (z.ort === 'brett') { const p = this.felder.get(z.feld); if (p && frei.has(p) && passt(p, z)) { z.p = p; frei.delete(p); } }
    for (const z of ziele) if (z.ort !== 'brett') for (const p of frei) if (p.ort === z.ort && passt(p, z)) { z.p = p; frei.delete(p); break; }
    for (const z of ziele) if (!z.p) {
      let best = null, bd = 1e9;
      const x = z.feld ? feldX(z.feld) : 0.4, y = z.feld ? feldZ(z.feld) : 0;
      for (const p of frei) if (passt(p, z)) { const d = Math.hypot(p.node.position.x - x, p.node.position.z - y) + (p.ort === 'brett' ? 0 : 0.3); if (d < bd) { bd = d; best = p; } }
      if (best) { z.p = best; frei.delete(best); }
    }
    for (const p of frei) this._loesche(p);
    this.felder.clear();
    this.ablage = { w: [], b: [] }; this.reserve = { w: [], b: [] };
    for (const z of ziele) if (z.p && z.ort === z.p.ort) {
      if (z.ort === 'ablage') this.ablage[z.p.halter][z.p.platz] = z.p;
      else if (z.ort === 'reserve') this.reserve[z.p.color][z.p.platz] = z.p;
    }
    let bewegte = 0, erste = null;
    for (const z of ziele) {
      const neu = !z.p, p = z.p || this._neu(z.type, z.color);
      p.gezogen = false; p.wartet = false; p.nachfolger = null; p.node.visible = true;
      const bleibt = !neu && p.ort === z.ort && z.ort !== 'brett';
      if (!bleibt && p.koerper) this.beiLoesen?.(p);
      p.bew.halt();
      if (z.ort === 'brett') { p.ort = 'brett'; p.feld = z.feld; p.platz = -1; this.felder.set(z.feld, p); _v.set(feldX(z.feld), 0, feldZ(z.feld)); }
      else if (bleibt) {
        if (p.koerper) continue;                       // vom Spieler hingelegt: liegen lassen
        if (z.ort === 'ablage') this.platzOrt(p.halter, p.platz, _v); else this.reserveOrt(p.color, p.platz, _v);
      } else if (z.ort === 'ablage') this._inAblage(p, gegner(z.color)); else this._inReserve(p);
      const n = p.node;
      if (animate && !neu && (n.position.distanceToSquared(_v) > 1e-12 || !gerade(n))) { this.bewege(p, _v, { hub: 0.05 }); bewegte++; if (!erste || p.bew.dauer < erste.bew.dauer) erste = p; }
      else { n.position.copy(_v); n.quaternion.identity(); n.scale.setScalar(1); }
    }
    // Ein einziges Geräusch beim ersten Aufsetzen
    if (erste) { erste.bew.klang = bewegte > 5 ? 'setup' : 'place'; erste.bew.kraft = 0.5; }
    this.bewegt = true;
  }

  /** Prüft gegen einen FEN und gleicht bei Abweichung hart ab. */
  _pruefe(fen) {
    if (!fen) return true;
    const teil = fen.split(' ')[0];
    if (this.placement() === teil) return true;
    this._gleicheAb(leseFen(teil), false);
    return false;
  }

  // ---- Züge ----
  playMove(z) { return this.reihe((fertig) => this._zug(z, fertig)); }

  _zug(z, fertig) {
    this._pruefe(z.before);
    this.vorZug?.(z);
    const p = this.felder.get(z.from);
    const schluss = () => { this.beiAenderung?.(); fertig(); };
    if (!p || !istFeld(z.to)) { this._pruefe(z.after); schluss(); return; }
    let offen = 1;                                     // 1 = Haltegriff bis alles gestartet ist
    const eins = () => { if (--offen === 0) schluss(); };

    const rochade = p.type === 'k' && Math.abs(datei(z.to) - datei(z.from)) === 2;
    let opferFeld = z.to, opfer = this.felder.get(z.to) || null;
    if (!opfer && p.type === 'p' && datei(z.from) !== datei(z.to)) { opferFeld = z.to[0] + z.from[1]; opfer = this.felder.get(opferFeld) || null; }
    if (opfer === p) opfer = null;
    const umw = z.promotion && p.type === 'p' ? z.promotion : null;

    p.gezogen = false;
    this.felder.delete(z.from); if (opfer) this.felder.delete(opferFeld);
    this.felder.set(z.to, p); p.feld = z.to;
    const nah = Math.hypot(p.node.position.x - feldX(z.to), p.node.position.z - feldZ(z.to)) < 0.03;
    if (umw) {
      // Logisch sofort umwandeln, damit `felder` nie hinterherhinkt; sichtbar erst nach dem Aufsetzen des Bauern
      const n = this._neu(umw, p.color); n.feld = z.to; n.node.visible = false; n.wartet = true;
      n.node.position.copy(p.node.position);
      this.felder.set(z.to, n); p.ort = 'umwandlung'; p.feld = null; p.nachfolger = n;
    }
    if (opfer) {
      const o = this._inAblage(opfer, p.color);
      this.wecke(o.x, o.z, 0.06);
      this.bewege(opfer, o, { hub: 0.1 });
    }
    if (rochade) {
      const kurz = datei(z.to) > datei(z.from), r = z.from[1];
      const tv = (kurz ? 'h' : 'a') + r, tn = (kurz ? 'f' : 'd') + r, turm = this.felder.get(tv);
      if (turm && turm.type === 'r' && turm.color === p.color) {
        this.felder.delete(tv); this.felder.set(tn, turm); turm.feld = tn; offen++;
        this.bewege(turm, _v.set(feldX(tn), 0, feldZ(tn)), { hub: 0.112, dauer: 0.58, warte: nah ? 0 : 0.14, lande: eins });
      }
    }
    offen++;
    this.bewege(p, _v.set(feldX(z.to), 0, feldZ(z.to)), {
      hub: HUB[p.type], warte: opfer ? (nah ? 0.16 : 0.1) : 0,
      klang: opfer ? 'capture' : rochade ? 'castle' : umw ? null : 'place', kraft: opfer ? 0.85 : 0.45 + (p.height - 0.045) * 5,
      lande: umw ? () => this._wandle(p, z.to, eins) : eins,
    });
    eins();
    if (!this._pruefe(z.after)) schluss();
  }

  _wandle(p, feld, fertig) {
    const n = p.nachfolger; p.nachfolger = null;
    const o = this._inReserve(p);
    this.wecke(o.x, o.z, 0.06);
    n.node.visible = true; n.wartet = false;
    n.node.position.copy(o); n.node.quaternion.identity(); n.node.scale.setScalar(0.001);
    this.bewege(p, o, { hub: 0.09 });
    this.bewege(n, _v.set(feldX(feld), 0, feldZ(feld)), { hub: 0.12, warte: 0.12, klang: 'promote', kraft: 0.7, lande: fertig });
  }

  undoMove(z, fen) { return this.reihe((fertig) => this._zurueck(z, fen, fertig)); }

  _zurueck(z, fen, fertig) {
    this._pruefe(z.after);
    this.vorZug?.(null);
    const ziel = fen || z.before;
    const schluss = () => { this.beiAenderung?.(); fertig(); };
    let p = this.felder.get(z.to);
    if (!p) { this._pruefe(ziel); schluss(); return; }
    let offen = 1;
    const eins = () => { if (--offen === 0) schluss(); };
    p.gezogen = false;
    this.felder.delete(z.to);
    const rochade = p.type === 'k' && Math.abs(datei(z.to) - datei(z.from)) === 2;
    let warte = 0;
    if (z.promotion) {
      // Umgewandelte Figur geht vom Brett, der Bauer kehrt zurück
      const dame = p, bauer = this._suche(this.reserve[dame.color], 'p', dame.color) || this._neu('p', dame.color);
      dame.feld = null; dame.ort = 'weg-bald';
      this.reserveOrt(dame.color, Math.max(0, bauer.platz), _v);
      if (bauer.platz < 0) { bauer.node.position.copy(_v); bauer.node.scale.setScalar(0.001); }
      this.bewege(dame, _v, { hub: 0.09, s1: 0, fertig: () => this._loesche(dame) });
      this._ausLager(bauer);
      bauer.ort = 'brett'; p = bauer; warte = 0.08;
    }
    this.felder.set(z.from, p); p.feld = z.from; offen++;
    this.bewege(p, _v.set(feldX(z.from), 0, feldZ(z.from)), { hub: z.promotion ? 0.1 : HUB[p.type], warte, klang: rochade ? 'castle' : 'place', kraft: 0.45, lande: eins });
    if (z.captured) {
      const feind = gegner(p.color), feld = z.flags && z.flags.includes('e') ? z.to[0] + z.from[1] : z.to, lager = this.ablage[p.color];
      let o = this._suche(lager, z.captured, feind);
      if (o) this._ausLager(o);
      else {
        // Ablage stammt aus einem FEN und kennt eine umgewandelte Figur nur als Bauern
        const b = this._suche(lager, 'p', feind); if (b) { this._ausLager(b); this._loesche(b); }
        o = this._neu(z.captured, feind); this.platzOrt(p.color, this._freierPlatz(p.color, z.captured), o.node.position);
      }
      o.ort = 'brett'; o.feld = feld; this.felder.set(feld, o); offen++;
      this.bewege(o, _v.set(feldX(feld), 0, feldZ(feld)), { hub: 0.1, warte: 0.16, lande: eins });
    }
    if (rochade) {
      const kurz = datei(z.to) > datei(z.from), r = z.from[1], tn = (kurz ? 'h' : 'a') + r, tv = (kurz ? 'f' : 'd') + r, turm = this.felder.get(tv);
      if (turm && turm.type === 'r') {
        this.felder.delete(tv); this.felder.set(tn, turm); turm.feld = tn; offen++;
        this.bewege(turm, _v.set(feldX(tn), 0, feldZ(tn)), { hub: 0.112, dauer: 0.58, warte: 0.05, lande: eins });
      }
    }
    eins();
    if (!this._pruefe(ziel)) schluss();
  }

  /** Figur zurück auf ihr eigenes Feld. */
  heim(p, klang = 'place') {
    p.gezogen = false;
    if (!p.feld) return;
    this.bewege(p, _v.set(feldX(p.feld), 0, feldZ(p.feld)), { hub: 0.012, klang, kraft: klang === 'illegal' ? 0.5 : 0.3 });
  }

  /** Alle Figuren ordentlich hinstellen: Brettfiguren exakt aufs Feld, geschlagene in Reih und Glied. */
  ordne() {
    let erste = null;
    const stelle = (p, o) => {
      if (p.koerper) this.beiLoesen?.(p);
      if (p.node.position.distanceToSquared(o) < 1e-10 && gerade(p.node)) return;
      this.bewege(p, o, { hub: 0.09 }); if (!erste || p.bew.dauer < erste.bew.dauer) erste = p;
    };
    for (const c of ['w', 'b']) {
      const alt = this.ablage[c].filter(Boolean); this.ablage[c] = [];
      for (const p of alt) stelle(p, this._inAblage(p, c));
      const r = this.reserve[c].filter(Boolean); this.reserve[c] = [];
      for (const p of r) stelle(p, this._inReserve(p));
    }
    for (const [feld, p] of this.felder) if (!p.bew.aktiv && !p.gezogen && !p.wartet) stelle(p, _v.set(feldX(feld), 0, feldZ(feld)));
    if (erste && !this.sofort) { erste.bew.klang = 'setup'; erste.bew.kraft = 0.4; }
    this.bewegt = true;
  }

  dispose() { this._abbruch(); this.gruppe.removeFromParent(); this.alle.clear(); this.felder.clear(); }
}
