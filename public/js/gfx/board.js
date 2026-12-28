// Schachbrett: eingelegte Felder aus Ahorn und Nussbaum, profilierter Rahmen,
// eingelegte Koordinaten. Farbe, Relief und Rauheit werden einmalig auf der
// GPU in Texturen gebacken (mit Mipmaps und Anisotropie), danach kostet das
// Brett nur noch zwei Texturzugriffe je Pixel.
import * as THREE from 'three';
import { DETAIL, Profile } from './pieces-geometry.js';
import { WOOD_GLSL, WOODS, woodUniform, createNoiseVolume } from './pieces-wood.js';

export { createClock } from './pieces-clock.js';

const SQUARE = 0.055;
const FLAT = 250;      // ebene Fläche bis hier (halbe Kantenlänge, mm)
const FILES = 'abcdefgh';

const SETTINGS = {
  high: { color: 3072, relief: 2048, anisotropy: 16, clearcoat: 0.35 },
  medium: { color: 2048, relief: 2048, anisotropy: 8, clearcoat: 0.35 },
  low: { color: 1536, relief: 1024, anisotropy: 4, clearcoat: 0 },
};

/** Rahmenprofil von der ebenen Fläche nach außen und unter das Brett (mm). */
function frameProfile(detail) {
  // Von unten nach oben gezeichnet, damit "außen" rechts liegt.
  const p = new Profile(250, -25)
    .l(256.6, -25)
    .l(257.4, -23.4)
    .a(257.6, -18.6, 1.0)
    .l(256.6, -18.2)
    .b(256.4, -15.2, 257.0, -13.0, 259.2, -12.2)
    .a(259.2, -7.6, 0.8)
    .l(257.9, -7.3)
    .b(257.6, -4.2, 255.8, -1.9, 252.2, -1.3)
    .l(251.6, -1.2)
    .a(FLAT, 0, 0.45);
  return p.sample({ ...detail, angle: Math.min(detail.angle, 18) }, 0.35).reverse();
}

