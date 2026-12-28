// Prozedurales Holz: gemeinsames Rauschvolumen, GLSL-Holzfunktion und ein
// MeshPhysicalMaterial, das die Maserung im Objektraum berechnet. Dadurch
// läuft die Maserung wie bei echtem Vollholz durch die gedrehte Form
// (Fladern an den Flanken, Hirnholz auf waagerechten Flächen).
import * as THREE from 'three';

const NOISE_SIZE = 64;

/** Kleiner, schneller, reproduzierbarer Zufallsgenerator (mulberry32). */
export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Kachelbares 64^3-Rauschen mit vier unabhängigen Kanälen und Mipmaps. */
export function createNoiseVolume() {
  const n = NOISE_SIZE ** 3 * 4;
  const data = new Uint8Array(n);
  const words = new Uint32Array(data.buffer);
  let s = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    words[i] = Math.imul(s, 0x2545f491) >>> 0;
  }
  const tex = new THREE.Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.name = 'holz-rauschen';
  tex.needsUpdate = true;
  return tex;
}

/** GLSL-Baustein. Längen in Millimetern, Faserrichtung = lokale y-Achse. */
export const WOOD_GLSL = /* glsl */`
struct WoodParams {
  vec3 early;      // Frühholz
  vec3 late;       // Spätholz
  vec3 streak;     // Farbzonen (Kern/Splint)
  vec3 pore;       // Poren
  float ring;      // Jahrringabstand in mm
  float ringAmt;   // Kontrast der Jahrringe
  float fibre;     // Kontrast der Fasern
  float poreAmt;   // Anteil sichtbarer Poren
  float zone;      // Kontrast der Farbzonen
  vec2 pith;       // Lage des Marks quer zur Faser in mm
};

// Texel-Koordinaten rein, linear gefiltertes Rauschen raus.
// freq = Texel je mm; beim Backen (WOOD_TEXEL = mm je Bildpunkt) wird die
// Mipstufe daraus berechnet, weil Ableitungen an Feldgrenzen springen.
#ifdef WOOD_TEXEL
vec4 woodN(sampler3D vol, vec3 p, float freq) { return textureLod(vol, p / 64.0, max(0.0, log2(freq * (WOOD_TEXEL)))); }
#else
vec4 woodN(sampler3D vol, vec3 p, float freq) { return texture(vol, p / 64.0); }
#endif
// Weich interpoliert (ohne Knicke an den Texelgrenzen) für grobe Strukturen.
vec4 woodS(sampler3D vol, vec3 p) {
  vec3 q = p - 0.5;
  vec3 i = floor(q), f = q - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return textureLod(vol, (i + f + 0.5) / 64.0, 0.0);
}

void woodSample(sampler3D vol, vec3 p, WoodParams w, out vec3 col, out float height, out float rough) {
  vec4 a = woodS(vol, vec3(p.x * 0.036, p.y * 0.0075, p.z * 0.036) + 7.3);
  vec4 b = woodS(vol, vec3(p.x * 0.17, p.y * 0.021, p.z * 0.17) + 21.7);
  vec2 q = p.xz + (a.xy - 0.5) * 15.0 + (b.xy - 0.5) * 2.4;
  float d = length(q - w.pith) + (a.z - 0.5) * 3.0;

  // Jahrringe: weicher Anstieg zum Spätholz, danach harte Grenze.
  float r = d / w.ring;
  r += 0.35 * sin(r * 0.71) + 0.25 * sin(r * 1.93 + 1.0);
  #ifdef WOOD_TEXEL
  float fw = (WOOD_TEXEL) / w.ring;
  #else
  float fw = max(fwidth(r), 1e-4);
  #endif
  float id = floor(r), f = r - id;
  float k = fract(sin(id * 12.9898) * 43758.5453);
  float edge = clamp(fw * 1.5, 0.05, 0.6);
  float late = smoothstep(0.18, 1.0 - edge, f) * (1.0 - smoothstep(1.0 - edge, 1.0, f));
  late = mix(late * late, 0.24, smoothstep(0.45, 1.2, fw)) * (0.45 + 0.75 * k);

  // Fasern in drei Feinheiten, stark längs gestreckt.
  vec4 f1 = woodN(vol, vec3(p.x * 1.1, p.y * 0.035, p.z * 1.1) + 3.1, 1.1);
  vec4 f2 = woodN(vol, vec3(p.x * 3.4, p.y * 0.11, p.z * 3.4) + 11.9, 3.4);
  vec4 f3 = woodN(vol, vec3(p.x * 8.5, p.y * 0.33, p.z * 8.5) + 31.3, 8.5);
  float fib = (f1.x - 0.5) * 0.45 + (f2.x - 0.5) * 0.36 + (f3.x - 0.5) * 0.24;

  // Poren: kurze dunkle Striche längs, Punkte im Hirnholz.
  float pn = f3.y * 0.55 + f2.y * 0.45;
  float pore = smoothstep(0.66, 0.84, pn) * (0.45 + 0.55 * (1.0 - late)) * w.poreAmt;

  float zone = smoothstep(0.25, 0.8, a.w * 0.65 + b.w * 0.35);
  col = mix(w.early, w.streak, zone * w.zone);
  col = mix(col, w.late, clamp(late * w.ringAmt, 0.0, 1.0));
  col *= 1.0 + fib * w.fibre;
  // Leichter Farbdrift warm/kühl, damit nichts einfarbig wirkt.
  col *= vec3(1.0) + (vec3(b.z, 0.5, 1.0 - b.z) - 0.5) * vec3(0.10, 0.0, 0.12);
  col = mix(col, w.pore, clamp(pore, 0.0, 0.85));
  height = fib * 0.35 - pore * 0.9 - late * 0.12;

  // Rauheit: Fasern, Politurwolken und feine, schräg laufende Mikrokratzer.
  float scratch = 0.0;
  #ifndef WOOD_SIMPLE
  vec4 s1 = woodN(vol, vec3((p.x + p.y * 0.55) * 5.1, (p.y - p.x * 0.55) * 0.23, p.z * 2.3) + 41.0, 5.1);
  vec4 s2 = woodN(vol, vec3((p.z - p.y * 0.8) * 4.3, (p.y + p.z * 0.8) * 0.17, p.x * 1.9) + 53.0, 4.3);
  scratch = smoothstep(0.74, 0.95, s1.x) + smoothstep(0.76, 0.95, s2.y);
  #endif
  rough = fib * 0.12 + pore * 0.22 + scratch * 0.10 + (b.w - 0.5) * 0.10;
}
`;

