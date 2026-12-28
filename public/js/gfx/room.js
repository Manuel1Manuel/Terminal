// Studierzimmer mit Kamin: Einrichtung, Licht, Fenster mit vier Jahreszeiten. Schnittstelle siehe docs/ARCHITEKTUR.md (G1).
import * as THREE from 'three';
import { createTextures, createPanorama } from './room-textures.js';
import { buildFurniture, ROOM, WIN, FIRE, LAMP } from './room-furniture.js';
import { patchChunks, shared, staticMaterial, SUN_DIR } from './room-material.js';
import { bakeLight, bakeSunMap } from './room-bake.js';
import { createSkyDome, createGlass, createWeather, createDust, createFire } from './room-outside.js';

patchChunks();

// Sonne (Beleuchtungsstärke), Himmel (Leuchtdichte im Fenster), Feuer, Lampe, Restlicht, Helligkeit der Außenwelt
const SEASONS = {
  1: { sun: [7.2, 6.60, 5.65], sky: [6.6, 7.15, 7.60], fire: [2.6, 1.12, .34], lamp: [1.5, .88, .40], amb: [0.145, 0.150, 0.153], out: 1.12, art: 1 },
  2: { sun: [8.3, 7.45, 6.05], sky: [6.4, 6.95, 7.35], fire: [2.0, .86, .26], lamp: [1.3, .76, .34], amb: [0.145, 0.148, 0.146], out: 1.15, art: 0 },
  3: { sun: [7.9, 5.75, 3.40], sky: [6.4, 6.05, 5.50], fire: [3.6, 1.55, .48], lamp: [2.0, 1.18, .52], amb: [0.145, 0.136, 0.122], out: 1.05, art: 3 },
  4: { sun: [3.2, 2.95, 2.65], sky: [6.9, 7.35, 8.00], fire: [3.9, 1.68, .51], lamp: [2.5, 1.46, .64], amb: [0.136, 0.148, 0.163], out: 1.08, art: 4 }
};
const KEYS = ['sun', 'sky', 'fire', 'lamp', 'amb'];
const shadowSize = q => q === 'high' ? 3072 : q === 'medium' ? 2048 : 1280;
const pause = () => new Promise(r => setTimeout(r, 0));

