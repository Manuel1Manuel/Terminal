import * as THREE from 'three';

export interface RadarBlip {
  dx: number;
  dy: number;
  dz: number;
  dist: number;
  kind: 'star' | 'planet' | 'moon' | 'nebula';
  color: string;
}

export interface CockpitTelemetry {
  elapsed: number;
  speed: number;
  maxSpeed: number;
  forwardSpeed: number;
  driftSpeed: number;
  thrust01: number;
  isBoosting: boolean;
  isBraking: boolean;
  gravityPull: number;
  gravityGs: number;
  gravityDirLocalX: number;
  gravityDirLocalY: number;
  gravityDirLocalZ: number;
  progradeLocalX: number;
  progradeLocalY: number;
  progradeLocalZ: number;
  gLoad: number;
  pitchRad: number;
  rollRad: number;
  headingDeg: number;
  pitchInput: number;
  yawInput: number;
  rollInput: number;
  dominantType: 'STAR' | 'PLANET' | 'MOON' | 'NONE';
  dominantDist: number;
  dominantRadius: number;
  inNebula: number;
  blips: RadarBlip[];
  blipCount: number;
}

export interface CockpitRig {
  group: THREE.Group;
  update: (data: CockpitTelemetry, dt: number, forceRedraw?: boolean) => void;
  dispose: () => void;
}

function createBrushedMetalTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cc = colCanvas.getContext('2d')!;
  cc.fillStyle = '#1b222a';
  cc.fillRect(0, 0, size, size);

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = size;
  rghCanvas.height = size;
  const rc = rghCanvas.getContext('2d')!;
  rc.fillStyle = '#8e8e8e';
  rc.fillRect(0, 0, size, size);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 420; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 24 + rand() * 88;
    const v = 22 + Math.floor(rand() * 18);
    cc.fillStyle = `rgba(${v},${v + 4},${v + 10},0.32)`;
    cc.fillRect(x, y, len, 1);

    const rv = 110 + Math.floor(rand() * 68);
    rc.fillStyle = `rgba(${rv},${rv},${rv},0.28)`;
    rc.fillRect(x, y, len, 1);
  }

  const mk = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };

  return {
    map: mk(colCanvas, true),
    roughnessMap: mk(rghCanvas, false),
  };
}

