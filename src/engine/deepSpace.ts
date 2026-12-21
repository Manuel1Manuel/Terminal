import * as THREE from 'three';
import { STAR_RADIUS_SCALE, UNIVERSE_DISTANCE_SCALE } from './types';

const NOISE = `
vec4 perm(vec4 x){return mod((x*34.+1.)*x,289.);}
float noise(vec3 v){
 const vec2 C=vec2(1./6.,1./3.);
 vec3 i=floor(v+dot(v,C.yyy)),x0=v-i+dot(i,C.xxx);
 vec3 g=step(x0.yzx,x0.xyz),l=1.-g,i1=min(g,l.zxy),i2=max(g,l.zxy);
 vec3 x1=x0-i1+C.x,x2=x0-i2+C.y,x3=x0-.5;
 i=mod(i,289.);
 vec4 p=perm(perm(perm(i.z+vec4(0,i1.z,i2.z,1))+i.y+vec4(0,i1.y,i2.y,1))+i.x+vec4(0,i1.x,i2.x,1));
 vec4 j=p-49.*floor(p/49.),x_=floor(j/7.),y_=floor(j-7.*x_);
 vec4 x=x_*(2./7.)-13./14.,y=y_*(2./7.)-13./14.,h=1.-abs(x)-abs(y);
 vec4 b0=vec4(x.xy,y.xy),b1=vec4(x.zw,y.zw);
 vec4 s0=floor(b0)*2.+1.,s1=floor(b1)*2.+1.,sh=-step(h,vec4(0));
 vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy,a1=b1.xzyw+s1.xzyw*sh.zzww;
 vec3 p0=vec3(a0.xy,h.x),p1=vec3(a0.zw,h.y),p2=vec3(a1.xy,h.z),p3=vec3(a1.zw,h.w);
 vec4 n=1.79284291-.85373472*vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3));
 p0*=n.x;p1*=n.y;p2*=n.z;p3*=n.w;
 vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m*=m;
 return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<OCTAVES;i++){s+=a*noise(p);p*=2.03;a*=.52;}return s;}
vec3 hash3(vec3 c){return fract(sin(vec3(dot(c,vec3(127.1,311.7,74.7)),dot(c,vec3(269.5,183.3,246.1)),dot(c,vec3(113.5,271.9,124.6))))*43758.5453);}
`;

const HEAD = 'uniform float time;uniform vec3 color;\n#include <common>\n#include <logdepthbuf_pars_fragment>\n' + NOISE;
const vert = (body: string) => `varying vec3 p,n,v;varying vec2 q;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){p=position;q=uv;n=normalize(normalMatrix*normal);vec4 m=modelViewMatrix*vec4(position,1.);v=-m.xyz;gl_Position=projectionMatrix*m;
#include <logdepthbuf_vertex>
}`;
const RAMP = `varying vec3 p,n,v;varying vec2 q;
vec3 ramp(float t){vec3 k=mix(color*color*.15,color,smoothstep(.15,.65,t));k=mix(k,mix(color,vec3(1.,.97,.85),.7),smoothstep(.65,1.,t));return mix(k,vec3(1.6),smoothstep(1.,1.35,t));}`;

const SURFACE = `void main(){
 float t=time*.06;
 vec3 w=vec3(fbm(p*2.+t),fbm(p*2.+5.2-t),fbm(p*2.+9.1+t));
 float flow=fbm(p*4.+w*1.6);
 vec3 x=p*22.+w*2.,b=floor(x-.5);float d=9.;
 for(int i=0;i<2;i++)for(int j=0;j<2;j++)for(int k=0;k<2;k++){vec3 c=b+vec3(i,j,k),h=hash3(c);vec3 o=c+.5+.3*sin(time*.6+6.283*h)-x;d=min(d,dot(o,o));}
 float grain=1.-sqrt(d);
 float spot=smoothstep(.2,.4,fbm(p*1.7+w*.4+17.));
 float heat=mix(.6+flow*.45+(grain-.4)*.35,.08+grain*.12,spot);
 float mu=max(dot(normalize(n),normalize(v)),0.);
 gl_FragColor=vec4(ramp(heat*(.62+.38*pow(mu,.45)))*1.35+color*pow(1.-mu,3.),1.);
 #include <logdepthbuf_fragment>
}`;
const CORONA = `void main(){
 vec2 c=p.xy;float r=length(c),h=max(r-1.,0.);vec3 d=vec3(c/max(r,.001),0.);
 float rays=fbm(d*7.+fbm(d*2.+(r-time*.12)*.6));
 float flame=fbm(vec3(c*4.-d.xy*time*.5,time*.1));
 float a=(exp(-h*14.)*(1.+flame*1.2)+exp(-h*2.4)*max(0.,.35+rays*1.3)*.55+.06/(1.+h*h*3.))*smoothstep(3.5,2.,r);
 gl_FragColor=vec4(ramp(.45+a*.45)*a,1.);
 #include <logdepthbuf_fragment>
}`;
const PROMINENCE = `void main(){
 float k=fbm(p*9.+vec3(0,0,time*.5))+.5*noise(vec3(q.x*14.-time*1.5,q.y*3.,p.x*4.));
 float a=smoothstep(-.1,.7,k)*pow(max(sin(q.x*PI),0.),.5);
 gl_FragColor=vec4(ramp(.55+k*.4)*a*1.3,1.);
 #include <logdepthbuf_fragment>
}`;

