// Renderer und Nachbearbeitung: HDR-Ziel mit MSAA -> Umgebungsverschattung (GTAO) -> Bloom -> Tiefenunschärfe (nur Kino) -> Ausgabe.
// Eigene, schlanke Kette statt EffectComposer: weniger Vollbild-Durchgänge, wichtig für das iPad.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { clamp } from './stage-math.js';

const PROFILE = {
  low: { maxPixelRatio: 1.5, maxPixel: 2.2e6, samples: 4, ao: false, bloom: false, dof: false, scheiben: 0, schritte: 0 },
  medium: { maxPixelRatio: 1.75, maxPixel: 3.2e6, samples: 4, ao: true, bloom: true, dof: true, scheiben: 2, schritte: 4 },
  high: { maxPixelRatio: 2, maxPixel: 6.5e6, samples: 4, ao: true, bloom: true, dof: true, scheiben: 3, schritte: 6 },
};

const VERT = /* glsl */`
precision highp float;
in vec3 position; in vec2 uv; out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const TIEFE = /* glsl */`
uniform vec2 uNahFern;
float linear(float d) { return uNahFern.x * uNahFern.y / (uNahFern.y - d * (uNahFern.y - uNahFern.x)); }`;

const AO_FRAG = /* glsl */`
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 aus;
uniform sampler2D tTiefe; uniform vec4 uProj; uniform vec2 uTexel;
${TIEFE}
const float PI = 3.14159265;
vec3 ort(vec2 uv) {
  float z = linear(textureLod(tTiefe, uv, 0.0).r);
  vec2 n = uv * 2.0 - 1.0;
  return vec3((n + uProj.zw) * uProj.xy * z, -z);
}
float bogen(float h, float n, float cn, float sn) { return 0.25 * (cn + 2.0 * h * sn - cos(2.0 * h - n)); }
void main() {
  vec3 P = ort(vUv);
  float z = -P.z;
  if (z > 14.0) { aus = vec4(1.0, z, 0.0, 1.0); return; }
  // Normale aus der jeweils näheren Nachbartiefe: scharfe Kanten bleiben sauber
  vec3 r = ort(vUv + vec2(uTexel.x, 0.0)) - P, l = P - ort(vUv - vec2(uTexel.x, 0.0));
  vec3 o = ort(vUv + vec2(0.0, uTexel.y)) - P, u = P - ort(vUv - vec2(0.0, uTexel.y));
  vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(o.z) < abs(u.z) ? o : u;
  vec3 N = normalize(cross(dx, dy));
  vec3 V = normalize(-P);
  // Reichweite: am Brett ca. 4,5 cm (Figurengröße), im Raum wächst sie mit der Entfernung
  float radius = clamp(0.058 * z, 0.03, 0.42);
  vec2 schirm = radius / z / (2.0 * uProj.xy);
  schirm *= min(1.0, 0.2 / max(schirm.x, schirm.y));
  float rausch = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float rausch2 = fract(rausch * 7.13 + 0.37);
  float sicht = 0.0;
  for (int i = 0; i < SCHEIBEN; i++) {
    float phi = (float(i) + rausch) * PI / float(SCHEIBEN);
    vec2 w = vec2(cos(phi), sin(phi));
    vec3 D = vec3(w, 0.0);
    vec3 orth = D - dot(D, V) * V;
    vec3 achse = normalize(cross(orth, V));
    vec3 pn = N - achse * dot(N, achse);
    float len = max(length(pn), 1e-4);
    float cn = clamp(dot(pn, V) / len, 0.0, 1.0);
    float n = (dot(orth, pn) < 0.0 ? -1.0 : 1.0) * acos(cn);
    float sn = sin(n);
    float tief0 = cos(n + PI * 0.5), tief1 = cos(n - PI * 0.5);
    float h0 = tief0, h1 = tief1;
    for (int s = 0; s < SCHRITTE; s++) {
      float t = (float(s) + rausch2) / float(SCHRITTE);
      t = t * t + 0.012;
      vec2 v = w * schirm * t;
      vec3 a = ort(vUv + v) - P, b = ort(vUv - v) - P;
      float la = length(a), lb = length(b);
      float ga = clamp(1.6 - 1.6 * la / radius, 0.0, 1.0), gb = clamp(1.6 - 1.6 * lb / radius, 0.0, 1.0);
      h0 = max(h0, mix(tief0, dot(a / max(la, 1e-5), V), ga));
      h1 = max(h1, mix(tief1, dot(b / max(lb, 1e-5), V), gb));
    }
    float w0 = -acos(clamp(h1, -1.0, 1.0)), w1 = acos(clamp(h0, -1.0, 1.0));
    w0 = n + clamp(w0 - n, -PI * 0.5, PI * 0.5);
    w1 = n + clamp(w1 - n, -PI * 0.5, PI * 0.5);
    sicht += len * (bogen(w0, n, cn, sn) + bogen(w1, n, cn, sn));
  }
  sicht = clamp(sicht / float(SCHEIBEN), 0.0, 1.0);
  sicht = mix(sicht, 1.0, smoothstep(9.0, 14.0, z));
  aus = vec4(sicht, z, 0.0, 1.0);
}`;

const AO_WEICH = /* glsl */`
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 aus;
uniform sampler2D tAO; uniform vec2 uRichtung;
void main() {
  vec2 m = texture(tAO, vUv).rg;
  float s = m.r * 0.28, g = 0.28;
  for (int i = 1; i <= 3; i++) {
    float gi = i == 1 ? 0.22 : i == 2 ? 0.14 : 0.07;
    vec2 a = texture(tAO, vUv + uRichtung * float(i)).rg, b = texture(tAO, vUv - uRichtung * float(i)).rg;
    float ga = gi * exp(-abs(a.g - m.g) / (m.g * 0.012)), gb = gi * exp(-abs(b.g - m.g) / (m.g * 0.012));
    s += a.r * ga + b.r * gb; g += ga + gb;
  }
  aus = vec4(s / g, m.g, 0.0, 1.0);
}`;

const HELL = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 aus;
uniform sampler2D tBild; uniform vec2 uTexel; uniform float uSchwelle;
vec3 probe(vec2 o) {
  vec3 c = clamp(texture(tBild, vUv + o * uTexel).rgb, 0.0, 40.0);
  float h = max(c.r, max(c.g, c.b));
  float k = clamp(h - uSchwelle + 0.4, 0.0, 0.8); k = k * k / 1.6;
  return c * max(k, h - uSchwelle) / max(h, 1e-4) / (1.0 + h * 0.25);
}
void main() { aus = vec4((probe(vec2(-1.0)) + probe(vec2(1.0, -1.0)) + probe(vec2(-1.0, 1.0)) + probe(vec2(1.0))) * 0.25, 1.0); }`;

