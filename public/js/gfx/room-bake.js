// Vorberechnung des indirekten Lichts auf der GPU: Für viele Punkte auf Fenster, Feuer, Lampe und angestrahlten Flächen
// wird je eine kleine Tiefenkarte gezeichnet und das Licht für alle Eckpunkte des Raums aufsummiert (mit weichen Schatten).
import * as THREE from 'three';
import { Quad, rawMaterial } from './room-textures.js';
import { ROOM, WIN, FIRE, LAMP } from './room-furniture.js';
import { rng } from './room-geo.js';

const FAR = 11, W = 512;
const depthMat = () => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { uO: { value: new THREE.Vector3() }, uSun: { value: 0 } },
  vertexShader: `in vec3 position; uniform mat4 viewMatrix,projectionMatrix,modelMatrix; out vec3 vW; out float vZ; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; vZ=gl_Position.z/gl_Position.w*.5+.5; }`,
  fragmentShader: `precision highp float; in vec3 vW; in float vZ; uniform vec3 uO; uniform float uSun; out vec4 o; void main(){ float d=uSun>.5?vZ:distance(vW,uO)/${FAR.toFixed(1)}; vec4 e=fract(clamp(d,0.,.99999)*vec4(1.,255.,65025.,16581375.)); e-=e.yzww*vec4(1./255.,1./255.,1./255.,0.); o=e; }` });

const GATHER = /* glsl */`
uniform sampler2D tP,tN,tD,tE; uniform mat4 uVP; uniform vec3 uO,uNl; uniform vec4 uW; uniform int uId,uMode; uniform float uMin; out vec4 o;
float un(vec4 c){ return dot(c,vec4(1.,1./255.,1./65025.,1./16581375.)); }
void main(){ ivec2 t=ivec2(gl_FragCoord.xy); vec4 P=texelFetch(tP,t,0); if(P.w<.5){o=vec4(0.);return;} vec3 n=texelFetch(tN,t,0).xyz; vec3 p=P.xyz+n*.014; vec3 d=uO-p; float r2=dot(d,d), r=sqrt(r2); d/=r; float cr=dot(n,d); float two=texelFetch(tN,t,0).w; if(two>.5)cr=abs(cr); float cs=uMode==1?1.:dot(uNl,-d); if(cr<=0.||cs<=0.){o=vec4(0.);return;}
  float v=1.; vec4 h=uVP*vec4(p,1.); if(h.w>0.){ vec2 q=h.xy/h.w; if(abs(q.x)<.995&&abs(q.y)<.995){ float z=un(textureLod(tD,q*.5+.5,0.))*${FAR.toFixed(1)}; v=smoothstep(-.10,-.035,z-r); } }
  vec4 w=uW; if(uId>=0)w*=texelFetch(tE,ivec2(uId%${W},uId/${W}),0); o=w*(cr*cs*v/max(r2,uMin)); }`;

