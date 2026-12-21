import * as THREE from 'three';

// Alle Planeten-Variablen: [Schlüssel, Anzeige, min, max]
export const PLANET_VARS = [
  ['gravity','Schwerkraft',2,25],['sea','Meeresspiegel',-20,20],['mountain','Gebirge',0,90],['rough','Rauheit',.3,.65],
  ['landHue','Bodenfarbe',0,1],['sat','Sättigung',0,1],['waterHue','Wasserfarbe',0,1],['skyHue','Himmelsfarbe',0,1],
  ['haze','Dunst',0,1],['snow','Schneehöhe',5,80],['trees','Pflanzen',0,1],['treeHue','Pflanzenfarbe',0,1],
  ['treeSize','Pflanzengröße',.4,3],['rocks','Felsen',0,1],['day','Tageslänge (s)',30,600],['speed','Lauftempo',5,40],
] as const;
export type PlanetParams = Record<(typeof PLANET_VARS)[number][0], number> & { seed: number; type: string };

const BASE = { gravity:9.8, sea:0, mountain:40, rough:.5, landHue:.27, sat:.5, waterHue:.58, skyHue:.58, haze:.3, snow:40, trees:.6, treeHue:.3, treeSize:1, rocks:.4, day:240, speed:14 };
const TYPES: Record<string, Partial<PlanetParams>> = {
  azure: { sea:6, trees:.3 }, terra: { landHue:.07, sea:-20, skyHue:.07, trees:.03, snow:80 },
  gas: { landHue:.09, skyHue:.1, haze:1, trees:0, sea:-20, mountain:12 }, ice: { landHue:.55, sat:.15, snow:5, trees:.02 },
  lava: { landHue:.02, sat:.25, waterHue:.04, skyHue:.01, haze:.8, trees:0, snow:80 },
  verdant: { trees:1, treeSize:1.6, haze:.45 },
  ocean: { sea:18, trees:.25, haze:.6, waterHue:.57 },
  desert: { landHue:.08, sat:.78, sea:-20, trees:0, rocks:.85, snow:0 },
  crystal: { landHue:.56, sat:.32, sea:-20, snow:1, trees:0, rocks:.9 },
};
export const planetParams = (type: string, seed: number): PlanetParams => ({ ...BASE, ...TYPES[type], seed, type });

const hash = (x: number, y: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise = (x: number, y: number) => {
  const X = Math.floor(x), Y = Math.floor(y), f = (t: number) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), L = THREE.MathUtils.lerp;
  return L(L(hash(X, Y), hash(X + 1, Y), u), L(hash(X, Y + 1), hash(X + 1, Y + 1), u), v) * 2 - 1;
};
const fbm = (x: number, y: number, gain: number, oct = 6) => { let s = 0, a = .5; for (let i = 0; i < oct; i++) { s += a * noise(x, y); x *= 2.07; y *= 2.07; a *= gain; } return s; };
const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(h, s, l, THREE.SRGBColorSpace);