// [Position, Radius, Farbe] – hier weitere Sonnen ergänzen
const SUNS: Array<[[number, number, number], number, number]> = [
  [[-7600, 1500, -10500], 420, 0x4f8dff],
  [[9800, -700, -9200], 560, 0xff3a1c],
  [[5200, 2600, -15500], 330, 0xffe27a],
  [[-10500, -1600, 3500], 380, 0xb46bff],
  [[6500, 900, 7800], 250, 0x5fffd0],
];

// Echte Galaxien: [Mitte, Radius, Außenfarbe, Neigung, Form]
type Shape = 'spiral' | 'vierarm' | 'balken' | 'elliptisch' | 'ring' | 'irregulaer';
const GALAXIES: Array<[[number, number, number], number, number, number, Shape]> = [
  [[-150000, 90000, -320000], 70000, 0x6f9bff, 0.9, 'spiral'],
  [[260000, 120000, -180000], 45000, 0xff8fc0, -0.6, 'balken'],
  [[60000, 70000, 380000], 90000, 0x9fc4ff, 1.3, 'vierarm'],
  [[-300000, -140000, 120000], 40000, 0xffc87a, 0.4, 'elliptisch'],
  [[170000, 150000, -340000], 35000, 0x7fffd4, 1.1, 'ring'],
  [[-90000, -170000, -260000], 30000, 0xc79bff, 0.2, 'irregulaer'],
  [[-760000, 340000, -620000], 108000, 0x5c94ff, 0.75, 'spiral'],
  [[820000, -290000, 570000], 94000, 0xff8a66, -0.9, 'vierarm'],
  [[-560000, -420000, -940000], 78000, 0x69d8ff, 1.05, 'balken'],
  [[490000, 640000, -1010000], 116000, 0xd79cff, 0.5, 'spiral'],
  [[1280000, 260000, 220000], 88000, 0xffc875, -0.35, 'elliptisch'],
  [[-1310000, 300000, 460000], 102000, 0x7bffe1, 0.85, 'ring'],
  [[310000, -840000, 1190000], 122000, 0x7198ff, -1.15, 'spiral'],
  [[-960000, 760000, 930000], 85000, 0xff9ec4, 0.25, 'irregulaer'],
  [[1080000, -680000, -850000], 73000, 0x9edfff, 0.65, 'vierarm'],
  [[-240000, 1010000, -1420000], 112000, 0xffbd76, -0.5, 'balken'],
];
// Sternklassen: [Farbe, kleinster Radius, größter Radius]
const CLASSES: Array<[number, number, number]> = [
  [0x4f8dff, 150, 260], [0xdde8ff, 30, 60], [0xffe27a, 80, 130], [0xff9a3c, 70, 110], [0xff3a1c, 200, 320], [0xd94a2a, 35, 60],
];
const PLANET_TYPES = ['azure', 'terra', 'gas', 'ice', 'verdant', 'lava'];
const PLANET_COLORS: Record<string, [number, number]> = {
  azure: [0x0b3d91, 0x3f8f4a], terra: [0x8a3b1c, 0xe0a860], gas: [0xa8743f, 0xf0dcc0],
  ice: [0x7fa8c8, 0xf4faff], verdant: [0x0e4a22, 0x8fd060], lava: [0x140605, 0xff5a10],
};
const seeded = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
interface Planet {
  mesh: THREE.Mesh;
  type: string;
  seed: number;
  name: string;
  orbit: number;
  speed: number;
  phase: number;
  eccentricity: number;
  inclination: number;
  rotationSpeed: number;
  size: number;
}
interface Cluster { points: THREE.Points; pos: Float32Array; spin: number; axis: THREE.Vector3; center: THREE.Vector3 }
interface BlackHoleRig {
  group: THREE.Group;
  disk: THREE.Mesh;
  diskMaterial: THREE.ShaderMaterial;
  lensRing: THREE.Mesh;
  rotationSpeed: number;
  horizonRadius: number;
  mass: number;
}