/** Atlas der Ziffern und Buchstaben (weiß auf schwarz). */
function glyphAtlas() {
  const cell = 160, canvas = document.createElement('canvas');
  canvas.width = cell * 8; canvas.height = cell * 2;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = `600 ${Math.round(cell * 0.62)}px Georgia, "Times New Roman", "Liberation Serif", serif`;
  for (let i = 0; i < 8; i++) {
    g.fillText(FILES[i], cell * (i + 0.5), cell * 0.66);
    g.fillText(String(i + 1), cell * (i + 0.5), cell * 1.71);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

const BAKE_VERTEX = /* glsl */`
varying highp vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BAKE_FRAGMENT = /* glsl */`
precision highp float;
precision highp sampler3D;
varying highp vec2 vUv;
uniform sampler3D uVol;
uniform sampler2D uGlyphs;
uniform WoodParams uMaple;
uniform WoodParams uWalnut;
uniform WoodParams uFrame;
uniform float uHalf;      // halbe Texturbreite in mm
uniform bool uRelief;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Linie der halben Breite w, sauber geglättet
float line(float d, float w) { float a = max(uTexel * 0.75, 0.05); return 1.0 - smoothstep(w - a * 0.5, w + a, abs(d)); }

// Koordinaten-Einlage: x = Deckung, y = dünne Leimfuge am Rand
vec2 glyph(vec2 p, float r) {
  bool onZ = abs(p.y) > abs(p.x);
  float s = onZ ? sign(p.y) : sign(p.x);
  float along = onZ ? p.x : p.y;
  float idx = floor(along / 55.0 + 4.0);
  if (idx < 0.0 || idx > 7.0) return vec2(0.0);
  float c = (idx - 3.5) * 55.0;
  // Vorn und links für Weiß lesbar, hinten und rechts für Schwarz gedreht.
  vec2 q = onZ ? vec2(p.x - c, -(p.y - s * 237.2)) * s : vec2(p.x - s * 237.2, -(p.y - c)) * -s;
  vec2 cellUv = q / 15.0 + 0.5;
  if (any(lessThan(cellUv, vec2(0.02))) || any(greaterThan(cellUv, vec2(0.98)))) return vec2(0.0);
  float col = onZ ? idx : 7.0 - idx;
  vec2 uv = vec2((col + cellUv.x) / 8.0, ((onZ ? 1.0 : 0.0) + cellUv.y) / 2.0);
  float m = textureLod(uGlyphs, uv, max(0.0, log2(uTexel * 160.0 / 15.0))).r;
  return vec2(smoothstep(0.35, 0.65, m), smoothstep(0.02, 0.35, m) * (1.0 - smoothstep(0.45, 0.8, m)));
}

void surface(vec2 p, out vec3 col, out float height, out float rough) {
  float r = max(abs(p.x), abs(p.y));
  float h, ro;
  height = 0.0;
  if (r < 220.0) {
    vec2 g = (p + 220.0) / 55.0, id = clamp(floor(g), 0.0, 7.0), f = (g - id - 0.5) * 55.0;
    float k1 = hash(id + 1.7), k2 = hash(id + 9.2), k3 = hash(id + 23.9), k4 = hash(id + 41.3);
    // a1 (vorn links, id = (0,7)) ist dunkel.
    bool dark = mod(id.x + id.y, 2.0) > 0.5;
    float rot = (k1 - 0.5) * 0.07;
    vec2 q = mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * f;
    if (k2 > 0.5) q.y = -q.y;
    WoodParams w;
    if (dark) w = uWalnut; else w = uMaple;
    // Mal Fladerschnitt, mal ruhiger Halbriftschnitt
    w.pith = vec2((k3 - 0.5) * 90.0, 16.0 + 60.0 * k4);
    vec3 wp = vec3(q.x, q.y + k1 * 900.0, 0.0);
    woodSample(uVol, wp, w, col, h, ro);
    // Jedes Feld leicht anders getönt (Helligkeit und Wärme)
    col *= 0.90 + 0.20 * k3;
    col *= vec3(1.0 + 0.05 * (k4 - 0.5), 1.0, 1.0 - 0.10 * (k4 - 0.5));
    // Haarfeine Fuge zum Nachbarfeld
    vec2 e = 27.5 - abs(f);
    float j = line(min(e.x, e.y), 0.09);
    col *= 1.0 - 0.62 * j;
    h -= j * 0.9;
    ro += j * 0.15;
  } else {
    bool onZ = abs(p.y) > abs(p.x);
    float side = onZ ? (p.y > 0.0 ? 0.0 : 1.0) : (p.x > 0.0 ? 2.0 : 3.0);
    float across = r * (onZ ? sign(p.y) : sign(p.x)), along = onZ ? p.x : p.y;
    float k = hash(vec2(side, 5.0));
    // Rahmenleiste, Maserung läuft längs; Gehrung in den Ecken
    WoodParams w = uFrame;
    w.pith = vec2(-20.0 + 60.0 * k, 55.0);
    woodSample(uVol, vec3(across + 40.0 * k, along + 1300.0 * k, 9.0 * side), w, col, h, ro);
    col *= 0.92 + 0.14 * k;
    float mitre = line((abs(p.x) - abs(p.y)) * 0.7071, 0.07) * step(224.0, r);
    // Einlegeadern: Ebenholz, Ahorn, Ebenholz
    vec3 mc; float mh, mr;
    WoodParams m = uMaple; m.pith = vec2(5.0, 40.0);
    woodSample(uVol, vec3(across * 0.8 + 11.0, along + 300.0 * k, 3.0 * side + 50.0), m, mc, mh, mr);
    vec3 eb = vec3(0.018, 0.012, 0.009) * (0.8 + 0.5 * mh);
    float a = uTexel * 0.6;
    float inner = 1.0 - smoothstep(221.1 - a, 221.1 + a, r);
    float light = smoothstep(221.1 - a, 221.1 + a, r) * (1.0 - smoothstep(223.2 - a, 223.2 + a, r));
    float outer = smoothstep(223.2 - a, 223.2 + a, r) * (1.0 - smoothstep(224.3 - a, 224.3 + a, r));
    col = mix(col, eb, clamp(inner + outer, 0.0, 1.0));
    col = mix(col, mc * 1.05, light);
    h = mix(h, mh, light);
    // Koordinaten aus Ahorn
    vec2 gl = glyph(p, r);
    col = mix(col, mc * 0.92, gl.x * step(r, 249.0));
    col *= 1.0 - 0.45 * gl.y;
    h -= gl.y * 0.5;
    float j = max(max(line(r - 220.0, 0.08), line(r - 224.3, 0.08)), mitre);
    col *= 1.0 - 0.55 * j;
    h -= j * 0.8;
    // Rillen des Profils: Beize sammelt sich in den Hohlkehlen
    ro += j * 0.12;
  }
  // Lackverlauf: kaum sichtbare, weite Wellen brechen Spiegelungen realistisch
  float peel = woodS(uVol, vec3(p * 0.16, 3.0)).x * 0.5 + woodS(uVol, vec3(p * 0.45, 9.0)).y * 0.18;
  height = h * 0.016 + peel * 0.012;
  rough = clamp(0.40 + ro + (woodS(uVol, vec3(p * 0.03, 17.0)).x - 0.5) * 0.08, 0.12, 1.0);
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0 * uHalf;
  vec3 c; float h, r;
  surface(p, c, h, r);
  if (!uRelief) { gl_FragColor = vec4(c, 1.0); return; }
  vec3 c2; float hx, hy, r2;
  const float s = 0.22;
  surface(p + vec2(s, 0.0), c2, hx, r2);
  surface(p + vec2(0.0, s), c2, hy, r2);
  vec3 n = normalize(vec3((h - hx) / s, (h - hy) / s, 1.0));
  gl_FragColor = vec4(n * 0.5 + 0.5, r);
}`;

function bakeTextures(renderer, quality, half) {
  const cfg = SETTINGS[quality] ?? SETTINGS.high;
  const max = renderer.capabilities.maxTextureSize;
  const anisotropy = Math.min(cfg.anisotropy, renderer.capabilities.getMaxAnisotropy());
  const make = (size, colorSpace, name) => {
    const n = Math.min(size, max);
    const rt = new THREE.WebGLRenderTarget(n, n, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      generateMipmaps: true, depthBuffer: false, stencilBuffer: false, anisotropy,
    });
    rt.texture.name = name;
    return rt;
  };
  const color = make(cfg.color, THREE.SRGBColorSpace, 'brett-farbe');
  const relief = make(cfg.relief, THREE.NoColorSpace, 'brett-relief');

  function bake() {
    const volume = createNoiseVolume();
    const glyphs = glyphAtlas();
    const material = new THREE.ShaderMaterial({
      vertexShader: BAKE_VERTEX,
      fragmentShader: BAKE_FRAGMENT.replace('uniform sampler3D uVol;', `uniform float uTexel;     // mm je Texel\n#define WOOD_TEXEL uTexel\n${WOOD_GLSL}\nuniform sampler3D uVol;`),
      uniforms: {
        uVol: { value: volume }, uGlyphs: { value: glyphs },
        uMaple: { value: woodUniform(WOODS.maple) },
        uWalnut: { value: woodUniform(WOODS.walnut) },
        uFrame: { value: woodUniform({ ...WOODS.walnut, early: WOODS.mahogany.early }) },
        uHalf: { value: half }, uTexel: { value: 1 }, uRelief: { value: false },
      },
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    triangle.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const mesh = new THREE.Mesh(triangle, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene().add(mesh), camera = new THREE.Camera();

    const saved = {
      target: renderer.getRenderTarget(), face: renderer.getActiveCubeFace(), mip: renderer.getActiveMipmapLevel(),
      autoClear: renderer.autoClear, xr: renderer.xr.enabled, shadow: renderer.shadowMap.needsUpdate,
    };
    renderer.autoClear = false;
    renderer.xr.enabled = false;
    try {
      for (const [rt, isRelief] of [[color, false], [relief, true]]) {
        const n = rt.width, tiles = Math.ceil(n / 512), step = n / tiles;
        material.uniforms.uRelief.value = isRelief;
        material.uniforms.uTexel.value = 2 * half / n;
        rt.texture.generateMipmaps = true;
        renderer.initRenderTarget(rt);
        rt.scissorTest = true;
        // In Kacheln backen: kein einzelner Zeichenaufruf blockiert eine
        // mobile GPU zu lange. Mipmaps erst mit der letzten Kachel.
        for (let i = 0; i < tiles * tiles; i++) {
          const x = i % tiles, y = Math.floor(i / tiles);
          rt.scissor.set(Math.floor(x * step), Math.floor(y * step), Math.ceil(step) + 1, Math.ceil(step) + 1);
          rt.texture.generateMipmaps = i === tiles * tiles - 1;
          renderer.setRenderTarget(rt);
          renderer.render(scene, camera);
        }
        rt.scissorTest = false;
        rt.scissor.set(0, 0, n, n);
      }
    } finally {
      renderer.setRenderTarget(saved.target, saved.face, saved.mip);
      renderer.autoClear = saved.autoClear;
      renderer.xr.enabled = saved.xr;
      renderer.shadowMap.needsUpdate = saved.shadow;
      material.dispose(); triangle.dispose(); volume.dispose(); glyphs.dispose();
    }
  }
  bake();

  // Nach einem Kontextverlust (iPad im Hintergrund) neu backen.
  const canvas = renderer.domElement;
  const restored = () => setTimeout(bake, 0);
  canvas?.addEventListener?.('webglcontextrestored', restored);
  return {
    color: color.texture, relief: relief.texture,
    dispose() {
      canvas?.removeEventListener?.('webglcontextrestored', restored);
      color.dispose(); relief.dispose();
    },
  };
}

/** Quadratisch umlaufendes Profil mit Gehrungen; UV folgt der Abwicklung. */
function boardGeometry(profile) {
  const pts = [{ r: 0, y: 0, nr: 0, ny: 1 }, { r: FLAT, y: 0, nr: 0, ny: 1 }, ...profile];
  // Abgewickelte Breite: eben bis FLAT, danach Bogenlänge.
  const u = [0];
  for (let i = 1; i < pts.length; i++) {
    u.push(i === 1 ? pts[1].r : u[i - 1] + Math.hypot(pts[i].r - pts[i - 1].r, pts[i].y - pts[i - 1].y));
  }
  const half = Math.ceil(u[u.length - 1]) + 1;
  const pos = [], nor = [], uv = [], idx = [];
  const sides = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // Außenrichtung (x, z)
  for (const [ox, oz] of sides) {
    const tx = oz, tz = -ox; // Laufrichtung längs der Seite
    const base = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      for (const s of [-1, 1]) {
        pos.push((ox * p.r + tx * p.r * s) / 1000, p.y / 1000, (oz * p.r + tz * p.r * s) / 1000);
        nor.push(ox * p.nr, p.ny, oz * p.nr);
        uv.push((ox * u[i] + tx * p.r * s) / (2 * half) + 0.5, (oz * u[i] + tz * p.r * s) / (2 * half) + 0.5);
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, d);
      if (i > 0) idx.push(a, d, b);
    }
    // Boden
    const n = pos.length / 3;
    pos.push(0, -0.025, 0); nor.push(0, -1, 0); uv.push(0.5, 0.5);
    for (const s of [-1, 1]) {
      pos.push((ox + tx * s) * 0.25, -0.025, (oz + tz * s) * 0.25); nor.push(0, -1, 0);
      uv.push((ox * 230 + tx * 230 * s) / (2 * half) + 0.5, (oz * 230 + tz * 230 * s) / (2 * half) + 0.5);
    }
    idx.push(n, n + 2, n + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { geometry: g, half };
}

/** Feldname -> Mittelpunkt auf der Brettoberfläche (lokal, y = 0). */
export function squareToLocal(square) {
  const file = square.charCodeAt(0) - 97, rank = square.charCodeAt(1) - 49;
  return new THREE.Vector3((file - 3.5) * SQUARE, 0, (3.5 - rank) * SQUARE);
}

/** Lokaler Punkt -> Feldname oder null außerhalb der Spielfläche. */
export function localToSquare(v) {
  const file = Math.floor(v.x / SQUARE + 4), rank = Math.floor(4 - v.z / SQUARE);
  if (!(file >= 0 && file < 8 && rank >= 0 && rank < 8)) return null;
  return FILES[file] + (rank + 1);
}

export async function createBoard({ renderer, quality = 'high' } = {}) {
  const cfg = SETTINGS[quality] ?? SETTINGS.high;
  const { geometry, half } = boardGeometry(frameProfile(DETAIL[quality] ?? DETAIL.high));
  const textures = bakeTextures(renderer, quality, half);
  const material = new THREE.MeshPhysicalMaterial({
    map: textures.color,
    normalMap: textures.relief,
    normalScale: new THREE.Vector2(1, 1),
    roughness: 1, metalness: 0,
    clearcoat: cfg.clearcoat, clearcoatRoughness: 0.30,
  });
  material.name = 'brett';
  // Die Rauheit steckt im Alphakanal der Relieftextur.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      'float roughnessFactor = roughness * texture2D(normalMap, vNormalMapUv).a;');
  };
  material.customProgramCacheKey = () => 'schach-brett-1';

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'brett';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.name = 'schachbrett';
  group.add(mesh);

  return {
    group,
    squareToLocal,
    localToSquare,
    dispose() {
      group.removeFromParent();
      geometry.dispose();
      material.dispose();
      textures.dispose();
    },
  };
}