const AB = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 aus; uniform sampler2D tBild; uniform vec2 uTexel;
void main() {
  vec3 c = texture(tBild, vUv).rgb * 4.0;
  c += texture(tBild, vUv + uTexel * vec2(-1.0)).rgb + texture(tBild, vUv + uTexel * vec2(1.0, -1.0)).rgb
     + texture(tBild, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture(tBild, vUv + uTexel).rgb;
  aus = vec4(c / 8.0, 1.0);
}`;

const AUF = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 aus; uniform sampler2D tBild; uniform vec2 uTexel;
void main() {
  vec2 t = uTexel;
  vec3 c = texture(tBild, vUv).rgb * 4.0;
  c += 2.0 * (texture(tBild, vUv + vec2(t.x, 0.0)).rgb + texture(tBild, vUv - vec2(t.x, 0.0)).rgb + texture(tBild, vUv + vec2(0.0, t.y)).rgb + texture(tBild, vUv - vec2(0.0, t.y)).rgb);
  c += texture(tBild, vUv + t).rgb + texture(tBild, vUv - t).rgb + texture(tBild, vUv + vec2(t.x, -t.y)).rgb + texture(tBild, vUv + vec2(-t.x, t.y)).rgb;
  aus = vec4(c / 16.0 * 0.85, 1.0);
}`;

const DOF = /* glsl */`
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 aus;
uniform sampler2D tBild, tTiefe; uniform vec2 uTexel; uniform vec2 uFokus; // Abstand, Stärke
${TIEFE}
float kreis(float z) { return clamp(abs(1.0 / uFokus.x - 1.0 / z) * uFokus.y, 0.0, 1.0); }
void main() {
  float c0 = kreis(linear(texture(tTiefe, vUv).r));
  vec3 s = clamp(texture(tBild, vUv).rgb, 0.0, 30.0); float g = 1.0;
  for (int i = 1; i < 26; i++) {
    float r = sqrt(float(i) / 25.0), a = float(i) * 2.3999632;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel * 9.0;
    float c = kreis(linear(textureLod(tTiefe, uv, 0.0).r));
    float w = smoothstep(r - 0.15, r + 0.05, max(c, 0.0)) * 1.0;
    w = max(w, 0.02 * c0);
    s += clamp(textureLod(tBild, uv, 0.0).rgb, 0.0, 30.0) * w; g += w;
  }
  aus = vec4(s / g, c0);
}`;

const ENDE = /* glsl */`
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 aus;
uniform sampler2D tBild, tAO, tBloom, tDof, tTiefe;
uniform vec2 uAOGroesse; uniform vec4 uStaerke; // AO, Bloom, DOF, Vignette
uniform float uSeite;
${TIEFE}
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
float ao() {
  float z = linear(texture(tTiefe, vUv).r);
  vec2 p = vUv * uAOGroesse - 0.5, f = fract(p); vec2 b = (floor(p) + 0.5) / uAOGroesse, t = 1.0 / uAOGroesse;
  vec2 a0 = textureLod(tAO, b, 0.0).rg, a1 = textureLod(tAO, b + vec2(t.x, 0.0), 0.0).rg;
  vec2 a2 = textureLod(tAO, b + vec2(0.0, t.y), 0.0).rg, a3 = textureLod(tAO, b + t, 0.0).rg;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 1e-3;
  w *= exp(-abs(vec4(a0.g, a1.g, a2.g, a3.g) - z) / (z * 0.01)) + 1e-5;
  return dot(w, vec4(a0.r, a1.r, a2.r, a3.r)) / dot(w, vec4(1.0));
}
// MSAA glättet in linearem HDR; sehr helle Kanten (besonntes Fensterbrett) bleiben dort stufig.
// Deshalb zusätzlich gerichtete Kantenglättung im komprimierten Helligkeitsraum.
vec3 stauch(vec2 uv) { vec3 c = clamp(textureLod(tBild, uv, 0.0).rgb, 0.0, 60.0); return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 bild() {
  const vec3 L = vec3(0.3, 0.59, 0.11);
  vec2 t = 1.0 / vec2(textureSize(tBild, 0));
  vec3 m = stauch(vUv);
  float a = dot(stauch(vUv + vec2(-t.x, t.y)), L), b = dot(stauch(vUv + t), L), c = dot(stauch(vUv - t), L), d = dot(stauch(vUv + vec2(t.x, -t.y)), L), lm = dot(m, L);
  float lo = min(lm, min(min(a, b), min(c, d))), hi = max(lm, max(max(a, b), max(c, d)));
  if (hi - lo > max(0.09, hi * 0.2)) {
    vec2 r = vec2((c + d) - (a + b), (b + d) - (a + c));   // entlang der Kante
    float k = 1.0 / (min(abs(r.x), abs(r.y)) + max((a + b + c + d) * 0.03, 0.008));
    r = clamp(r * k, -3.0, 3.0) * t;
    vec3 e = 0.5 * (stauch(vUv - r / 6.0) + stauch(vUv + r / 6.0));
    vec3 f = e * 0.5 + 0.25 * (stauch(vUv - r * 0.5) + stauch(vUv + r * 0.5));
    float lf = dot(f, L);
    m = (lf < lo || lf > hi) ? e : f;
  }
  return m / max(1.0 - max(m.r, max(m.g, m.b)), 0.016);
}
void main() {
  vec3 c = bild();
#ifdef MIT_DOF
  vec4 d = texture(tDof, vUv);
  float schaerfe = smoothstep(0.08, 0.45, d.a) * uStaerke.z;
#endif
#ifdef MIT_AO
  float a = mix(1.0, ao(), uStaerke.x);
  // helle, direkt besonnte Flächen weniger abdunkeln; Mehrfachstreuung lässt Holzschatten warm statt grau werden
  float hell = clamp(dot(c, vec3(0.3, 0.6, 0.1)) * 0.35, 0.0, 0.5);
  a = mix(a, 1.0, hell);
  vec3 bunt = clamp(c / (max(c.r, max(c.g, c.b)) + 1e-4), 0.0, 1.0);
  c *= mix(vec3(a), vec3(1.0), (1.0 - a) * 0.3 * bunt);
#endif
#ifdef MIT_DOF
  c = mix(c, d.rgb, schaerfe);
#endif
#ifdef MIT_BLOOM
  c += texture(tBloom, vUv).rgb * uStaerke.y;
#endif
  vec2 v = (vUv - 0.5) * vec2(min(uSeite, 1.4), min(1.0 / uSeite, 1.4));
  c *= 1.0 - uStaerke.w * smoothstep(0.12, 0.95, dot(v, v) * 2.0);
#ifdef TON_AGX
  c = AgXToneMapping(c);
#else
  c = ACESFilmicToneMapping(c);
#endif
  vec4 s = sRGBTransferOETF(vec4(c, 1.0));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  aus = vec4(s.rgb + dither / 255.0, 1.0);
}`;

const material = (name, fragmentShader, uniforms, defines = {}) => new THREE.RawShaderMaterial({
  name, glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
});

export class Bildkette {
  constructor({ canvas, quality }) {
    this.canvas = canvas;
    this.quality = quality;
    this.direktMoeglich = quality === 'low';
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: this.direktMoeglich, alpha: false, stencil: false, powerPreference: 'high-performance',
    });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = true;
    // In r188 ist PCFShadowMap die weiche Variante (PCFSoftShadowMap wurde dort zusammengelegt).
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = true;
    r.info.autoReset = true;

    this.breite = 1; this.hoehe = 1;
    this.skala = 1;
    this.dynamisch = true;
    this.dof = 0; this.fokus = 1;
    this.quad = new FullScreenQuad(null);
    this.ziel = null;
    this._fbo = new THREE.Vector2();
    this._messe = { summe: 0, zahl: 0, gut: 0, stufen: 0, vorher: 0, gesperrt: false, hoch: 0, warte: 1.5 };

    const nf = { value: new THREE.Vector2(0.02, 100) };
    this.uNahFern = nf;
    this.mAO = material('BuehneAO', AO_FRAG, { tTiefe: { value: null }, uProj: { value: new THREE.Vector4() }, uTexel: { value: new THREE.Vector2() }, uNahFern: nf }, { SCHEIBEN: 2, SCHRITTE: 4 });
    this.mAOWeich = material('BuehneAOWeich', AO_WEICH, { tAO: { value: null }, uRichtung: { value: new THREE.Vector2() } });
    this.mHell = material('BuehneHell', HELL, { tBild: { value: null }, uTexel: { value: new THREE.Vector2() }, uSchwelle: { value: 1.15 } });
    this.mAb = material('BuehneAb', AB, { tBild: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mAuf = material('BuehneAuf', AUF, { tBild: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mAuf.blending = THREE.CustomBlending;
    this.mAuf.blendSrc = THREE.OneFactor; this.mAuf.blendDst = THREE.OneFactor; this.mAuf.blendEquation = THREE.AddEquation;
    this.mAuf.transparent = true;
    this.mDof = material('BuehneDof', DOF, { tBild: { value: null }, tTiefe: { value: null }, uTexel: { value: new THREE.Vector2() }, uFokus: { value: new THREE.Vector2(1, 0) }, uNahFern: nf });
    const endeUniforms = {
      tBild: { value: null }, tAO: { value: null }, tBloom: { value: null }, tDof: { value: null }, tTiefe: { value: null },
      uAOGroesse: { value: new THREE.Vector2(1, 1) }, uStaerke: { value: new THREE.Vector4(0.9, 0.07, 0, 0.3) }, uSeite: { value: 1 },
      toneMappingExposure: { value: 1 }, uNahFern: nf,
    };
    this.uEnde = endeUniforms;
    // Beide Varianten getrennt vorhalten, damit der Kinomoment keinen Shader nachladen muss.
    this.mEnde = material('BuehneEnde', ENDE, endeUniforms);
    this.mEndeDof = material('BuehneEndeDof', ENDE, endeUniforms, { MIT_DOF: '' });
    this.setQuality(quality);
  }

  get profil() { return PROFILE[this.quality]; }
  get direkt() { return this.quality === 'low' && this.direktMoeglich; }

  setQuality(q) {
    this.quality = PROFILE[q] ? q : 'medium';
    const p = this.profil;
    if (p.ao) {
      this.mAO.defines.SCHEIBEN = p.scheiben; this.mAO.defines.SCHRITTE = p.schritte; this.mAO.needsUpdate = true;
    }
    for (const m of [this.mEnde, this.mEndeDof]) {
      delete m.defines.MIT_AO; delete m.defines.MIT_BLOOM;
      if (p.ao) m.defines.MIT_AO = '';
      if (p.bloom) m.defines.MIT_BLOOM = '';
      m.needsUpdate = true;
    }
    this.skala = 1;
    const s = this._messe; s.summe = 0; s.zahl = 0; s.gut = 0; s.stufen = 0; s.vorher = 0; s.gesperrt = false; s.hoch = 0; s.warte = 2.5;
    this._baueZiele();
    if (this.breite > 1) this.setGroesse(this.breite, this.hoehe);
  }

  _loescheZiele() {
    if (!this.ziel) return;
    this.ziel.depthTexture?.dispose();
    this.ziel.dispose();
    this.aoA?.dispose(); this.aoB?.dispose(); this.dofZiel?.dispose();
    for (const b of this.bloom) b.dispose();
    this.ziel = null; this.aoA = null; this.aoB = null; this.dofZiel = null; this.bloom = [];
  }

  _baueZiele() {
    this._loescheZiele();
    this.bloom = [];
    if (this.direkt) return;
    const p = this.profil;
    this.ziel = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: p.samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.ziel.texture.name = 'Buehne.HDR';
    const t = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    t.format = THREE.DepthFormat; t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter;
    this.ziel.depthTexture = t;
    const neu = (format) => {
      const z = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      z.texture.generateMipmaps = false; return z;
    };
    if (p.ao) { this.aoA = neu(THREE.RGFormat); this.aoB = neu(THREE.RGFormat); for (const z of [this.aoA, this.aoB]) { z.texture.minFilter = THREE.NearestFilter; z.texture.magFilter = THREE.NearestFilter; } }
    if (p.bloom) for (let i = 0; i < 5; i++) this.bloom.push(neu(THREE.RGBAFormat));
    if (p.dof) this.dofZiel = neu(THREE.RGBAFormat);
  }

  _pixelRatio() {
    const p = this.profil;
    const pr = Math.min(window.devicePixelRatio || 1, p.maxPixelRatio);
    const flaeche = this.breite * this.hoehe * pr * pr;
    return (flaeche > p.maxPixel ? pr * Math.sqrt(p.maxPixel / flaeche) : pr) * this.skala;
  }

  setGroesse(b, h) {
    this.breite = Math.max(1, b); this.hoehe = Math.max(1, h);
    this.renderer.setPixelRatio(this._pixelRatio());
    this.renderer.setSize(this.breite, this.hoehe, false);
    if (!this.ziel) return;
    this.renderer.getDrawingBufferSize(this._fbo);
    const w = Math.max(2, this._fbo.x), g = Math.max(2, this._fbo.y);
    this.ziel.setSize(w, g);
    const hw = Math.max(1, Math.ceil(w / 2)), hg = Math.max(1, Math.ceil(g / 2));
    this.aoA?.setSize(hw, hg); this.aoB?.setSize(hw, hg); this.dofZiel?.setSize(hw, hg);
    this.bloom.forEach((z, i) => z.setSize(Math.max(1, Math.round(w / (4 << i))), Math.max(1, Math.round(g / (4 << i)))));
  }

  /** Auflösung senken/heben. dt = echte Bilddauer in Sekunden. */
  messeBild(dt) {
    if (!this.dynamisch || dt > 0.5) return;
    const m = this._messe;
    if (m.warte > 0) { m.warte -= dt; return; }
    m.summe += dt; m.zahl++;
    if (m.summe < 1.2 || m.zahl < 6) return;
    const mittel = m.summe / m.zahl; m.summe = 0; m.zahl = 0;
    if (m.gesperrt) return;
    if (mittel > 1 / 47) {
      m.gut = 0;
      // Bringt weniger Auflösung nichts (z. B. Stromsparmodus mit festen 30 Hz), zurück auf volle Schärfe.
      if (m.stufen >= 2 && m.vorher && mittel > m.vorher * 0.93) { m.gesperrt = true; if (mittel < 1 / 24) { this.skala = 1; this.setGroesse(this.breite, this.hoehe); } return; }
      if (this.skala > 0.56) {
        if (m.stufen === 0) m.vorher = mittel;
        m.stufen++;
        this.skala = Math.max(0.55, this.skala * 0.86); m.warte = 0.5;
        this.setGroesse(this.breite, this.hoehe);
      }
    } else if (mittel < 1 / 57 && this.skala < 1) {
      if (++m.gut >= 6 && m.hoch < 3) {
        m.gut = 0; m.hoch++; m.stufen = 0;
        this.skala = Math.min(1, this.skala / 0.9); m.warte = 0.5;
        this.setGroesse(this.breite, this.hoehe);
      }
    }
  }

  setzeZielFuerKompilierung() { this.renderer.setRenderTarget(this.direkt ? null : this.ziel); }

  _pass(mat, ziel, leeren = true) {
    const r = this.renderer;
    r.setRenderTarget(ziel);
    r.autoClear = leeren;
    this.quad.material = mat;
    this.quad.render(r);
  }

  rendere(scene, camera, erzwingeAlles = false) {
    const r = this.renderer;
    r.autoClear = true;
    if (this.direkt) { r.setRenderTarget(null); r.render(scene, camera); return; }
    r.setRenderTarget(this.ziel);
    r.render(scene, camera);

    const p = this.profil, bild = this.ziel.texture, tiefe = this.ziel.depthTexture, u = this.uEnde, e = camera.projectionMatrix.elements;
    this.uNahFern.value.set(camera.near, camera.far);
    if (p.ao) {
      const a = this.mAO.uniforms;
      a.tTiefe.value = tiefe;
      a.uProj.value.set(1 / e[0], 1 / e[5], e[8], e[9]);
      a.uTexel.value.set(1 / this.ziel.width, 1 / this.ziel.height);
      this._pass(this.mAO, this.aoA);
      const w = this.mAOWeich.uniforms;
      w.tAO.value = this.aoA.texture; w.uRichtung.value.set(1 / this.aoA.width, 0); this._pass(this.mAOWeich, this.aoB);
      w.tAO.value = this.aoB.texture; w.uRichtung.value.set(0, 1 / this.aoA.height); this._pass(this.mAOWeich, this.aoA);
      u.tAO.value = this.aoA.texture; u.uAOGroesse.value.set(this.aoA.width, this.aoA.height);
    }
    if (p.bloom) {
      const b = this.bloom;
      this.mHell.uniforms.tBild.value = bild; this.mHell.uniforms.uTexel.value.set(1 / this.ziel.width, 1 / this.ziel.height);
      this._pass(this.mHell, b[0]);
      for (let i = 1; i < b.length; i++) {
        this.mAb.uniforms.tBild.value = b[i - 1].texture; this.mAb.uniforms.uTexel.value.set(1 / b[i - 1].width, 1 / b[i - 1].height);
        this._pass(this.mAb, b[i]);
      }
      for (let i = b.length - 1; i > 0; i--) {
        this.mAuf.uniforms.tBild.value = b[i].texture; this.mAuf.uniforms.uTexel.value.set(1 / b[i].width, 1 / b[i].height);
        this._pass(this.mAuf, b[i - 1], false);
      }
      u.tBloom.value = b[0].texture;
    }
    const mitDof = p.dof && (this.dof > 0.01 || erzwingeAlles);
    if (mitDof) {
      const d = this.mDof.uniforms;
      d.tBild.value = bild; d.tTiefe.value = tiefe; d.uTexel.value.set(2 / this.ziel.height * (this.ziel.height / this.ziel.width), 2 / this.ziel.height);
      d.uFokus.value.set(this.fokus, 0.75);
      this._pass(this.mDof, this.dofZiel);
      u.tDof.value = this.dofZiel.texture;
    }
    u.tBild.value = bild; u.tTiefe.value = tiefe;
    u.uStaerke.value.z = clamp(this.dof, 0, 1);
    u.uSeite.value = this.ziel.width / this.ziel.height;
    u.toneMappingExposure.value = r.toneMappingExposure;
    this._pass(mitDof ? this.mEndeDof : this.mEnde, null);
    r.autoClear = true;
  }

  dispose() {
    this._loescheZiele();
    for (const m of [this.mAO, this.mAOWeich, this.mHell, this.mAb, this.mAuf, this.mDof, this.mEnde, this.mEndeDof]) m.dispose();
    this.quad.dispose();
    this.renderer.dispose();
  }
}
