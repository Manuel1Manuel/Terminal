// Markierungen als Lichtschein im Holz: EINE Fläche über den 64 Feldern, die das darunterliegende Bild multipliziert.
// Dadurch bleiben Maserung, Glanz und Schatten sichtbar.
import * as THREE from 'three';
import { FELD, datei, reihe, istFeld } from './stage-math.js';

// Kanäle je Feld
const K = { wahl: 0, letzter: 1, schach: 2, tipp: 3, punkt: 4, ring: 5, vorab: 6, schwebe: 7 };

const VERT = /* glsl */`
varying vec2 vF;
void main() { vF = position.xz * vec2(1.0, -1.0) / ${FELD.toFixed(4)} + 4.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAG = /* glsl */`
varying vec2 vF;
uniform sampler2D tA, tB; uniform float uZeit, uDirekt;
void main() {
  vec2 id = floor(clamp(vF, 0.0, 7.999));
  vec2 p = fract(clamp(vF, 0.0, 7.999)) - 0.5;
  vec2 uv = (id + 0.5) / 8.0;
  vec4 a = texture2D(tA, uv), b = texture2D(tB, uv);
  if (dot(a, vec4(1.0)) + dot(b, vec4(1.0)) < 0.002) discard;
  float dunkel = 1.0 - mod(id.x + id.y, 2.0);
  float r = length(p);
  vec2 q = abs(p);
  // Abstand zum Feldrand mit runden Ecken
  vec2 e = max(q - 0.40, 0.0);
  float rand = 0.5 - max(max(q.x, q.y), 0.40 + length(e));
  float innen = smoothstep(0.0, 0.035, rand);
  float saum = innen * exp(-max(rand - 0.02, 0.0) * 9.0);
  float flaeche = innen * (0.55 + 0.45 * smoothstep(0.0, 0.7, r));
  float puls = 0.86 + 0.14 * sin(uZeit * 2.6);
  float aa = fwidth(r) + 0.004;
  float punkt = 1.0 - smoothstep(0.115 - aa, 0.135 + aa, r);
  float punktHof = exp(-r * r * 26.0);
  float ringA = abs(r - 0.415);
  float ring = innen * (1.0 - smoothstep(0.022 - aa, 0.034 + aa, ringA));
  float ringHof = innen * exp(-ringA * ringA * 260.0);

  vec3 m = vec3(0.0); // zusätzliche Helligkeit relativ zum Holz
  m += a.r * vec3(1.05, 0.72, 0.22) * (saum * 1.5 + flaeche * 0.35);
  m += a.g * vec3(0.62, 0.42, 0.06) * (flaeche * 0.75 + saum * 0.35);
  m += a.b * vec3(2.3, 0.08, -0.02) * innen * (0.35 + 1.0 * exp(-r * r * 7.0)) * puls;
  m += a.a * vec3(0.16, 0.85, 0.62) * (saum * 1.3 + flaeche * 0.24) * puls;
  m += b.r * vec3(1.15, 0.95, 0.55) * (punkt * 1.05 + punktHof * 0.4);
  m += b.g * vec3(1.35, 0.72, 0.28) * (ring * 1.25 + ringHof * 0.45);
  m += b.b * vec3(0.12, 0.55, 1.25) * (saum * 1.3 + flaeche * 0.24);
  m += b.a * vec3(1.0, 0.85, 0.5) * (saum * 0.9 + flaeche * 0.5);
  m *= mix(0.8, 2.1, dunkel);
  // Rotes Licht dämpft Grün/Blau, damit es auch auf hellem Ahorn rot wirkt
  vec3 daempf = 1.0 - a.b * innen * vec3(0.0, 0.5, 0.6) * exp(-r * r * 5.0) - b.b * (saum + flaeche * 0.4) * vec3(0.28, 0.1, 0.0) - a.a * saum * vec3(0.3, 0.0, 0.1) - b.r * punkt * vec3(0.0, 0.03, 0.12)
    - (1.0 - dunkel) * innen * (a.g * vec3(0.05, 0.13, 0.5) + a.r * (0.3 + saum) * vec3(0.0, 0.1, 0.45)) // Bernsteinton auf hellem Holz
    - (1.0 - dunkel) * (b.r * smoothstep(0.05, 0.0, abs(r - 0.15)) + b.g * smoothstep(0.03, 0.0, abs(r - 0.37)) + b.a * smoothstep(0.05, 0.0, abs(rand - 0.09))) * 0.3; // feine Schattenfuge auf hellem Holz
  vec3 f = max((1.0 + m) * daempf, 0.0);
  if (uDirekt > 0.5) f = pow(f, vec3(0.4545));
  float al = min(f.r, min(f.g, min(f.b, 1.0)));
  gl_FragColor = vec4(f - al, al); // Mischung: Ziel * (rgb + alpha)
}`;

export class Markierungen {
  constructor(eltern) {
    this.a = new Uint8Array(256); this.b = new Uint8Array(256);
    const tex = (d) => { const t = new THREE.DataTexture(d, 8, 8, THREE.RGBAFormat); t.needsUpdate = true; return t; };
    this.tA = tex(this.a); this.tB = tex(this.b);
    this.ist = new Float32Array(512); this.soll = new Float32Array(512);
    this.aktiv = true;
    const g = new THREE.PlaneGeometry(8 * FELD, 8 * FELD); g.rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      name: 'BuehneMarkierung', vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { tA: { value: this.tA }, tB: { value: this.tB }, uZeit: { value: 0 }, uDirekt: { value: 0 } },
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.position.y = 0.0004; this.mesh.renderOrder = 5; this.mesh.name = 'Markierungen';
    this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    eltern.add(this.mesh);
    this._hinweise = null;
  }

  _setze(feld, kanal, wert) { if (istFeld(feld)) { this.soll[(reihe(feld) * 8 + datei(feld)) * 8 + kanal] = wert; this.aktiv = true; } }
  _leere(kanal) { for (let i = kanal; i < 512; i += 8) this.soll[i] = 0; this.aktiv = true; }

  setHighlights(h) {
    for (const k of [K.letzter, K.schach, K.tipp, K.vorab]) this._leere(k);
    if (h?.lastMove) { this._setze(h.lastMove.from, K.letzter, 0.7); this._setze(h.lastMove.to, K.letzter, 1); }
    if (h?.check) this._setze(h.check, K.schach, 1);
    if (h?.hint) { this._setze(h.hint.from, K.tipp, 0.75); this._setze(h.hint.to, K.tipp, 1); }
    if (h?.premove) { this._setze(h.premove.from, K.vorab, 0.8); this._setze(h.premove.to, K.vorab, 1); }
  }

  /** zuege: verbose Züge des gewählten Feldes; besetzt(feld) sagt, ob dort eine Figur steht. */
  setAuswahl(feld, zuege, besetzt) {
    this._leere(K.wahl); this._leere(K.punkt); this._leere(K.ring);
    if (!feld) return;
    this._setze(feld, K.wahl, 1);
    for (const z of zuege) this._setze(z.to, z.captured || besetzt(z.to) || (z.flags && z.flags.includes('e')) ? K.ring : K.punkt, 1);
  }

  setSchwebe(feld) { if (feld === this._schwebe) return; this._schwebe = feld; this._leere(K.schwebe); if (feld) this._setze(feld, K.schwebe, 1); }

  schritt(dt, zeit, direkt) {
    this.mat.uniforms.uZeit.value = zeit % 1000;
    this.mat.uniforms.uDirekt.value = direkt ? 1 : 0;
    if (!this.aktiv) return;
    const k = 1 - Math.exp(-dt * 14);
    let ruht = true, sichtbar = false;
    for (let i = 0; i < 512; i++) {
      const d = this.soll[i] - this.ist[i];
      if (d !== 0) {
        if (Math.abs(d) < 0.006) this.ist[i] = this.soll[i]; else { this.ist[i] += d * k; ruht = false; }
      }
      if (this.ist[i] > 0) sichtbar = true;
      const f = i >> 3, c = i & 7;
      if (c < 4) this.a[f * 4 + c] = this.ist[i] * 255; else this.b[f * 4 + c - 4] = this.ist[i] * 255;
    }
    this.tA.needsUpdate = true; this.tB.needsUpdate = true;
    this.mesh.visible = sichtbar;
    this.aktiv = !ruht;
  }

  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mat.dispose(); this.tA.dispose(); this.tB.dispose(); }
}