const lin = (hex) => new THREE.Color(hex); // Hex wird als sRGB gelesen, intern linear

/** Holzarten (Farben als sRGB-Hex). */
export const WOODS = {
  boxwood: { early: lin(0xe0b272), late: lin(0xb0743a), streak: lin(0xd29c57), pore: lin(0x8d5a2c), ring: 1.9, ringAmt: 0.55, fibre: 0.36, poreAmt: 0.22, zone: 0.75, pith: [34, 11] },
  ebony: { early: lin(0x3a2620), late: lin(0x1d1310), streak: lin(0x55342a), pore: lin(0x0e0908), ring: 2.3, ringAmt: 0.85, fibre: 0.62, poreAmt: 0.55, zone: 0.85, pith: [29, -13] },
  mahogany: { early: lin(0x5e2f1b), late: lin(0x3a1a0f), streak: lin(0x6f3b22), pore: lin(0x200e08), ring: 2.6, ringAmt: 0.5, fibre: 0.5, poreAmt: 0.6, zone: 0.7, pith: [38, 60] },
  maple: { early: lin(0xcfa770), late: lin(0xb08350), streak: lin(0xc0955d), pore: lin(0x8f6439), ring: 2.3, ringAmt: 0.42, fibre: 0.34, poreAmt: 0.16, zone: 0.6, pith: [10, 45] },
  walnut: { early: lin(0x53331f), late: lin(0x331d12), streak: lin(0x654128), pore: lin(0x1c0f09), ring: 2.7, ringAmt: 0.55, fibre: 0.72, poreAmt: 0.75, zone: 0.7, pith: [10, 45] },
};

/** Wandelt eine Holzart in einen GLSL-Struct-Uniformwert um. */
export function woodUniform(w) {
  return {
    early: w.early.clone(), late: w.late.clone(), streak: w.streak.clone(), pore: w.pore.clone(),
    ring: w.ring, ringAmt: w.ringAmt, fibre: w.fibre, poreAmt: w.poreAmt, zone: w.zone,
    pith: new THREE.Vector2(w.pith[0], w.pith[1]),
  };
}

/**
 * Lackiertes Vollholz. Erwartet das Geometrie-Attribut `aSurf` (vec2):
 *   x = Offenheit (1 = frei, 0 = tief in einer Rille), y = Filzanteil.
 * Alle Exemplare teilen sich ein Shader-Programm, nur Uniforms unterscheiden sich.
 */