function detailTexture(repeat: number) {
  const n = 256, d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const v = 215 + fbm((i % n) / 8, Math.floor(i / n) / 8, .65, 4) * 60;
    d.set([v, v, v, 255], i * 4);
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export class SurfaceExplorer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, .2, 3000);
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private amb = new THREE.HemisphereLight(0xffffff, 0x333333, 1);
  private disc: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private sky: THREE.Color;
  private water?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private time: number; private vy = 0; private yaw = 0; private pitch = 0;
  private flying = false; private flightKeyWasDown = false;
  private pos = new THREE.Vector3();
  private textures: THREE.Texture[] = [];

  constructor(private p: PlanetParams, sunColor: THREE.Color, sunSize = 1) {
    this.sky = hsl(p.skyHue, .5, .65); this.time = p.day * .12;
    this.scene.background = this.sky.clone();
    this.scene.fog = new THREE.FogExp2(this.sky, .0012 + p.haze * .006);

    const geo = new THREE.PlaneGeometry(800, 800, 280, 280); geo.rotateX(-Math.PI / 2);
    const a = geo.attributes.position;
    for (let i = 0; i < a.count; i++) a.setY(i, this.height(a.getX(i), a.getZ(i)));
    geo.computeVertexNormals();
    const colors: number[] = [], n = geo.attributes.normal;
    for (let i = 0; i < a.count; i++) {
      const h = a.getY(i), flat = n.getY(i);
      const c = h < p.sea + 1.5 ? hsl(.11, .4, .5) : h > p.snow ? hsl(.58, .15, .88)
        : flat < .75 ? hsl(p.landHue, p.sat * .2, .28) : hsl(p.landHue + noise(a.getX(i) * .03, a.getZ(i) * .03) * .04, p.sat * .65, .27 + h * .002);
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const tex = detailTexture(90); this.textures.push(tex);
    const land = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, bumpMap: tex, bumpScale: 2, roughness: .95 }));
    land.receiveShadow = true; this.scene.add(land);

    if (p.sea > -19) {
      const bump = detailTexture(120); this.textures.push(bump);
      this.water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: hsl(p.waterHue, .75, .28), roughness: .12, metalness: .4, bumpMap: bump, bumpScale: 3, transparent: true, opacity: .85 }));
      this.water.rotation.x = -Math.PI / 2; this.water.position.y = p.sea; this.scene.add(this.water);
    }

    let k = 0; const rnd = () => hash(p.seed, ++k);
    const dummy = new THREE.Object3D();
    const scatter = (g: THREE.BufferGeometry, color: THREE.Color, spots: number[][], lift: number, squash = 1) => {
      const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }), spots.length);
      spots.forEach(([x, y, z, s], i) => {
        dummy.position.set(x, y + lift * s, z); dummy.scale.set(s, s * squash, s); dummy.rotation.set(0, x, 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
      });
      m.castShadow = m.receiveShadow = true; this.scene.add(m);
    };
    const place = (count: number, size: () => number, plants: boolean) => {
      const out: number[][] = [];
      for (let i = 0; i < count * 3 && out.length < count; i++) {
        const x = (rnd() - .5) * 700, z = (rnd() - .5) * 700, y = this.height(x, z);
        if (!plants || (y > p.sea + 1.5 && y < p.snow)) out.push([x, y, z, size()]);
      }
      return out;
    };
    const trees = place(Math.floor(p.trees * 1600), () => (.6 + rnd()) * p.treeSize, true);
    scatter(new THREE.CylinderGeometry(.2, .35, 3, 6), hsl(.07, .4, .2), trees, 1.4);
    scatter(new THREE.IcosahedronGeometry(1.8, 1), hsl(p.treeHue, .55, .25), trees, 4, 1.3);
    scatter(new THREE.IcosahedronGeometry(1, 1), hsl(p.landHue, p.sat * .2, .33), place(Math.floor(p.rocks * 900), () => .2 + rnd() ** 4 * 5, false), 0, .6);
    if (['azure', 'terra', 'verdant', 'ocean'].includes(p.type)) this.addCity(rnd);

    this.sun.color.copy(sunColor).lerp(new THREE.Color(1, 1, 1), .65);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, far: 700 });
    this.amb.color.copy(this.sky); this.amb.groundColor.copy(hsl(p.landHue, .3, .25));
    this.disc = new THREE.Mesh(new THREE.SphereGeometry(20 * sunSize, 32, 16), new THREE.MeshBasicMaterial({ color: sunColor.clone().multiplyScalar(3), fog: false }));
    this.scene.add(this.sun, this.sun.target, this.amb, this.disc);

    let x = 0, z = 0;
    for (let i = 0; i < 300 && this.height(x, z) < p.sea + 3; i++) { x = (rnd() - .5) * 500; z = (rnd() - .5) * 500; }
    this.pos.set(x, this.height(x, z) + 1.7, z);
  }

  private height(x: number, z: number) {
    const s = this.p.seed, ridge = 1 - Math.abs(fbm(x * .004, z * .004 + s, .5));
    return fbm(x * .006 + s, z * .006, this.p.rough) * this.p.mountain * .8 + ridge ** 6 * this.p.mountain * .6 + fbm(x * .08, z * .08, .5, 3) * 2 - this.p.mountain * .2;
  }

  private addCity(rnd: () => number) {
    const count = this.p.type === 'terra' ? 120 : 260;
    const buildings: Array<{ x: number; z: number; width: number; depth: number; height: number; floors: number; color: THREE.Color }> = [];
    for (let tries = 0; tries < count * 12 && buildings.length < count; tries++) {
      const gx = Math.floor(rnd() * 35) - 17, gz = Math.floor(rnd() * 35) - 17;
      if (Math.abs(gx) % 5 === 0 || Math.abs(gz) % 5 === 0) continue;
      const x = gx * 18 + (rnd() - .5) * 7, z = gz * 18 + (rnd() - .5) * 7;
      if (this.height(x, z) < this.p.sea + 2) continue;
      const floors = 2 + Math.floor(rnd() * (this.p.type === 'terra' ? 5 : 12));
      buildings.push({
        x, z, floors, width: 5 + rnd() * 6, depth: 5 + rnd() * 6,
        height: floors * (2.5 + rnd() * .35),
        color: hsl(.07 + rnd() * .08, .08 + rnd() * .13, .32 + rnd() * .2),
      });
    }

    const mass = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: .88, flatShading: true }),
      buildings.length
    );
    const windows: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    buildings.forEach((b, i) => {
      const ground = this.height(b.x, b.z);
      dummy.position.set(b.x, ground + b.height / 2, b.z);
      dummy.scale.set(b.width, b.height, b.depth);
      dummy.updateMatrix();
      mass.setMatrixAt(i, dummy.matrix);
      mass.setColorAt(i, b.color);

      const rows = Math.max(2, Math.floor(b.floors / 2));
      const columns = Math.max(1, Math.floor(b.width / 3));
      for (let row = 0; row < rows; row++) {
        const y = ground + (row + .5) * b.height / rows;
        for (let col = 0; col < columns; col++) {
          const x = b.x + (col - (columns - 1) / 2) * b.width / columns;
          for (const side of [-1, 1]) {
            dummy.position.set(x, y, b.z + side * (b.depth / 2 + .06));
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1.05, 1.15, .12);
            dummy.updateMatrix();
            windows.push(dummy.matrix.clone());
          }
        }
        for (const side of [-1, 1]) {
          dummy.position.set(b.x + side * (b.width / 2 + .06), y, b.z);
          dummy.rotation.set(0, Math.PI / 2, 0);
          dummy.scale.set(1.05, 1.15, .12);
          dummy.updateMatrix();
          windows.push(dummy.matrix.clone());
        }
      }
    });
    mass.instanceMatrix.needsUpdate = true;
    if (mass.instanceColor) mass.instanceColor.needsUpdate = true;
    mass.castShadow = mass.receiveShadow = true;
    this.scene.add(mass);

    if (windows.length) {
      const glazing = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0x7dbbd1, emissive: 0x102c38, roughness: .32, metalness: .2 }),
        windows.length
      );
      windows.forEach((matrix, i) => glazing.setMatrixAt(i, matrix));
      glazing.instanceMatrix.needsUpdate = true;
      this.scene.add(glazing);
    }
  }

  update(dt: number, keys: Record<string, boolean>, aspect: number) {
    const p = this.p, P = this.pos;
    this.time += dt;
    const flightKey = Boolean(keys.f);
    if (flightKey && !this.flightKeyWasDown) { this.flying = !this.flying; this.vy = 0; }
    this.flightKeyWasDown = flightKey;
    this.yaw += ((keys.arrowleft ? 1 : 0) - (keys.arrowright ? 1 : 0)) * 1.8 * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + ((keys.arrowup ? 1 : 0) - (keys.arrowdown ? 1 : 0)) * 1.4 * dt, -1.4, 1.4);
    const f = (keys.w ? 1 : 0) - (keys.s ? 1 : 0);
    const r = (keys.d ? 1 : 0) - (keys.a ? 1 : 0);
    const step = p.speed * (this.flying ? 3 : 1) * (keys.shift ? 2 : 1) * dt;
    const forwardX = -Math.sin(this.yaw) * Math.cos(this.pitch);
    const forwardY = Math.sin(this.pitch);
    const forwardZ = -Math.cos(this.yaw) * Math.cos(this.pitch);
    P.x = THREE.MathUtils.clamp(P.x + (this.flying ? forwardX * f : -Math.sin(this.yaw) * f) * step + Math.cos(this.yaw) * r * step, -380, 380);
    P.z = THREE.MathUtils.clamp(P.z + (this.flying ? forwardZ * f : -Math.cos(this.yaw) * f) * step - Math.sin(this.yaw) * r * step, -380, 380);
    const floor = Math.max(this.height(P.x, P.z), this.water ? p.sea : -999) + 1.7;
    if (this.flying) {
      P.y = THREE.MathUtils.clamp(P.y + ((keys[' '] ? 1 : 0) - (keys.control ? 1 : 0)) * step, floor + 1, 260);
    } else {
      if (keys[' '] && P.y <= floor + .05) this.vy = 7;
      this.vy -= p.gravity * dt; P.y += this.vy * dt;
      if (P.y < floor) { P.y = floor; this.vy = 0; }
    }

    const ang = (this.time / p.day) * Math.PI * 2, dir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), .35).normalize();
    const day = THREE.MathUtils.clamp(dir.y * 2 + .3, .04, 1);
    (this.scene.background as THREE.Color).copy(this.sky).multiplyScalar(day);
    this.scene.fog!.color.copy(this.scene.background as THREE.Color);
    this.sun.intensity = 3 * Math.max(0, day - .04); this.amb.intensity = .15 + day;
    this.sun.position.copy(P).addScaledVector(dir, 300); this.sun.target.position.copy(P);
    this.disc.position.copy(P).addScaledVector(dir, 1200);
    if (this.water) this.water.material.bumpMap!.offset.set(this.time * .004, this.time * .002);

    this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
    this.camera.position.copy(P); this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    });
    this.textures.forEach((t) => t.dispose());
    this.sun.shadow.dispose();
  }
}