export function buildCockpit(anisotropy: number): CockpitRig {
  const group = new THREE.Group();
  // Mounted at pilot eye reference inside player local frame (nose faces -Z)
  group.position.set(0, 0.56, -1.65);
  group.visible = false;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const metalMaps = createBrushedMetalTextures(anisotropy);
  trackTex(metalMaps.map);
  trackTex(metalMaps.roughnessMap);

  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x35404b,
      map: metalMaps.map,
      roughnessMap: metalMaps.roughnessMap,
      metalness: 0.85,
      roughness: 0.44,
      envMapIntensity: 1.15,
    })
  );

  const bezelAlloyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x262f3a,
      roughness: 0.36,
      metalness: 0.86,
      envMapIntensity: 1.1,
    })
  );

  // ── 1. CLEAN FULL-VIEW PANORAMIC CANOPY FRAME (no lower dashboard, no glare!) ──
  for (const s of [-1, 1]) {
    const pillarCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 1.02, -0.78, -0.76),
      new THREE.Vector3(s * 0.96, -0.10, -0.76),
      new THREE.Vector3(s * 0.86, 0.46, -0.60),
      new THREE.Vector3(s * 0.72, 0.72, -0.30),
    ]);
    const pillarGeo = trackGeo(new THREE.TubeGeometry(pillarCurve, 22, 0.02, 8, false));
    group.add(new THREE.Mesh(pillarGeo, titaniumMat));

    for (const t of [0.30, 0.72]) {
      const pt = pillarCurve.getPoint(t);
      const collarGeo = trackGeo(new THREE.SphereGeometry(0.025, 8, 6));
      collarGeo.scale(1.06, 0.65, 1.06);
      const collar = new THREE.Mesh(collarGeo, bezelAlloyMat);
      collar.position.copy(pt);
      group.add(collar);
    }
  }

  // Subtle top arch framing extreme upper rim
  const topArchCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.78, 0.64, -0.44),
    new THREE.Vector3(-0.38, 0.72, -0.56),
    new THREE.Vector3(0.0, 0.74, -0.59),
    new THREE.Vector3(0.38, 0.72, -0.56),
    new THREE.Vector3(0.78, 0.64, -0.44),
  ]);
  const topArchGeo = trackGeo(new THREE.TubeGeometry(topArchCurve, 26, 0.018, 8, false));
  group.add(new THREE.Mesh(topArchGeo, titaniumMat));

  // Ultra-subtle panoramic canopy edge glass sheen (0% opacity across view, faint hint at outer frame only)
  const glassEdgeGeo = trackGeo(new THREE.PlaneGeometry(2.1, 1.4));
  const glassEdgeMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uAlert: { value: 0 },
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform float uAlert;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float edge = smoothstep(0.84, 1.04, max(abs(p.x), abs(p.y)));
          vec3 col = mix(vec3(0.32, 0.72, 0.96), vec3(1.0, 0.42, 0.18), uAlert * 0.65);
          gl_FragColor = vec4(col, edge * 0.08);
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );
  const glassPane = new THREE.Mesh(glassEdgeGeo, glassEdgeMat);
  glassPane.position.set(0, 0.0, -0.92);
  glassPane.renderOrder = 1;
  group.add(glassPane);

  // ── 2. MINIMAL TRANSPARENT WINDSHIELD NUMBERS (ONLY top-left velocity & top-right gravity!) ──
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  const hudTex = trackTex(new THREE.CanvasTexture(canvas));
  hudTex.anisotropy = Math.min(4, anisotropy);
  hudTex.colorSpace = THREE.SRGBColorSpace;
  hudTex.minFilter = THREE.LinearFilter;
  hudTex.magFilter = THREE.LinearFilter;

  // Aspect 1.60 matches 1280×800 canvas cleanly; fits comfortably inside both iPad & widescreen desktop frustum
  const hudGlassGeo = trackGeo(new THREE.PlaneGeometry(1.88, 1.175));
  const hudMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: hudTex,
      transparent: true,
      opacity: 1.0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
  );
  const hudPlane = new THREE.Mesh(hudGlassGeo, hudMat);
  hudPlane.position.set(0, 0.0, -0.95);
  hudPlane.renderOrder = 2;
  group.add(hudPlane);

  let redrawAccum = 99;
  let smoothAlert = 0;

  const drawMinimalHud = (d: CockpitTelemetry) => {
    const W = canvas.width;
    const H = canvas.height;
    const alert = Math.min(1, Math.max(0, (d.gravityGs - 2.0) / 10.0));
    const velCol = d.isBoosting ? '#7ef2ff' : d.isBraking ? '#ffaa72' : '#eefbff';
    const gravCol = alert > 0.6 ? '#ff6a46' : alert > 0.2 ? '#ffc04a' : '#eefbff';

    ctx.clearRect(0, 0, W, H);
    ctx.save();

    // Clean soft dark shadow halo directly behind digits — NO boxes, NO borders, pure transparent numbers!
    ctx.shadowColor = 'rgba(2, 6, 14, 0.90)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;

    // ── TOP-LEFT: VELOCITY (m/s) ──
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = velCol;
    ctx.font = 'bold 58px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`${Math.round(d.speed)}`, 86, 62);

    ctx.fillStyle = d.isBoosting ? '#7ef2ff' : 'rgba(180, 235, 245, 0.85)';
    ctx.font = '600 20px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('m/s', 88, 128);

    // ── TOP-RIGHT: GRAVITATIONAL PULL (G + m/s²) ──
    ctx.textAlign = 'right';
    ctx.fillStyle = gravCol;
    ctx.font = 'bold 58px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`${d.gravityGs.toFixed(2)} G`, W - 86, 62);

    ctx.fillStyle = alert > 0.2 ? gravCol : 'rgba(180, 235, 245, 0.85)';
    ctx.font = '600 20px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`${d.gravityPull.toFixed(1)} m/s²`, W - 88, 128);

    ctx.restore();
    hudTex.needsUpdate = true;
  };

  const update = (data: CockpitTelemetry, dt: number, forceRedraw = false) => {
    const targetAlert = Math.min(1, Math.max(0, (data.gravityGs - 2.0) / 10.0));
    smoothAlert = THREE.MathUtils.damp(smoothAlert, targetAlert, 4, dt);
    glassEdgeMat.uniforms.uAlert.value = smoothAlert;

    redrawAccum += dt;
    if (forceRedraw || redrawAccum >= 0.05) {
      redrawAccum = 0;
      drawMinimalHud(data);
    }
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  };

  return { group, update, dispose };
}
