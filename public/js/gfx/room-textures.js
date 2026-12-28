// Erzeugt alle Texturen des Raums einmalig auf der GPU.
import * as THREE from 'three';
import { NOISE, WOOD, PLASTER, STONE, BRICK, LEATHER, LINEN, BARK, RUG, BOOKS, PICS, OUTSIDE } from './room-glsl.js';

const VERT = /* glsl */`out vec2 vU; void main(){ vU=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;
const HEAD = `precision highp float; precision highp int; precision highp sampler2D;\nin vec2 vU;\n`;

export class Quad {
  constructor() {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(this.geo); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
    this.cam = new THREE.Camera();
  }
  draw(renderer, material, target) { this.mesh.material = material; renderer.setRenderTarget(target); renderer.render(this.scene, this.cam); }
  dispose() { this.geo.dispose(); }
}

export function rawMaterial(frag, uniforms, extra = {}) {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'in vec3 position;\n' + VERT, fragmentShader: HEAD + frag, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...extra });
}

// Größe in Metern, Seitenverhältnis über Pixel; base = Pixel bei Qualität 'high'
const SPECS = {
  oak:     { glsl: WOOD, size: [2.0, 0.5], px: [2048, 1024], wood: { uC1: [.395, .235, .118], uC2: [.225, .115, .050], uC3: [.085, .042, .020], uRing: .0052, uBoard: 0, uRough: .47 } },
  dark:    { glsl: WOOD, size: [2.0, 0.5], px: [2048, 1024], wood: { uC1: [.150, .074, .036], uC2: [.070, .031, .015], uC3: [.022, .011, .007], uRing: .0060, uBoard: 0, uRough: .42 } },
  table:   { glsl: WOOD, size: [1.12, 0.92], px: [2048, 2048], clamp: true, wood: { uC1: [.168, .083, .038], uC2: [.073, .032, .015], uC3: [.030, .015, .009], uRing: .0058, uBoard: .153, uRough: .36 } },
  plaster: { glsl: PLASTER, size: [1.4, 1.4], px: [1024, 1024] },
  stone:   { glsl: STONE, size: [1.0, 1.0], px: [1024, 1024] },
  brick:   { glsl: BRICK, size: [.92, .852], px: [512, 512], repeat: true },
  leather: { glsl: LEATHER, size: [.32, .32], px: [1024, 1024] },
  linen:   { glsl: LINEN, size: [.28, .28], px: [1024, 1024] },
  bark:    { glsl: BARK, size: [.5, .5], px: [512, 512] },
  rug:     { glsl: RUG, size: [2.2, 3.0], px: [1536, 2048], clamp: true },
  books:   { glsl: BOOKS, size: [1, 1], px: [2048, 2048], clamp: true, hs: .00035 },
  pics:    { glsl: PICS, size: [1, 1], px: [1536, 1536], clamp: true, hs: .0010 }
};
export const TEX_SIZE = Object.fromEntries(Object.entries(SPECS).map(([k, s]) => [k, s.size]));

const NRM = /* glsl */`
uniform sampler2D tA,tH; uniform vec2 uSize; uniform float uHs; layout(location=0) out vec4 oA; layout(location=1) out vec4 oN;
float H(ivec2 p){ ivec2 s=textureSize(tH,0); return texelFetch(tH,clamp(p,ivec2(0),s-1),0).r; }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(tA,p,0); vec2 px=uSize/vec2(textureSize(tH,0));
  float x=(H(p+ivec2(1,0))-H(p-ivec2(1,0)))*uHs/(2.*px.x), y=(H(p+ivec2(0,1))-H(p-ivec2(0,1)))*uHs/(2.*px.y);
  float c=H(p); float av=(H(p+ivec2(3,0))+H(p-ivec2(3,0))+H(p+ivec2(0,3))+H(p-ivec2(0,3)))*.25; float cav=clamp(1.-(av-c)*uHs*260.,.55,1.);
  vec3 n=normalize(vec3(-x,-y,1.)); oA=vec4(sqrt(clamp(a.rgb*cav,0.,1.)),clamp(a.a,0.03,1.)); oN=vec4(n.xy*.5+.5,cav,1.); }`;

export function createTextures(renderer, quality) {
  const f = quality === 'high' ? 1 : quality === 'medium' ? .75 : .5;
  const maxA = renderer.capabilities.getMaxAnisotropy();
  const quad = new Quad(), out = {}, trash = [];
  for (const [name, s] of Object.entries(SPECS)) {
    const k = name === 'table' && quality !== 'low' ? 1 : f;
    const w = Math.round(s.px[0] * k), h = Math.round(s.px[1] * k);
    const tmp = new THREE.WebGLRenderTarget(w, h, { count: 2, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const u = { uSize: { value: new THREE.Vector2(...s.size) } };
    if (s.wood) for (const [n, v] of Object.entries(s.wood)) u[n] = { value: Array.isArray(v) ? new THREE.Vector3(...v) : v };
    const m1 = rawMaterial(NOISE + s.glsl + `uniform vec2 uSize; layout(location=0) out vec4 oA; layout(location=1) out vec4 oH;
      void main(){ vec3 c; float r,h; surf(vU*uSize,c,r,h); oA=vec4(c,r); oH=vec4(h,0.,0.,1.); }`, u);
    quad.draw(renderer, m1, tmp);
    const rt = new THREE.WebGLRenderTarget(w, h, { count: 2, type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: s.clamp ? THREE.ClampToEdgeWrapping : s.repeat ? THREE.RepeatWrapping : THREE.MirroredRepeatWrapping, wrapT: s.clamp ? THREE.ClampToEdgeWrapping : s.repeat ? THREE.RepeatWrapping : THREE.MirroredRepeatWrapping, anisotropy: Math.min(quality === 'low' ? 4 : 8, maxA) });
    const m2 = rawMaterial(NRM, { tA: { value: tmp.textures[0] }, tH: { value: tmp.textures[1] }, uSize: { value: new THREE.Vector2(...s.size) }, uHs: { value: s.hs ?? .001 } });
    quad.draw(renderer, m2, rt);
    trash.push(tmp, m1, m2);
    out[name] = { alb: rt.textures[0], nrm: rt.textures[1], size: s.size, rt };
  }
  for (const t of trash) t.dispose();
  return { sets: out, dispose() { for (const t of Object.values(out)) t.rt.dispose(); quad.dispose(); } };
}

export const PANO = { az: 78, el0: -34, el1: 56, scale: 3 }; // Grad; scale: größte speicherbare Leuchtdichte

export function createPanorama(renderer, quality, sunDir) {
  const w = quality === 'high' ? 2560 : quality === 'medium' ? 2048 : 1280, h = Math.round(w * .56);
  const mk = () => new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });
  const targets = new Map(), quad = new Quad();
  const mat = rawMaterial(NOISE + OUTSIDE + `out vec4 o; void main(){ float az=mix(-1.,1.,vU.x)*radians(${PANO.az.toFixed(1)}), el=mix(radians(${PANO.el0.toFixed(1)}),radians(${PANO.el1.toFixed(1)}),vU.y); vec3 c=land(az,el); o=vec4(sqrt(clamp(c/${PANO.scale.toFixed(1)},0.,1.)),1.); }`,
    { uS: { value: 2 }, uSunDir: { value: sunDir } });
  return {
    // Höchstens zwei Jahreszeiten bleiben im Speicher.
    get(season, keep) {
      if (targets.has(season)) return targets.get(season).texture;
      let rt = null;
      for (const [k, t] of targets) if (targets.size >= 2 && k !== keep) { rt = t; targets.delete(k); break; }
      rt = rt || mk(); mat.uniforms.uS.value = season;
      const old = renderer.getRenderTarget(); quad.draw(renderer, mat, rt); renderer.setRenderTarget(old);
      targets.set(season, rt); return rt.texture;
    },
    dispose() { for (const t of targets.values()) t.dispose(); mat.dispose(); quad.dispose(); }
  };
}