export async function createRoom({ scene, renderer, quality = 'medium', camera }) {
  const old = saveState(renderer); renderer.autoClear = false; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = true;
  let tex = createTextures(renderer, quality), pano = createPanorama(renderer, quality, SUN_DIR);
  restoreState(renderer, old); await pause();

  // ---- Einrichtung verschmelzen ----
  const { batches, colliders } = buildFurniture(quality), group = new THREE.Group(); group.name = 'Raum';
  const U = shared(), T = tex.sets, S = (n, o) => staticMaterial(n ? T[n] : null, U, o);
  const defs = {
    floor: ['oak', { floor: true, normal: .9, rough: 1.05, color: [.92, .86, .80] }], dark: ['dark', { normal: 1, rough: 1 }], table: ['table', { normal: .8, rough: 1 }], plaster: ['plaster', { normal: .9 }], plasterW: ['plaster', { normal: .9 }], breast: ['plaster', { normal: .9 }],
    paint: ['plaster', { normal: .22, rough: .55 }], stone: ['stone', { normal: 1 }], brick: ['brick', { normal: .9 }], leather: ['leather', { normal: 1 }], curtain: ['linen', { normal: .8, double: true, trans: .16 }], fringe: ['linen', { normal: .4, double: true }], bark: ['bark', { normal: 1, double: true, ember: true }],
    rug: ['rug', { normal: .8 }], books: ['books', { normal: .8, double: true }], pics: ['pics', { normal: .5 }], shade: ['linen', { normal: .5, double: true, shade: true }], paper: ['plaster', { normal: .15, rough: .8 }], brass: [null, { metal: 1, rough: .27, color: [.74, .50, .21] }], gilt: ['plaster', { metal: 1, rough: .42, normal: .7, color: [.80, .55, .23] }], iron: [null, { metal: .85, rough: .55, color: [.055, .052, .05] }], ceramic: [null, { rough: .16 }]
  };
  let total = 0; const ranges = [], mats = {}, meshes = {};
  for (const [name, b] of Object.entries(batches)) {
    if (!defs[name]) throw new Error('Raum: Material fehlt: ' + name);
    const [set, o] = defs[name], m = S(set, { ...o, color: o.color ? new THREE.Color(...o.color) : undefined }); m.name = 'raum-' + name; m.userData.set = set; mats[name] = m;
    const mesh = new THREE.Mesh(b.build(total), m); mesh.name = name; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; meshes[name] = mesh; group.add(mesh); ranges.push([b, total]); total += b.count;
  }
  // Nur die kleinen Dinge auf dem Tisch werfen Echtzeitschatten in die enge Sonnenkarte
  const small = smallCasters(); group.add(small);

  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), two = new Float32Array(total), occ = [], occS = [], all = [];
  for (const [b, o] of ranges) { pos.set(b.p, o * 3); nor.set(b.n, o * 3); const d = ['curtain', 'shade', 'bark'].includes(b.name) ? 1 : 0; for (let k = 0; k < b.count; k++) two[o + k] = d; for (const i of b.i) { all.push(i + o); if (b.occluder) { occ.push(i + o); if (b.name !== 'plasterW' && b.name !== 'paint') occS.push(i + o); } } }
  // Stellvertreter für das Schachbrett (G2), damit am Rand weiche Kontaktschatten entstehen
  const box = new THREE.BoxGeometry(.52, .025, .52).translate(0, -.0125, 0), opos = new Float32Array(pos.length + box.attributes.position.array.length); opos.set(pos); opos.set(box.attributes.position.array, pos.length); for (const i of box.index.array) { occ.push(i + total); occS.push(i + total); } box.dispose();
  const occluder = new THREE.BufferGeometry(); occluder.setAttribute('position', new THREE.BufferAttribute(opos, 3)); occluder.setIndex(new THREE.Uint32BufferAttribute(occ, 1));
  for (const b of Object.values(batches)) b.p = b.n = b.t = b.c = b.i = null;
  await pause();

  // ---- Licht vorberechnen ----
  let st = saveState(renderer); renderer.autoClear = false; renderer.toneMapping = THREE.NoToneMapping;
  const light = bakeLight(renderer, { positions: pos, normals: nor, twoSided: two, occluder, quality, table: [.55, .45, all] });
  occluder.setIndex(new THREE.Uint32BufferAttribute(occS, 1)); // Fensteröffnungen übernimmt rmSun() analytisch
  const sunMap = bakeSunMap(renderer, occluder, SUN_DIR, quality === 'low' ? 1024 : 2048); restoreState(renderer, st); occluder.dispose();
  U.uBake1.value = light.b1.texture; U.uBake2.value = light.b2.texture; U.uSunMap.value = sunMap.rt.texture; U.uSunMat.value.copy(sunMap.matrix);
  await pause();

  // ---- Lichtquellen ----
  const sun = new THREE.DirectionalLight(0xffffff, 1); sun.name = 'Sonne'; sun.position.copy(SUN_DIR).multiplyScalar(3); sun.target.position.set(0, 0, 0); sun.castShadow = true; group.add(sun, sun.target); fitShadow(sun, shadowSize(quality));
  const fireLight = new THREE.PointLight(0xffffff, 1, 0, 2); fireLight.name = 'Feuerschein'; fireLight.position.set(FIRE.x - .12, -.12, FIRE.z); group.add(fireLight);
  const sky = createSkyDome(), glass = createGlass(), weather = createWeather(), dust = createDust(), fire = createFire(); group.add(sky, glass, weather, dust, fire);
  weather.geometry.setDrawRange(0, 0);

  // ---- Zustand der Jahreszeiten ----
  const cur = {}, from = {}, to = {}; for (const k of KEYS) { cur[k] = new THREE.Color(); from[k] = new THREE.Color(); to[k] = new THREE.Color(); }
  let season = 0, blend = 1, outA = 1, outB = 1, art = 0, nextArt = 0, amount = 0, flick = 1, face = -1, envDirty = false;
  const apply = () => { U.uSky.value.copy(cur.sky); U.uSunB.value.copy(cur.sun); U.uAmb.value.copy(cur.amb); U.uLampC.value.copy(cur.lamp); sun.color.copy(cur.sun); sun.intensity = 1; dust.material.uniforms.uC.value.copy(cur.sun).multiplyScalar(.045); mats.shade.userData.own.uGlow.value.copy(cur.lamp).multiplyScalar(1.55); applyFire(); };
  const applyFire = () => { U.uFire.value.copy(cur.fire).multiplyScalar(flick); fireLight.color.copy(cur.fire); fireLight.intensity = .85 * flick; fire.material.uniforms.uP.value = .52 + .10 * cur.fire.r; mats.bark.userData.own.uGlow.value.copy(cur.fire).multiplyScalar(1.1 * flick); };

  // ---- Umgebungslicht: Aufnahme des Zimmers von der Tischmitte aus ----
  const envSize = quality === 'high' ? 256 : 128, cube = new THREE.WebGLCubeRenderTarget(envSize, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(.05, 30, cube); cubeCam.position.copy(U.uEnvPos.value); cubeCam.updateMatrixWorld(true);
  const capture = new THREE.Scene(); capture.matrixWorldAutoUpdate = false; capture.children = [group]; const pmrem = new THREE.PMREMGenerator(renderer);
  st = saveState(renderer); renderer.setClearColor(0x3a332c, 1); for (let k = 0; k < 6; k++) { renderer.setRenderTarget(cube, k); renderer.clear(); } let env = pmrem.fromCubemap(cube.texture); restoreState(renderer, st); capture.environment = env.texture;
  const shot = k => { // k = 0..5 eine Seite, -1 alle
    const s0 = saveState(renderer), auto = renderer.shadowMap.autoUpdate, au = weather.visible, ad = dust.visible; renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = true; renderer.setClearColor(0x000000, 1); weather.visible = dust.visible = glass.visible = false; sky.material.uniforms.uGain.value = outNow() * 3.4; group.updateMatrixWorld(true);
    if (k < 0) cubeCam.update(renderer, capture); else { renderer.shadowMap.autoUpdate = false; cube.texture.generateMipmaps = k === 5; renderer.setRenderTarget(cube, k); renderer.render(capture, cubeCam.children[k]); cube.texture.generateMipmaps = true; }
    renderer.shadowMap.autoUpdate = auto; weather.visible = au; dust.visible = ad; glass.visible = true; sky.material.uniforms.uGain.value = outNow(); restoreState(renderer, s0); };
  const refresh = () => { const s0 = saveState(renderer); env = pmrem.fromCubemap(cube.texture, env); restoreState(renderer, s0); };
  const outNow = () => outA + (outB - outA) * smooth01(blend);

  function setSeason(n, immediate = false) {
    n = Math.min(4, Math.max(1, Math.round(Number(n) || 2))); if (n === season) return; const p = SEASONS[n], su = sky.material.uniforms, first = season === 0, prev = blend < 1 && blend < .5 ? prevSeason : season;
    for (const k of KEYS) { from[k].copy(cur[k]); to[k].setRGB(...p[k]); }
    outA = first ? p.out : SEASONS[prev].out; outB = p.out; const s0 = saveState(renderer); renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; su.tB.value = pano.get(n, first ? n : prev); su.tA.value = first ? su.tB.value : pano.get(prev, n); restoreState(renderer, s0);
    prevSeason = prev || n; season = n; nextArt = p.art; blend = first || immediate ? 1 : 0; if (blend === 1) { for (const k of KEYS) cur[k].copy(to[k]); su.uMix.value = 1; su.uGain.value = outB; art = nextArt; amount = art ? 1 : 0; showWeather(); envDirty = !first; face = 0; } else { su.uMix.value = 0; face = 0; } apply();
  }
  let prevSeason = 0, qNow = quality;
  const counts = { 0: 0, 1: 90, 3: 110, 4: 1400 }; const showWeather = () => { const m = weather.material.uniforms; m.uArt.value = art; m.uA.value = amount; weather.geometry.setDrawRange(0, Math.round((counts[art] || 0) * (qNow === 'low' ? .55 : 1))); weather.visible = art > 0 && amount > 0; };

  setSeason(2, true); shot(-1); refresh(); scene.environment = env.texture; scene.environmentIntensity = 1; scene.add(group);
  // Zweite Aufnahme mit Spiegelungen aus der ersten
  shot(-1); refresh(); scene.environment = capture.environment = env.texture;

  const size = new THREE.Vector2(); let time = 0;
  function update(dt, elapsed) {
    dt = Math.min(Math.max(dt || 0, 0), .1); time = elapsed ?? time + dt;
    // Flackern: überlagerte Schwingungen, gelegentlich ein kurzes Aufzüngeln
    flick = .93 + .055 * Math.sin(time * 7.3) * Math.sin(time * 3.1 + 1.7) + .05 * Math.sin(time * 12.7 + 2 * Math.sin(time * 1.9)) + .045 * Math.sin(time * 1.3 + Math.sin(time * 5.1));
    fire.material.uniforms.uT.value = weather.material.uniforms.uT.value = dust.material.uniforms.uT.value = time % 3600;
    renderer.getDrawingBufferSize(size); weather.material.uniforms.uPx.value = dust.material.uniforms.uPx.value = size.y;
    if (art !== nextArt) { amount -= dt / 1.1; if (amount <= 0) { amount = 0; art = nextArt; } showWeather(); } else if (art && amount < 1) { amount = Math.min(1, amount + dt / 1.6); showWeather(); }
    if (blend < 1) { blend = Math.min(1, blend + dt / 2.8); const b = smooth01(blend); for (const k of KEYS) cur[k].lerpColors(from[k], to[k], b); sky.material.uniforms.uMix.value = b; sky.material.uniforms.uGain.value = outNow(); apply(); if (blend === 1) envDirty = true; stepEnv(); }
    else if (envDirty || face > 0) { if (envDirty && face === 0) envDirty = false; stepEnv(); applyFire(); }
    else applyFire();
  }
  // Je Bild nur eine Würfelseite; nach sechs Bildern wird das Umgebungslicht neu gefiltert
  function stepEnv() { shot(face); if (++face > 5) { face = 0; refresh(); } }

  function setQuality(q) {
    if (q === qNow || !['low', 'medium', 'high'].includes(q)) return; qNow = q; const s0 = saveState(renderer); renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false;
    const neu = createTextures(renderer, q), np = createPanorama(renderer, q, SUN_DIR); for (const m of Object.values(mats)) { const t = neu.sets[m.userData.set]; if (t) { m.userData.own.tAlb.value = t.alb; m.userData.own.tNrm.value = t.nrm; } }
    const su = sky.material.uniforms; su.tB.value = np.get(season, season); su.tA.value = blend < 1 && prevSeason ? np.get(prevSeason, season) : su.tB.value; tex.dispose(); pano.dispose(); tex = neu; pano = np; restoreState(renderer, s0); fitShadow(sun, shadowSize(q)); showWeather();
  }

  function dispose() {
    group.removeFromParent(); if (scene.environment === env.texture) scene.environment = null; capture.children = [];
    group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); sun.dispose(); fireLight.dispose(); tex.dispose(); pano.dispose(); light.dispose(); sunMap.rt.dispose(); env.dispose(); cube.dispose(); pmrem.dispose();
  }
  void camera; void LAMP; void WIN; void ROOM;
  return { group, update, setQuality, setSeason, colliders, sun, dispose };
}

