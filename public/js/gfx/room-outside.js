// Außenwelt hinter dem Fenster, Wetter, Kaminfeuer und Staub im Sonnenstrahl. Alle Bewegung läuft im Shader.
import * as THREE from 'three';
import { NOISE } from './room-glsl.js';
import { PANO } from './room-textures.js';
import { GOBO } from './room-material.js';
import { ROOM, WIN, FIRE } from './room-furniture.js';
import { rng } from './room-geo.js';

const TAIL = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

export function createSkyDome() {
  const nu = 24, nv = 14, az = 89, p = [], u = [], idx = [], D = Math.PI / 180;
  for (let y = 0; y <= nv; y++) for (let x = 0; x <= nu; x++) { const a = (x / nu * 2 - 1) * az * D, e = (PANO.el0 + (PANO.el1 - PANO.el0) * y / nv) * D; p.push(-Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)); u.push((x / nu * 2 - 1) * az / PANO.az * .5 + .5, y / nv); }
  for (let y = 0; y < nv; y++) for (let x = 0; x < nu; x++) { const a = y * (nu + 1) + x; idx.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(idx);
  const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, depthWrite: false, uniforms: { tA: { value: null }, tB: { value: null }, uMix: { value: 0 }, uGain: { value: 1 } },
    vertexShader: `varying vec2 vU; void main(){ vU=uv; vec4 q=projectionMatrix*viewMatrix*vec4(cameraPosition+position*8.,1.);
      #ifdef USE_REVERSED_DEPTH_BUFFER
        gl_Position=vec4(q.xy,q.w*1e-7,q.w);
      #else
        gl_Position=vec4(q.xy,q.w*.9999999,q.w);
      #endif
    }`,
    fragmentShader: `uniform sampler2D tA,tB; uniform float uMix,uGain; varying vec2 vU; void main(){ vec2 u=clamp(vU,.002,.998); vec3 a=texture2D(tA,u).rgb, b=texture2D(tB,u).rgb; vec3 c=mix(a*a,b*b,uMix)*${PANO.scale.toFixed(1)}*uGain; gl_FragColor=vec4(c,1.);${TAIL}}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 10; mesh.name = 'Aussenwelt'; return mesh;
}

export function createGlass() {
  const p = [], n = [], idx = []; for (const [a, b] of WIN.list) { const k = p.length / 3, x = WIN.glass; p.push(x, WIN.y0, a, x, WIN.y0, b, x, WIN.y1, b, x, WIN.y1, a); for (let j = 0; j < 4; j++) n.push(1, 0, 0); idx.push(k, k + 2, k + 1, k, k + 3, k + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: .06, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: .32 }); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '( 0 > 1 )')); }; m.customProgramCacheKey = () => 'raum-glas'; const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 12; mesh.name = 'Glas'; return mesh;
}

// art: 0 aus, 1 Blütenblätter, 2 Pollen, 3 Laub, 4 Schnee
export function createWeather() {
  const N = 1400, R = rng(5), a = new Float32Array(N * 3), s = new Float32Array(N * 4); for (let k = 0; k < N; k++) { const d = Math.pow(R(), 1.5); a[k * 3] = -3.05 - d * 9; a[k * 3 + 1] = R(); a[k * 3 + 2] = (R() - .5) * (6 + d * 18) - d * 1.5; s.set([R(), R(), R(), R()], k * 4); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 4));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uT: { value: 0 }, uArt: { value: 0 }, uA: { value: 0 }, uPx: { value: 800 } },
    vertexShader: `attribute vec4 seed; uniform float uT,uArt,uPx; varying float vA; varying vec4 vS; varying float vR; void main(){ vS=seed; bool sn=uArt>3.5; float v=sn?.55+.5*seed.x:uArt>2.5?.75+.5*seed.x:.28+.2*seed.x; float H=6.; vec3 p=position; p.y=mod(position.y*H-uT*v,H)-2.6; float w=sn?.35:.9; p.x+=sin(uT*(.5+seed.y)+seed.z*40.)*.22*w; p.z+=sin(uT*(.4+seed.z*.8)+seed.w*40.)*.35*w+(sn?.25:.5)*sin(uT*.13+p.x)*1.; p.x=min(p.x,-3.0);
      vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float sz=sn?.011+.014*seed.w:.016+.018*seed.w; gl_PointSize=clamp(sz*uPx*projectionMatrix[1][1]*.5/max(-mv.z,.3),1.2,26.); vA=sn?.85:1.; vR=uT*(1.5+2.*seed.y)+seed.z*6.28; }`,
    fragmentShader: `uniform float uArt,uA; varying float vA; varying vec4 vS; varying float vR; void main(){ vec2 q=gl_PointCoord*2.-1.; vec3 c; float a; if(uArt>3.5){ a=smoothstep(1.,.15,length(q)); c=vec3(1.05,1.08,1.14); } else { float s=sin(vR),k=cos(vR); q=vec2(k*q.x-s*q.y,(s*q.x+k*q.y)/(.35+.6*abs(sin(vR*.7)))); a=smoothstep(1.,.8,length(q*vec2(1.,1.7))); c=uArt>2.5?mix(vec3(.50,.18,.03),vec3(.72,.42,.07),vS.x):vec3(.98,.78,.80); c*=.8+.4*abs(s); } a*=uA*vA; if(a<.01)discard; gl_FragColor=vec4(c,a);${TAIL}}` });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 11; pts.name = 'Wetter'; return pts;
}

export function createDust() {
  const N = 420, R = rng(9), a = new Float32Array(N * 3), s = new Float32Array(N * 3); for (let k = 0; k < N; k++) { a.set([-2.5 + R() * 3.6, -.6 + R() * 2.3, -1.9 + R() * 4.2], k * 3); s.set([R(), R(), R()], k * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 3));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uC: { value: new THREE.Color() }, uPx: { value: 800 } },
    vertexShader: GOBO + `attribute vec3 seed; uniform float uT,uPx; varying float vA; void main(){ vec3 p=position+vec3(sin(uT*.11+seed.x*30.),sin(uT*.07+seed.y*30.)*.7,cos(uT*.09+seed.z*30.))*.16; vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float z=max(-mv.z,.2); vA=rmSun(p)*(.35+.65*seed.x)*smoothstep(.35,.9,z)*(.6+.4*sin(uT*.8+seed.y*40.)); gl_PointSize=clamp((.0011+.0013*seed.z)*uPx*projectionMatrix[1][1]*.5/z,1.,4.); if(vA<.01)gl_Position=vec4(2.,2.,2.,1.); }`,
    fragmentShader: `uniform vec3 uC; varying float vA; void main(){ float d=length(gl_PointCoord*2.-1.); gl_FragColor=vec4(uC*vA*smoothstep(1.,.2,d),1.);${TAIL}}` });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 13; pts.name = 'Staub'; return pts;
}

export function createFire() {
  const cards = [[3.12, -.20, .30, .40, .1], [3.12, .15, .28, .44, .4], [3.06, -.03, .36, .52, .7], [2.99, -.14, .22, .30, .25], [2.98, .12, .24, .34, .85], [2.95, .0, .17, .22, .55]], c = [], q = [], s = [], idx = [];
  cards.forEach(([x, z, w, h, k], j) => { for (const [a, b] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { c.push(x, ROOM.fl + .135, z); q.push(a, b); s.push(w / 2, h, k); } idx.push(j * 4, j * 4 + 1, j * 4 + 2, j * 4, j * 4 + 2, j * 4 + 3); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(q, 2)); g.setAttribute('dim', new THREE.Float32BufferAttribute(s, 3)); g.setIndex(idx);
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uP: { value: 1 } },
    vertexShader: `attribute vec3 dim; varying vec2 vU; varying float vK; void main(){ vU=uv; vK=dim.z; vec3 r=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0])); vec3 p=position+r*uv.x*dim.x+vec3(0.,uv.y*dim.y,0.); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `precision highp float; precision highp int; uniform float uT,uP; varying vec2 vU; varying float vK; ${NOISE}
      void main(){ float t=uT*(1.05+.25*vK)+vK*31.; float x=vU.x,y=vU.y; x+=(fbm(vec2(x*1.1+vK*9.,y*1.7-t*1.25),3,3)-.5)*(.25+y*1.5); x+=(vn(vec2(x*4.+vK*5.,y*5.-t*2.6),9)-.5)*.30*y; float w=.80*pow(max(1.-y,0.),.62)*smoothstep(-.05,.16,y)+.001; float b=1.-abs(x)/w; float n=fbm(vec2(x*2.6+vK*17.,y*2.3-t*2.1),15,4); float tongues=fbm(vec2(x*5.+vK*3.,y*1.2-t*1.6),25,3); float f=clamp(b*1.25+(n-.5)*1.5+(tongues-.5)*.9-y*.80,0.,1.); f*=smoothstep(0.,.10,y)*smoothstep(1.,.8,abs(vU.x)); float e=f*f; vec3 c=mix(vec3(1.,.16,.018),mix(vec3(1.,.40,.07),vec3(1.,.70,.30),smoothstep(.55,1.,f)),smoothstep(.12,.6,f))*(e*3.4+pow(f,5.)*4.5); gl_FragColor=vec4(c*uP,1.);${TAIL}}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 14; mesh.name = 'Feuer'; return mesh;
}
export { FIRE };