const ACCRETION_DISK_VERTEX = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vDiskPos;
  void main() {
    vDiskPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const ACCRETION_DISK_FRAGMENT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uInner;
  uniform float uOuter;
  uniform vec3 uColor;
  varying vec2 vDiskPos;
  void main() {
    float radius = length(vDiskPos);
    float radial = clamp((radius - uInner) / max(uOuter - uInner, 0.001), 0.0, 1.0);
    float edge = smoothstep(0.0, 0.08, radial) * (1.0 - smoothstep(0.88, 1.0, radial));
    float angle = atan(vDiskPos.y, vDiskPos.x);
    float bands = 0.74 + 0.16 * sin(radius * 0.0018 - uTime * 2.2 + sin(angle * 5.0 + uTime) * 0.7)
      + 0.10 * sin(radius * 0.006 + angle * 3.0 - uTime * 1.4);
    float beaming = 0.58 + 0.42 * max(cos(angle - 0.55), 0.0);
    float innerHeat = 1.0 - smoothstep(0.12, 0.82, radial);
    vec3 hot = mix(uColor, vec3(1.0, 0.88, 0.66), innerHeat * 0.72);
    float alpha = edge * bands * beaming * 0.88;
    gl_FragColor = vec4(hot * (0.65 + innerHeat * 1.1), alpha);
    #include <logdepthbuf_fragment>
  }
`;

// Echte Nebel: [Mitte, Ausdehnung, Farbe 1, Farbe 2]
const NEBULAE: Array<[[number, number, number], [number, number, number], number, number]> = [
  [[42000, 6000, -12000], [14000, 9000, 14000], 0x7a1060, 0xff4f9a],
  [[-45000, 3000, 14000], [15000, 10000, 15000], 0x064a66, 0x2fe0c0],
  [[9000, 38000, 20000], [18000, 8000, 14000], 0x2a1470, 0x9060ff],
  [[14000, -9000, 48000], [16000, 9000, 12000], 0x6a1606, 0xff8a30],
  [[-18000, 8000, -28000], [18000, 11000, 15000], 0x14356e, 0x50c9ff],
  [[26000, -10000, -52000], [22000, 13000, 18000], 0x53184f, 0xf06eb5],
  [[-32000, -12000, -76000], [19000, 13000, 20000], 0x143b54, 0x68e4d7],
  [[18000, 23000, -93000], [18000, 14000, 20000], 0x432060, 0xb28bff],
  [[52000, -14000, 22000], [22000, 16000, 22000], 0x594019, 0xffc86b],
  [[-210000, 120000, -380000], [72000, 40000, 85000], 0x173f92, 0x58aaff],
  [[340000, -160000, 270000], [86000, 52000, 68000], 0x64285a, 0xff82bf],
  [[-680000, 260000, 740000], [105000, 65000, 92000], 0x4e2c72, 0xc39aff],
  [[760000, 380000, -520000], [92000, 57000, 78000], 0x14546a, 0x56e5d0],
  [[-1180000, -430000, 290000], [112000, 70000, 104000], 0x79320e, 0xffbd62],
  [[920000, -760000, 980000], [98000, 62000, 90000], 0x1d3e75, 0x72a8ff],
  [[-420000, 980000, -1260000], [108000, 68000, 93000], 0x76234d, 0xff76a8],
  [[1360000, 520000, 1120000], [118000, 74000, 96000], 0x174c48, 0x6bf0c0],
  [[-1540000, -820000, -760000], [102000, 65000, 88000], 0x592f80, 0xba89ff],
  [[540000, 1180000, 1480000], [110000, 72000, 100000], 0x63421a, 0xffd079],
];

const POINT_VERT = `attribute float size;attribute vec3 tint;varying vec3 c;varying float fade;uniform float scale,minPx,maxPx;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){c=tint;vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;
gl_PointSize=clamp(size*scale/-m.z,minPx,maxPx);fade=smoothstep(size*.15,size*1.2,-m.z);
#include <logdepthbuf_vertex>
}`;
const POINT_FRAG = `uniform float alpha;varying vec3 c;varying float fade;
#include <logdepthbuf_pars_fragment>
void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;gl_FragColor=vec4(c,pow(1.-r,1.6)*alpha*fade);
#include <logdepthbuf_fragment>
}`;

export class DeepSpace {
  private clusters: Cluster[] = [];
  private galaxyClusters: Cluster[] = [];
  private slotStar: Array<{ g: number; i: number } | null> = [null, null, null, null];
  private systems: Planet[][] = [];
  private sphere = new THREE.SphereGeometry(1, 48, 32);
  private time = 0;
  private pool: number[] = [];
  private keysOfPool: string[] = ['', '', '', ''];
  private scan = 0;
  private nearest = 1e9;
  private suns: Array<{ group: THREE.Group; corona: THREE.Mesh; surface: THREE.Mesh; radius: number; time: { value: number }; color: THREE.Color; detailLod: boolean }> = [];
  private blackHoles: BlackHoleRig[] = [];
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(private scene: THREE.Scene, lowEnd: boolean) {
    for (const [pos, radius, color] of SUNS) {
      this.addSun(new THREE.Vector3(...pos).multiplyScalar(UNIVERSE_DISTANCE_SCALE * 10), radius * STAR_RADIUS_SCALE, color, lowEnd);
    }
    // Vier echte Sonnen, die sich auf die nächsten Galaxiensterne setzen
    for (let i = 0; i < 4; i++) {
      this.addSun(new THREE.Vector3(), 100 * STAR_RADIUS_SCALE, 0xffffff, lowEnd);
      this.pool.push(this.suns.length - 1);
      this.suns[this.suns.length - 1].group.visible = false;
    }
    this.suns.slice(0, SUNS.length).forEach((_, i) => this.buildPlanets(i, 1000 + i * 97));
    this.disposables.push(this.sphere);
    this.buildField(lowEnd);
    this.buildGalaxies(lowEnd);
    this.buildNebulae(lowEnd);
  }

  private addSun(position: THREE.Vector3, radius: number, color: number, lowEnd: boolean) {
    const seed = Math.floor(Math.abs(position.x + position.y * 3 + position.z * 7 + radius * 11 + color)) || 1;
    const random = seeded(seed);
    const uniforms = { time: { value: 0 }, color: { value: new THREE.Color(color) } };
    const mat = (frag: string, glow: boolean) => {
      const m = new THREE.ShaderMaterial({
        uniforms, defines: { OCTAVES: lowEnd ? 3 : 4 }, vertexShader: vert(''), fragmentShader: HEAD + RAMP + frag,
        transparent: glow, depthWrite: !glow, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      this.disposables.push(m); return m;
    };
    const group = new THREE.Group(); group.position.copy(position); group.scale.setScalar(radius);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      this.disposables.push(g); const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; parent.add(mesh); return mesh;
    };
    const surface = add(new THREE.SphereGeometry(1, 96, 96), mat(SURFACE, false), group);
    const corona = add(new THREE.PlaneGeometry(7, 7), mat(CORONA, true), group);
    const prom = mat(PROMINENCE, true);
    for (let i = 0; i < 6; i++) {
      const direction = () => {
        const y = random() * 2 - 1, angle = random() * Math.PI * 2, ring = Math.sqrt(1 - y * y);
        return new THREE.Vector3(ring * Math.cos(angle), y, ring * Math.sin(angle));
      };
      const dir = direction();
      const side = direction().cross(dir).normalize();
      const span = 0.15 + random() * 0.25, high = 1.2 + random() * 0.35;
      for (let s = 0; s < 4; s++) {
        const j = () => (random() - 0.5) * 0.06;
        const at = (k: number, r: number) => dir.clone().addScaledVector(side, k * span + j()).normalize().multiplyScalar(r);
        add(new THREE.TubeGeometry(new THREE.CubicBezierCurve3(at(-1, 0.99), at(-1.1, high + j()), at(1.1, high + j()), at(1, 0.99)), 40, 0.004 + random() * 0.012, 5), prom, surface);
      }
    }
    this.scene.add(group);
    this.suns.push({ group, corona, surface, radius, time: uniforms.time, color: uniforms.color.value, detailLod: false });
  }

  private cloud(pos: Float32Array, tint: Float32Array, size: Float32Array, minPx: number, maxPx: number, alpha: number, center = new THREE.Vector3()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 700 }, minPx: { value: minPx }, maxPx: { value: maxPx }, alpha: { value: alpha } },
      vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.position.copy(center);
    this.scene.add(points);
    this.disposables.push(g, m, { dispose: () => this.scene.remove(points) });
    return points;
  }

  private addCluster(
    pos: Float32Array,
    tint: Float32Array,
    size: Float32Array,
    center: THREE.Vector3,
    spin: number,
    axis: THREE.Vector3,
    minPx: number,
    navigable = true
  ) {
    const points = this.cloud(pos, tint, size, minPx, 9, 0.9, center);
    const cluster = { points, pos, spin, axis, center };
    if (navigable) this.clusters.push(cluster);
    else this.galaxyClusters.push(cluster);
  }

  /** Hintergrundsterne: echte Positionen im Raum, alle anfliegbar. */
  private buildField(lowEnd: boolean) {
    const n = lowEnd ? 20000 : 60000;
    const pos = new Float32Array(n * 3), tint = new Float32Array(n * 3), size = new Float32Array(n);
    const v = new THREE.Vector3(), c = new THREE.Color();
    const random = seeded(0x51a7f13);
    for (let i = 0; i < n; i++) {
      const y = random() * 2 - 1, angle = random() * Math.PI * 2, ring = Math.sqrt(1 - y * y);
      v.set(ring * Math.cos(angle), y, ring * Math.sin(angle))
        .multiplyScalar((200000 + random() ** 0.7 * 600000) * UNIVERSE_DISTANCE_SCALE).toArray(pos, i * 3);
      c.set(CLASSES[i % 6][0]).lerp(new THREE.Color(0xffffff), 0.5).multiplyScalar(0.4 + random() * 0.8);
      tint.set([c.r, c.g, c.b], i * 3);
      size[i] = (100 + random() ** 6 * 1500) * UNIVERSE_DISTANCE_SCALE;
    }
    this.addCluster(pos, tint, size, new THREE.Vector3(), 0.00008, new THREE.Vector3(0, 1, 0), 1.2);
  }

  private buildPlanets(sunIndex: number, seed: number) {
    this.clearPlanets(sunIndex);
    const r = seeded(seed * 7 + 13), sun = this.suns[sunIndex];
    r(); r();
    const list: Planet[] = [];
    const count = Math.floor(r() * 7);
    for (let k = 0; k < count; k++) {
      const type = PLANET_TYPES[Math.floor(r() * PLANET_TYPES.length)];
      const [a, b] = PLANET_COLORS[type].map((h) => new THREE.Color(h).offsetHSL((r() - 0.5) * 0.12, 0, 0));
      const mat = new THREE.ShaderMaterial({
        uniforms: { a: { value: a }, b: { value: b }, seed: { value: r() * 50 }, gas: { value: type === 'gas' ? 1 : 0 }, glow: { value: type === 'lava' ? 1 : 0 }, sunPos: { value: sun.group.position } },
        defines: { OCTAVES: 5 },
        vertexShader: `varying vec3 p,wn,w;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){p=position;wn=normalize(mat3(modelMatrix)*normal);vec4 wp=modelMatrix*vec4(position,1.);w=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;
#include <logdepthbuf_vertex>
}`,
        fragmentShader: `uniform vec3 a,b,sunPos;uniform float seed,gas,glow;varying vec3 p,wn,w;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){float f=fbm(p*2.5+seed);float band=sin(p.y*14.+fbm(p*3.+seed)*4.);
float m=mix(smoothstep(-.05,.12,f),band*.5+.5,gas);vec3 c=mix(a,b,m)*(.8+.4*fbm(p*9.+seed));
float day=max(dot(wn,normalize(sunPos-w)),0.);gl_FragColor=vec4(c*(.04+day*1.2)+b*m*glow*.8,1.);
#include <logdepthbuf_fragment>
}`,
      });
      const mesh = new THREE.Mesh(this.sphere, mat);
      mesh.frustumCulled = false;
      const size = (type === 'gas' ? 35 : 12) + r() * 22;
      mesh.scale.setScalar(size);
      if (r() < (type === 'gas' ? 0.7 : 0.1)) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.3, 64), new THREE.MeshBasicMaterial({ color: b, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = 1.3 + r() * 0.5;
        mesh.add(ring);
      }
      this.scene.add(mesh);
      const orbit = sun.radius * (20 + k * 18);
      list.push({
        mesh,
        type,
        size,
        seed: seed + k,
        name: `Stern ${seed}, Planet ${k + 1} (${type})`,
        orbit,
        speed: 0.042 / Math.pow(orbit / (sun.radius * 20), 1.5),
        phase: r() * Math.PI * 2,
        eccentricity: 0.015 + r() * 0.13,
        inclination: (r() - 0.5) * 0.22,
        rotationSpeed: type === 'gas' ? 0.12 + r() * 0.035 : 0.022 + r() * 0.055,
      });
    }
    this.systems[sunIndex] = list;
    this.movePlanets(sunIndex);
  }

  private movePlanets(sunIndex: number) {
    const c = this.suns[sunIndex].group.position;
    for (const p of this.systems[sunIndex] ?? []) {
      const meanAnomaly = p.phase + this.time * p.speed;
      let eccentricAnomaly = meanAnomaly;
      for (let i = 0; i < 4; i++) {
        eccentricAnomaly -=
          (eccentricAnomaly - p.eccentricity * Math.sin(eccentricAnomaly) - meanAnomaly) /
          (1 - p.eccentricity * Math.cos(eccentricAnomaly));
      }
      const x = p.orbit * (Math.cos(eccentricAnomaly) - p.eccentricity);
      const z = p.orbit * Math.sqrt(1 - p.eccentricity ** 2) * Math.sin(eccentricAnomaly);
      p.mesh.position.set(
        c.x + x,
        c.y + z * Math.sin(p.inclination),
        c.z + z * Math.cos(p.inclination)
      );
      p.mesh.rotation.y = this.time * p.rotationSpeed + p.phase;
    }
  }

  private clearPlanets(sunIndex: number) {
    for (const p of this.systems[sunIndex] ?? []) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
      p.mesh.children.forEach((o) => { const ring = o as THREE.Mesh; ring.geometry.dispose(); (ring.material as THREE.Material).dispose(); });
    }
    this.systems[sunIndex] = [];
  }

  /** Alle Planeten der Sterne in der Nähe, zum Landen. */
  landable() {
    return this.systems.flatMap((list, i) => (this.suns[i].group.visible ? list : []).map((p) => ({ name: p.name, type: p.type, seed: p.seed, position: () => p.mesh.position.clone() })));
  }

  private buildGalaxies(lowEnd: boolean) {
    const count = lowEnd ? 6500 : 18000;
    for (const [galaxyIndex, [center, radius, outer, tilt, shape]] of GALAXIES.entries()) {
      const random = seeded((Math.floor(Math.abs(center[0] * 3 + center[1] * 5 + center[2] * 7 + radius)) + galaxyIndex * 7919) || 1);
      const pos = new Float32Array(count * 3), tint = new Float32Array(count * 3), size = new Float32Array(count);
      const v = new THREE.Vector3(), c = new THREE.Color(), core = new THREE.Color(0xffdca8), rim = new THREE.Color(outer);
      const rot = new THREE.Euler(tilt, tilt * 0.5, tilt * 0.3);
      const arms = shape === 'vierarm' ? 4 : 2;
      const gauss = () => (random() + random() + random() - 1.5) / 1.5;
      for (let i = 0; i < count; i++) {
        let t = random() ** 1.55;
        const a = ((i % arms) / arms) * Math.PI * 2 + t * 8.6 + gauss() * (i % 4 === 0 ? 2.4 : 0.24);
        const armWidth = 0.012 + t * 0.055;
        v.set(
          Math.cos(a) * t + gauss() * armWidth,
          gauss() * 0.045 * (1 - t * 0.7),
          Math.sin(a) * t + gauss() * armWidth
        );
        if (shape === 'balken' && i % 3 === 0) v.set(gauss() * 0.6, gauss() * 0.06, gauss() * 0.1);
        if (shape === 'elliptisch') { v.set(gauss(), gauss() * 0.6, gauss() * 0.8); t = v.length(); }
        if (shape === 'ring' && i % 5) { t = 0.8 + gauss() * 0.15; const b = random() * 6.283; v.set(Math.cos(b) * t, gauss() * 0.05, Math.sin(b) * t); }
        if (shape === 'irregulaer') { const k = i % 7; v.set(Math.sin(k * 2.4) * 0.6 + gauss() * 0.4, Math.sin(k * 5.1) * 0.2 + gauss() * 0.2, Math.cos(k * 3.7) * 0.6 + gauss() * 0.4); t = random(); }
        v.multiplyScalar(radius * UNIVERSE_DISTANCE_SCALE).applyEuler(rot).toArray(pos, i * 3);
        const bulge = Math.exp(-t * 8);
        c.copy(core).lerp(rim, Math.min(1, t * 1.45)).lerp(new THREE.Color(0xffffff), bulge * 0.28)
          .multiplyScalar(0.55 + random() * 0.8);
        tint.set([c.r, c.g, c.b], i * 3);
        size[i] = (90 + random() ** 5 * 720 + bulge * 170) * UNIVERSE_DISTANCE_SCALE;
      }
      const galaxyCenter = new THREE.Vector3(...center).multiplyScalar(UNIVERSE_DISTANCE_SCALE);
      const axis = new THREE.Vector3(0, 1, 0).applyEuler(rot);
      this.addCluster(pos, tint, size, galaxyCenter, 60 / radius, axis, 1.3);
      this.addBlackHole(galaxyCenter, radius * UNIVERSE_DISTANCE_SCALE, outer, rot, lowEnd);
    }
  }

  private addBlackHole(
    center: THREE.Vector3,
    galaxyRadius: number,
    color: number,
    orientation: THREE.Euler,
    lowEnd: boolean
  ) {
    const group = new THREE.Group();
    group.position.copy(center);
    group.rotation.copy(orientation);

    const horizonRadius = Math.max(90, galaxyRadius * 0.009);
    const blackSphere = new THREE.Mesh(
      new THREE.SphereGeometry(horizonRadius, lowEnd ? 24 : 40, lowEnd ? 16 : 28),
      new THREE.MeshBasicMaterial({ color: 0x010207 })
    );
    group.add(blackSphere);

    const outerRadius = galaxyRadius * 0.11;
    const innerRadius = horizonRadius * 1.32;
    const diskMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uInner: { value: innerRadius },
        uOuter: { value: outerRadius },
        uColor: { value: new THREE.Color(color) },
      },
      vertexShader: ACCRETION_DISK_VERTEX,
      fragmentShader: ACCRETION_DISK_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const disk = new THREE.Mesh(
      new THREE.RingGeometry(innerRadius, outerRadius, lowEnd ? 96 : 160, 1),
      diskMaterial
    );
    disk.rotation.x = Math.PI / 2;
    disk.renderOrder = 2;
    group.add(disk);

    const lensRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe7ca,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const lensRing = new THREE.Mesh(
      new THREE.TorusGeometry(horizonRadius * 1.11, horizonRadius * 0.035, 8, 64),
      lensRingMaterial
    );
    lensRing.rotation.x = Math.PI / 2;
    lensRing.renderOrder = 3;
    group.add(lensRing);
    this.scene.add(group);
    this.blackHoles.push({
      group,
      disk,
      diskMaterial,
      lensRing,
      rotationSpeed: 0.018 + (galaxyRadius % 13) * 0.0007,
      horizonRadius,
      mass: (3.6 / UNIVERSE_DISTANCE_SCALE) * horizonRadius ** 3,
    });
    this.disposables.push(
      blackSphere.geometry,
      blackSphere.material,
      disk.geometry,
      diskMaterial,
      lensRing.geometry,
      lensRingMaterial,
      { dispose: () => this.scene.remove(group) }
    );
  }

  private buildNebulae(lowEnd: boolean) {
    const count = lowEnd ? 1300 : 2800;
    const make = (at: (v: THREE.Vector3, c: THREE.Color) => number, n: number, alpha: number) => {
      const pos = new Float32Array(n * 3), tint = new Float32Array(n * 3), size = new Float32Array(n);
      const v = new THREE.Vector3(), c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        size[i] = at(v, c);
        v.toArray(pos, i * 3);
        tint.set([c.r, c.g, c.b], i * 3);
      }
      this.cloud(pos, tint, size, 0, 220, alpha);
    };
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    for (const [baseCenter, baseExt, a, b] of NEBULAE) {
      const center = baseCenter.map((n) => n * UNIVERSE_DISTANCE_SCALE) as [number, number, number];
      const ext = baseExt.map((n) => n * UNIVERSE_DISTANCE_SCALE) as [number, number, number];
      // Filamente aus zufälligen Klumpen
      const knots = Array.from({ length: 40 }, () => new THREE.Vector3(gauss() * ext[0], gauss() * ext[1], gauss() * ext[2]));
      make((v, c) => {
        v.copy(knots[Math.floor(Math.random() * knots.length)]).add(new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(ext[1] * 0.45))
          .add(new THREE.Vector3(...center));
        c.set(a).lerp(new THREE.Color(b), Math.random() ** 2);
        return (1100 + Math.random() * 3200) * UNIVERSE_DISTANCE_SCALE;
      }, count, 0.15);
    }
    // Carina-Klippen voraus
    const ridge = (x: number) => (Math.sin(x / UNIVERSE_DISTANCE_SCALE * 0.00019) * 3200 + Math.sin(x / UNIVERSE_DISTANCE_SCALE * 0.00057 + 2) * 1800 + Math.sin(x / UNIVERSE_DISTANCE_SCALE * 0.0017) * 700) * UNIVERSE_DISTANCE_SCALE;
    make((v, c) => {
      const x = gauss() * 58000 * UNIVERSE_DISTANCE_SCALE, depth = Math.random() ** 1.6, top = ridge(x) - 2500 * UNIVERSE_DISTANCE_SCALE;
      v.set(x, top - depth * 17000 * UNIVERSE_DISTANCE_SCALE + gauss() * 500 * UNIVERSE_DISTANCE_SCALE, (-55000 + gauss() * 7000) * UNIVERSE_DISTANCE_SCALE);
      c.set(0xffb36b).lerp(new THREE.Color(0x8a2f0c), Math.min(1, depth * 4)).lerp(new THREE.Color(0x200604), depth);
      return (700 + Math.random() * 2400) * UNIVERSE_DISTANCE_SCALE;
    }, count * 4, 0.2);
  }

  /** Taste J: Warpflug, bremst automatisch in Sternnähe. */
  warp(dt: number, ship: THREE.Object3D, on: boolean, approachDistance = Number.POSITIVE_INFINITY) {
    if (!on) return;
    const speed = THREE.MathUtils.clamp(Math.min(this.nearest, approachDistance) * 0.8, 120, 30000000);
    ship.position.addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(ship.quaternion), speed * dt);
  }

  private updateRealStars(from: THREE.Vector3) {
    const best: Array<{ d: number; g: number; i: number }> = [];
    let min = 1e18;
    const local = new THREE.Vector3();
    this.clusters.forEach((cl, g) => {
      cl.points.updateMatrixWorld();
      cl.points.worldToLocal(local.copy(from));
      const p = cl.pos;
      for (let i = 0; i < p.length; i += 3) {
        const d = (p[i] - local.x) ** 2 + (p[i + 1] - local.y) ** 2 + (p[i + 2] - local.z) ** 2;
        if (d < min) min = d;
        if (d > (22000 * UNIVERSE_DISTANCE_SCALE) ** 2 || (best.length === 4 && d >= best[3].d)) continue;
        best.push({ d, g, i });
        best.sort((a, b) => a.d - b.d);
        if (best.length > 4) best.pop();
      }
    });
    this.nearest = Math.sqrt(min);
    this.slotStar.forEach((star, slot) => {
      if (star && !best.some((b) => b.g === star.g && b.i === star.i)) {
        this.slotStar[slot] = null;
        this.suns[this.pool[slot]].group.visible = false;
        this.clearPlanets(this.pool[slot]);
      }
    });
    for (const b of best) {
      if (this.slotStar.some((s) => s && s.g === b.g && s.i === b.i)) continue;
      const slot = this.slotStar.indexOf(null);
      if (slot < 0) break;
      this.slotStar[slot] = b;
      const index = this.pool[slot], sun = this.suns[index], id = b.g * 100000 + b.i / 3 + 1;
      const [color, lo, hi] = CLASSES[(id * 31) % 6];
      sun.radius = (lo + ((id * 37) % (hi - lo))) * STAR_RADIUS_SCALE;
      sun.color.set(color);
      sun.detailLod = true;
      sun.group.visible = true;
      this.placeSun(slot);
      this.buildPlanets(index, id);
    }
  }

  private placeSun(slot: number) {
    const star = this.slotStar[slot];
    if (!star) return;
    const cl = this.clusters[star.g];
    cl.points.updateMatrixWorld();
    cl.points.localToWorld(this.suns[this.pool[slot]].group.position.fromArray(cl.pos, star.i));
  }

  update(dt: number, camera: THREE.Camera) {
    this.time += dt;
    for (const cl of this.clusters) cl.points.rotateOnAxis(cl.axis, cl.spin * dt);
    for (const cl of this.galaxyClusters) cl.points.rotateOnAxis(cl.axis, cl.spin * dt);
    for (const hole of this.blackHoles) {
      hole.disk.rotation.z += hole.rotationSpeed * dt;
      hole.diskMaterial.uniforms.uTime.value = this.time;
    }
    this.slotStar.forEach((_, slot) => this.placeSun(slot));
    this.suns.forEach((_, i) => this.movePlanets(i));
    this.scan -= dt;
    if (this.scan <= 0) { this.scan = 0.25; this.updateRealStars(camera.position); }
    this.suns.forEach((sun, i) => {
      for (const planet of this.systems[i] ?? []) {
        const distance = camera.position.distanceTo(planet.mesh.position);
        const lod = 1 - THREE.MathUtils.smoothstep(distance, 12000 * UNIVERSE_DISTANCE_SCALE, 30000 * UNIVERSE_DISTANCE_SCALE);
        planet.mesh.scale.setScalar(planet.size * Math.max(.001, lod));
      }
      if (sun.detailLod && sun.group.visible) {
        const distance = camera.position.distanceTo(sun.group.position);
        const lod = 1 - THREE.MathUtils.smoothstep(distance, 12000 * UNIVERSE_DISTANCE_SCALE, 22000 * UNIVERSE_DISTANCE_SCALE);
        sun.group.scale.setScalar(sun.radius * Math.max(.001, lod));
      }
      if (!sun.group.visible) return;
      sun.time.value += dt; sun.surface.rotation.y += dt * 0.03;
      sun.corona.quaternion.copy(camera.quaternion);
      const d = camera.position.distanceTo(sun.group.position) / sun.radius;
      sun.corona.scale.setScalar(d / Math.sqrt(Math.max(d * d - 1, 0.1)));
    });
  }

  /** Gravitation der neuen Sonnen; hält das Schiff außerhalb der Oberfläche. */
  applyGravity(pos: THREE.Vector3, velocity: THREE.Vector3, acc: THREE.Vector3) {
    const to = new THREE.Vector3();
    for (const s of this.suns) {
      if (!s.group.visible) continue;
      to.copy(s.group.position).sub(pos);
      const d = to.length();
      if (d > s.radius * 8 || d < 1) continue;
      for (const p of this.systems[this.suns.indexOf(s)] ?? []) {
        const off = pos.clone().sub(p.mesh.position), gap = p.size * 1.3 - off.length();
        if (gap > 0) pos.addScaledVector(off.normalize(), gap);
      }
      to.divideScalar(d);
      acc.addScaledVector(to, Math.min(380, ((4.2 / STAR_RADIUS_SCALE) * s.radius ** 3) / (d * d)));
      const min = s.radius * 1.25;
      if (d < min) {
        pos.addScaledVector(to, d - min);
        const inward = velocity.dot(to);
        if (inward > 0) velocity.addScaledVector(to, -inward);
      }
    }
    for (const hole of this.blackHoles) {
      to.copy(hole.group.position).sub(pos);
      const d = to.length();
      if (d > hole.horizonRadius * 40 || d < 1) continue;
      to.divideScalar(d);
      acc.addScaledVector(
        to,
        Math.min(1200, hole.mass / Math.max(d * d, hole.horizonRadius * hole.horizonRadius))
      );
      const horizon = hole.horizonRadius * 1.35;
      if (d < horizon) {
        pos.addScaledVector(to, d - horizon);
        const inward = velocity.dot(to);
        if (inward > 0) velocity.addScaledVector(to, -inward);
      }
    }
  }

  dispose() {
    this.suns.forEach((_, i) => this.clearPlanets(i));
    this.suns.forEach((s) => this.scene.remove(s.group));
    this.disposables.forEach((d) => d.dispose());
  }
}