const smooth01 = x => x * x * (3 - 2 * x);

// Schattenkamera genau auf den Tisch mit Figuren zuschneiden
function fitShadow(sun, size) {
  const c = sun.shadow.camera, v = new THREE.Vector3(), m = new THREE.Matrix4().lookAt(sun.position, sun.target.position, c.up).setPosition(sun.position).invert(), b = new THREE.Box3();
  for (const x of [-.56, .56]) for (const y of [-.03, .16]) for (const z of [-.46, .46]) b.expandByPoint(v.set(x, y, z).applyMatrix4(m));
  c.left = b.min.x; c.right = b.max.x; c.bottom = b.min.y; c.top = b.max.y; c.near = -b.max.z - .05; c.far = -b.min.z + .05; c.updateProjectionMatrix();
  sun.shadow.mapSize.set(size, size); sun.shadow.radius = size / 1024; sun.shadow.bias = -.0004; sun.shadow.normalBias = .0005; if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } sun.shadow.needsUpdate = true;
}

// Tasse und Füller als einfache, unsichtbare Schattenwerfer
function smallCasters() {
  const m = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), g = new THREE.Group(); g.name = 'Schattenwerfer';
  const add = (geo, x, y, z, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(0, ry, rz); o.castShadow = true; g.add(o); };
  add(new THREE.LatheGeometry([[0, .002], [.026, .001], [.031, .014], [.0375, .034], [.0395, .06], [.04, .078], [0, .078]].map(q => new THREE.Vector2(...q)), 28), -.455, -.022, -.395); add(new THREE.TorusGeometry(.024, .004, 8, 20), -.455 + .036 * Math.cos(.7), .022, -.395 - .036 * Math.sin(.7), .7); add(new THREE.CylinderGeometry(.005, .005, .13, 10), .337, -.0187, .391, .22, Math.PI / 2); return g;
}

const _col = new THREE.Color();
function saveState(r) { return { rt: r.getRenderTarget(), face: r.getActiveCubeFace(), mip: r.getActiveMipmapLevel(), tm: r.toneMapping, ac: r.autoClear, col: r.getClearColor(_col).getHex(THREE.LinearSRGBColorSpace), a: r.getClearAlpha(), xr: r.xr.enabled }; }
function restoreState(r, s) { r.setRenderTarget(s.rt, s.face, s.mip); r.toneMapping = s.tm; r.autoClear = s.ac; r.setClearColor(_col.setHex(s.col, THREE.LinearSRGBColorSpace), s.a); r.xr.enabled = s.xr; }