export function bakeLight(renderer, { positions, normals, twoSided, occluder, quality, table }) {
  const n = positions.length / 3, H = Math.ceil(n / W), P = new Float32Array(W * H * 4), N = new Float32Array(W * H * 4);
  for (let k = 0; k < n; k++) { P[k * 4] = positions[k * 3]; P[k * 4 + 1] = positions[k * 3 + 1]; P[k * 4 + 2] = positions[k * 3 + 2]; P[k * 4 + 3] = 1; N[k * 4] = normals[k * 3]; N[k * 4 + 1] = normals[k * 3 + 1]; N[k * 4 + 2] = normals[k * 3 + 2]; N[k * 4 + 3] = twoSided[k]; }
  const tex = a => { const t = new THREE.DataTexture(a, W, H, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const tP = tex(P), tN = tex(N), acc = () => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const b1 = acc(), b2 = acc(), ds = quality === 'high' ? 384 : 256, dep = new THREE.WebGLRenderTarget(ds, ds, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const scene = new THREE.Scene(), dm = depthMat(), occ = new THREE.Mesh(occluder, dm); occ.frustumCulled = false; scene.add(occ);
  const cam = new THREE.PerspectiveCamera(148, 1, .025, 14), quad = new Quad(), VP = new THREE.Matrix4();
  const g = rawMaterial(GATHER, { tP: { value: tP }, tN: { value: tN }, tD: { value: dep.texture }, tE: { value: b1.texture }, uVP: { value: VP }, uO: { value: new THREE.Vector3() }, uNl: { value: new THREE.Vector3() }, uW: { value: new THREE.Vector4() }, uId: { value: -1 }, uMode: { value: 0 }, uMin: { value: .05 } },
    { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true });
  const u = g.uniforms, clear = new THREE.Color(1, 1, 1); renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(b1); renderer.clear(); renderer.setRenderTarget(b2); renderer.clear();
  const shoot = (o, nl, w, target, id = -1, mode = 0, min = .05) => {
    cam.position.set(...o); cam.up.set(Math.abs(nl[1]) > .9 ? 1 : 0, Math.abs(nl[1]) > .9 ? 0 : 1, 0); cam.lookAt(o[0] + nl[0], o[1] + nl[1], o[2] + nl[2]); cam.updateMatrixWorld(); dm.uniforms.uO.value.set(...o);
    renderer.setClearColor(clear, 1); renderer.setRenderTarget(dep); renderer.clear(); renderer.render(scene, cam);
    VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); u.uO.value.set(...o); u.uNl.value.set(...nl); u.uW.value.set(...w); u.uId.value = id; u.uMode.value = mode; u.uMin.value = min; u.tE.value = target === b1 ? tP : b1.texture; quad.draw(renderer, g, target);
  };
  const Q = quality === 'high' ? 1.5 : quality === 'medium' ? 1 : .7, halton = (i, b) => { let f = 1, r = 0; while (i) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  // 1. Himmelslicht durch die Fenster
  { const c = Math.round(28 * Q); for (const [a, b] of WIN.list) { const A = (b - a - .1) * (WIN.y1 - WIN.y0 - .1) * .88; for (let k = 1; k <= c; k++) shoot([WIN.glass + .045, WIN.y0 + .07 + halton(k, 2) * (WIN.y1 - WIN.y0 - .14), a + .07 + halton(k, 3) * (b - a - .14)], [1, 0, 0], [A / c, 0, 0, 0], b1); } }
  // 2. Feuer
  { const c = Math.round(10 * Q); for (let k = 1; k <= c; k++) shoot([FIRE.x - .05 - .06 * halton(k, 5), FIRE.y - .06 + .30 * halton(k, 2), FIRE.z + (halton(k, 3) - .5) * .42], [-1, 0, 0], [0, 0, 1 / c, 0], b1, -1, 0, .03);
    for (let k = 1; k <= 3; k++) shoot([FIRE.x + .05, FIRE.y + .02, FIRE.z + (k - 2) * .14], [0, 1, 0], [0, 0, .10, 0], b1, -1, 0, .02); shoot([FIRE.x, FIRE.y + .1, FIRE.z], [1, 0, 0], [0, 0, .5, 0], b1, -1, 0, .03); }
  // 3. Stehlampe: Kegel nach unten und oben, gedämpft durch den Schirm
  { const { x, y, z } = LAMP; for (let k = 0; k < 3; k++) { const a = k * 2.094, r = .09; shoot([x + Math.cos(a) * r, y - .165, z + Math.sin(a) * r], [0, -1, 0], [0, 0, 0, .20], b1, -1, 0, .02); shoot([x + Math.cos(a) * r * .6, y + .15, z + Math.sin(a) * r * .6], [0, 1, 0], [0, 0, 0, .17], b1, -1, 0, .02); }
    for (let k = 0; k < 6; k++) { const a = k * 1.0472, c = Math.cos(a), s = Math.sin(a); shoot([x + c * .22, y, z + s * .22], [c, 0, s], [0, 0, 0, .15], b1, -1, 0, .02); } }
  // 4. Rückstrahlung der Sonnenflecken von Boden, Teppich und Tisch
  { const c = Math.round(16 * Q); for (const [a, b] of WIN.list) { const area = (b - a - .2) * (WIN.y1 - WIN.y0 - .17), flux = area * .815; for (let k = 1; k <= c; k++) { const y = WIN.y0 + .06 + halton(k, 2) * (WIN.y1 - WIN.y0 - .12), z = a + .08 + halton(k, 3) * (b - a - .16); let t = (y - ROOM.fl) / .6, rho = .20, h = ROOM.fl; const tt = (y + .025) / .6; if (Math.abs(WIN.glass + tt) < table[0] && Math.abs(z + tt * .35) < table[1]) { t = tt; h = -.025; rho = .22; } const px = WIN.glass + t, pz = z + t * .35; if (h < -.1 && Math.abs(px) < 1.1 && Math.abs(pz) < 1.5) rho = .11; shoot([px, h + .03, pz], [0, 1, 0], [0, flux / c * rho / Math.PI, 0, 0], b2, -1, 0, .10); } } }
  // 5. Zweite Streuung an allen großen Flächen
  { const R = rng(77), tri = []; let sum = 0; const x = positions; const I = table[2]; for (let k = 0; k < I.length; k += 3) { const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3, ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2], vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2]; sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; tri.push(sum); }
    const c = Math.round(80 * Q); for (let k = 0; k < c; k++) { const s = (k + R()) / c * sum; let lo = 0, hi = tri.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; tri[m] < s ? lo = m + 1 : hi = m; } const id = I[lo * 3], nn = [normals[id * 3], normals[id * 3 + 1], normals[id * 3 + 2]], o = [0, 1, 2].map(j => x[id * 3 + j] + nn[j] * .05); const rho = .36, w = sum / c * rho / Math.PI * 1.35; shoot(o, nn, [w, 0, w, w], b2, id, 0, .35); } }
  renderer.setRenderTarget(null);
  for (const t of [dep, tP, tN, g, dm, quad]) t.dispose();
  return { b1, b2, dispose() { b1.dispose(); b2.dispose(); } };
}

// Feste Sonnen-Schattenkarte der Einrichtung (einmalig gezeichnet, nur für Raumflächen).
export function bakeSunMap(renderer, occluder, sunDir, size) {
  const rt = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), dm = depthMat(); dm.uniforms.uSun.value = 1;
  const cam = new THREE.OrthographicCamera(-2.5, 2.5, 1.75, -1.75, .1, 9), scene = new THREE.Scene(), m = new THREE.Mesh(occluder, dm); m.frustumCulled = false; scene.add(m);
  const c = new THREE.Vector3(-.6, -.45, .25); cam.position.copy(c).addScaledVector(sunDir, 4.6); cam.lookAt(c); cam.updateMatrixWorld(); renderer.setClearColor(0xffffff, 1); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(null); dm.dispose();
  return { rt, matrix: new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse) };
}