export class WoodMaterial extends THREE.MeshPhysicalMaterial {
  constructor({ volume, wood, offset, grain, tint = 1, relief = 1, felt = 0x1f4a2e, simple = false, ...params } = {}) {
    super(params);
    if (simple) this.defines = { ...this.defines, WOOD_SIMPLE: '' }; // ohne Mikrokratzer
    this.isWoodMaterial = true;
    this.woodUniforms = {
      uVol: { value: volume ?? null },
      uWood: { value: wood ? woodUniform(wood) : null },
      uOffset: { value: offset ? offset.clone() : new THREE.Vector3() },
      uGrain: { value: grain ? grain.clone() : new THREE.Matrix3() },
      uTint: { value: tint },
      uRelief: { value: relief },
      uFelt: { value: new THREE.Color(felt) },
    };
  }

  copy(source) {
    super.copy(source);
    if (source.defines && 'WOOD_SIMPLE' in source.defines) this.defines.WOOD_SIMPLE = '';
    if (source.woodUniforms) {
      const u = source.woodUniforms, t = this.woodUniforms;
      t.uVol.value = u.uVol.value;
      t.uWood.value = u.uWood.value;
      t.uOffset.value.copy(u.uOffset.value);
      t.uGrain.value.copy(u.uGrain.value);
      t.uTint.value = u.uTint.value;
      t.uRelief.value = u.uRelief.value;
      t.uFelt.value.copy(u.uFelt.value);
    }
    return this;
  }

  customProgramCacheKey() { return 'schach-holz-1'; }

  onBeforeCompile(shader) {
    Object.assign(shader.uniforms, this.woodUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aSurf;
        uniform vec3 uOffset;
        uniform mat3 uGrain;
        varying highp vec3 vWoodP;
        varying vec2 vSurf;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWoodP = uGrain * (position * 1000.0) + uOffset;
        vSurf = aSurf;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${WOOD_GLSL}
        uniform sampler3D uVol;
        uniform WoodParams uWood;
        uniform float uTint;
        uniform float uRelief;
        uniform vec3 uFelt;
        varying highp vec3 vWoodP;
        varying vec2 vSurf;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 woodCol; float woodH; float woodR;
        woodSample(uVol, vWoodP, uWood, woodCol, woodH, woodR);
        float woodOpen = clamp(vSurf.x, 0.0, 1.0);
        float woodFelt = step(0.5, vSurf.y);
        // In Rillen sammeln sich Beize und Lack: dunkler und satter.
        woodCol *= uTint * mix(vec3(0.42, 0.34, 0.28), vec3(1.0), smoothstep(0.0, 0.85, woodOpen));
        float feltN = woodN(uVol, vWoodP * 5.0, 5.0).x * 0.6 + woodN(uVol, vWoodP * 1.7, 1.7).y * 0.4;
        diffuseColor.rgb *= mix(woodCol, uFelt * (0.55 + 0.9 * feltN), woodFelt);`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = clamp(roughness + woodR + (1.0 - woodOpen) * 0.15, 0.08, 1.0);
        roughnessFactor = mix(roughnessFactor, 1.0, woodFelt);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Offenporiges Relief nur in der Holzschicht, der Klarlack bleibt glatt.
          vec3 wpx = dFdx(-vViewPosition), wpy = dFdy(-vViewPosition);
          float footprint = length(fwidth(vWoodP));
          float hs = woodH * 0.00006 * uRelief * (1.0 - smoothstep(0.15, 0.7, footprint));
          vec2 dh = vec2(dFdx(hs), dFdy(hs));
          vec3 r1 = cross(wpy, normal), r2 = cross(normal, wpx);
          float det = dot(wpx, r1) * faceDirection;
          vec3 g = sign(det) * (dh.x * r1 + dh.y * r2);
          vec3 pn = abs(det) * normal - g;
          if (dot(pn, pn) > 1e-24) normal = normalize(pn);
        }`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= 1.0 - woodFelt;
          material.clearcoatRoughness = clamp(material.clearcoatRoughness + woodR * 0.25, 0.03, 1.0);
        #endif
        material.specularF90 *= 1.0 - 0.9 * woodFelt;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        {
          float ao = woodOpen;
          reflectedLight.indirectDiffuse *= ao;
          reflectedLight.directDiffuse *= mix(0.55, 1.0, ao);
          float so = clamp(ao * ao * 1.15, 0.0, 1.0);
          reflectedLight.indirectSpecular *= so;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= so;
          #endif
        }`);
  }
}
