import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import {
  createRng,
  generateCloudTexture,
  generatePlanetTextures,
  generateRingTexture,
  generateStarGlowTexture,
} from './proceduralTextures';
import {
  createAsteroidMaterial,
  createAtmosphereHaloMaterial,
  createCloudLayerMaterial,
  createPlanetSurfaceMaterial,
  createProminenceMaterial,
  createRingMaterial,
  createSunCoronaMaterial,
  createSunSurfaceMaterial,
  FilmFinishShader,
} from './shaders';
import {
  createDeepStarfieldSphere,
  createJwstStarPointsMaterial,
  createVolumetricCarinaNebula,
  type VolumetricNebulaRig,
} from './volumetricNebula';
import { buildStarship, type StarshipRig } from './shipBuilder';
import {
  buildCockpit,
  type CockpitRig,
  type CockpitTelemetry,
  type RadarBlip,
} from './cockpitBuilder';
import { NEBULA_CENTER } from './volumetricNebula';
import { STAR_RADIUS_SCALE, UNIVERSE_DISTANCE_SCALE, type CameraMode, type PlanetArchetype } from './types';
import { ExplorerMode } from './explorerUI';
import { DeepSpace } from './deepSpace';

interface PlanetRecord {
  orbitPivot: THREE.Group;
  planetGroup: THREE.Group;
  surfaceMesh: THREE.Mesh;
  surfaceMat: THREE.ShaderMaterial;
  cloudMesh: THREE.Mesh | null;
  ringMat: THREE.ShaderMaterial | null;
  orbitSpeed: number;
  orbitDistance: number;
  meanAnomaly: number;
  eccentricity: number;
  spinSpeed: number;
  radius: number;
  mass: number;
  archetype: PlanetArchetype;
  seed: number;
}

interface StarSystemRecord {
  center: THREE.Vector3;
  color: THREE.Color;
  starRadius: number;
  starMass: number;
  sunSurface: THREE.Mesh;
  sunSurfaceMat: THREE.ShaderMaterial;
  coronaInner: THREE.Mesh;
  coronaInnerMat: THREE.ShaderMaterial;
  coronaOuter: THREE.Mesh;
  coronaOuterMat: THREE.ShaderMaterial;
  glowSprite: THREE.Sprite;
  spikeQuad: THREE.Mesh;
  flareGroup: THREE.Group | null;
  flareMaterials: THREE.ShaderMaterial[];
  planets: PlanetRecord[];
  moonPivot?: THREE.Group;
  moonMesh?: THREE.Mesh;
  moonRadius?: number;
  moonMass?: number;
  asteroidBelts: THREE.InstancedMesh[];
}

// Pure GLSL camera-facing JWST 6-point hexagonal diffraction spike billboard (zero PNG/canvas images!)
function createJwstSpikeQuadMaterial(starColor: THREE.Color, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: starColor.clone().lerp(new THREE.Color(0xfffaf0), 0.58) },
      uOpacity: { value: opacity },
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
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 c = (vUv - 0.5) * 2.0;
        float d = length(c);
        if (d > 1.0) discard;

        // Sharp Airy core + smooth optical scatter
        float core = exp(-d * d * 48.0);
        float halo = exp(-d * 6.5) * 0.34;

        // Primary 6-point hexagonal JWST mirror diffraction spikes (vertical + ±60°)
        float r1 = exp(-abs(c.x) * 85.0) * pow(max(0.0, 1.0 - abs(c.y)), 1.9);
        vec2 rotA = vec2(c.x * 0.5 - c.y * 0.866025, c.x * 0.866025 + c.y * 0.5);
        vec2 rotB = vec2(c.x * 0.5 + c.y * 0.866025, -c.x * 0.866025 + c.y * 0.5);
        float r2 = exp(-abs(rotA.x) * 88.0) * pow(max(0.0, 1.0 - abs(rotA.y)), 2.1);
        float r3 = exp(-abs(rotB.x) * 88.0) * pow(max(0.0, 1.0 - abs(rotB.y)), 2.1);

        // Subtle secondary mirror strut horizontal glint
        float rH = exp(-abs(c.y) * 110.0) * pow(max(0.0, 1.0 - abs(c.x)), 3.2) * 0.32;
        float softGlow = (exp(-abs(c.x) * 22.0) + exp(-abs(rotA.x) * 22.0) + exp(-abs(rotB.x) * 22.0))
          * pow(max(0.0, 1.0 - d), 2.8) * 0.10;

        float val = (core * 0.72 + halo + r1 + r2 * 0.9 + r3 * 0.9 + rH + softGlow) * uOpacity;
        vec3 col = mix(uColor, vec3(1.0, 0.99, 0.96), clamp(core * 0.8 + (r1 + r2 + r3) * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(val, 0.0, 1.0));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// Multi-layered cratered procedural asteroid rock geometry with baked crevice AO in vertex colors
function buildCrateredAsteroidGeometry(seed: number, detail = 2): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const rng = createRng(seed);

  // Generate 7 random impact craters on unit sphere with raised ejecta rims
  const craters: Array<{ x: number; y: number; z: number; r: number; depth: number }> = [];
  for (let i = 0; i < 7; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    craters.push({
      x: Math.sin(phi) * Math.cos(theta),
      y: Math.cos(phi),
      z: Math.sin(phi) * Math.sin(theta),
      r: 0.22 + rng() * 0.32,
      depth: 0.12 + rng() * 0.16,
    });
  }

  const pos = geo.attributes.position;
  const aoColors = new Float32Array(pos.count * 3);
  const ax = 0.78 + rng() * 0.44;
  const ay = 0.62 + rng() * 0.38;
  const az = 0.78 + rng() * 0.44;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1;
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;

    // Asymmetric fractured rock macro-shape
    let disp =
      0.86 +
      0.16 * Math.sin(nx * 2.9 + seed * 0.3) * Math.cos(ny * 2.5 - nz * 2.1) +
      0.09 * Math.cos(nz * 5.2 + nx * 3.8 + seed) +
      0.045 * Math.sin(ny * 9.4 - nz * 7.2);

    let ao = 1.0;

    // Carve concave impact bowls with raised ejecta rims
    for (let c = 0; c < craters.length; c++) {
      const cr = craters[c];
      const dot = nx * cr.x + ny * cr.y + nz * cr.z;
      const dist = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (dist < cr.r * 1.45) {
        const u = dist / cr.r;
        if (u < 1.0) {
          const bowl = (1 - u * u) * cr.depth;
          disp -= bowl;
          ao -= (1 - u * u) * 0.34;
        } else {
          // Subtle raised ejecta rim
          const rimT = (u - 1.0) / 0.45;
          disp += Math.sin(rimT * Math.PI) * cr.depth * 0.24;
        }
      }
    }

    pos.setXYZ(i, nx * disp * ax, ny * disp * ay, nz * disp * az);
    const aoClamped = Math.max(0.45, Math.min(1.0, ao));
    aoColors[i * 3] = aoClamped;
    aoColors[i * 3 + 1] = aoClamped;
    aoColors[i * 3 + 2] = aoClamped;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(aoColors, 3));
  geo.computeVertexNormals();
  return geo;
}

// Vast astronomical spacing for sparse distant background stars (zero nearby clutter!)
const SECTOR_SIZE = 320000 * UNIVERSE_DISTANCE_SCALE;
const SECTOR_RADIUS = 1;
const STARS_PER_SECTOR = 20;
const STAR_EXCLUSION_DIST = 50000 * UNIVERSE_DISTANCE_SCALE;
const SOL_CENTER = new THREE.Vector3(0, 0, -4800);

// Pre-allocated zero-GC scratch math helpers
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _move = new THREE.Vector3();
const _camOffset = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _shipToStar = new THREE.Vector3();
const _gravAcc = new THREE.Vector3();
const _gravDir = new THREE.Vector3();
const _toBody = new THREE.Vector3();
const _thrustVec = new THREE.Vector3();
const _lateralVel = new THREE.Vector3();
const _invPlayerQuat = new THREE.Quaternion();
const _alignQuat = new THREE.Quaternion();
const _targetGravQuat = new THREE.Quaternion();
const _localDir = new THREE.Vector3();
const _prevVel = new THREE.Vector3();
const _whiteTint = new THREE.Color(0xfff5e0);
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _color = new THREE.Color();

// Calibrated Newtonian gravity constants (dramatic orbital slingshots near planets/stars, escapable with boost)
const GRAV_K_STAR = 4.2 / STAR_RADIUS_SCALE;
const GRAV_K_PLANET = 12.0;
const GRAV_ACC_CAP = 380;
const MAX_SPEED = 5400;
const CRUISE_SPEED = 1350;
const SPEED_PRESETS = [600, 1200, 1800, 2400, 3000, 3600, 4200, 4800, 5400];

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class NullspaceEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private filmPass: ShaderPass | null = null;
  private fxaaPass: ShaderPass | null = null;
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;

  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;
  private contextLost = false;
  private paused = false;
  private hidden = false;
  private needsPausedRender = false;
  private renderScale = 1.0;
  private emaFrameMs = 16.6;
  private drsCooldown = 0;

  private onError: (message: string) => void;
  private onContextState?: (lost: boolean) => void;
  private onPauseChange?: (paused: boolean) => void;

  // Flight kinematics & real 3D gravity/velocity physics
  private elapsed = 0;
  private speed = 0;
  private speedPreset: number | null = null;
  private velocity = new THREE.Vector3();
  private gLoad = 0;
  private cameraMode: CameraMode = 'chase';
  private camChaseQuat = new THREE.Quaternion();
  private forceCockpitRedraw = false;
  private keys: Record<string, boolean> = {};
  private explorer!: ExplorerMode;
  private deepSpace!: DeepSpace;
  private player = new THREE.Group();
  private ship: StarshipRig;
  private cockpit: CockpitRig;
  private radarBlips: RadarBlip[] = Array.from({ length: 48 }, () => ({
    dx: 0,
    dy: 0,
    dz: -1,
    dist: 0,
    kind: 'planet',
    color: '#5ee8ff',
  }));
  private cockpitTelemetry: CockpitTelemetry = {
    elapsed: 0,
    speed: 0,
    maxSpeed: MAX_SPEED,
    forwardSpeed: 0,
    driftSpeed: 0,
    thrust01: 0,
    isBoosting: false,
    isBraking: false,
    gravityPull: 0,
    gravityGs: 0,
    gravityDirLocalX: 0,
    gravityDirLocalY: 0,
    gravityDirLocalZ: -1,
    progradeLocalX: 0,
    progradeLocalY: 0,
    progradeLocalZ: -1,
    gLoad: 0,
    pitchRad: 0,
    rollRad: 0,
    headingDeg: 0,
    pitchInput: 0,
    yawInput: 0,
    rollInput: 0,
    dominantType: 'NONE',
    dominantDist: 0,
    dominantRadius: 1,
    inNebula: 0,
    blips: [],
    blipCount: 0,
  };

  // Lighting rig
  private keySunLight: THREE.DirectionalLight;
  private rimBackLight: THREE.DirectionalLight;
  private hemiFill: THREE.HemisphereLight;

  // Multi-star universe + Real 3D Volumetric Carina Nebula (no PNG skybox!)
  private starSystems: StarSystemRecord[] = [];
  private starSectors = new Map<string, THREE.Points>();
  private starPointsMat!: THREE.ShaderMaterial;
  private sectorCenterKey = '';
  private skyStarfield!: ReturnType<typeof createDeepStarfieldSphere>;
  private carinaNebula!: VolumetricNebulaRig;
  private spikeQuadGeo!: THREE.PlaneGeometry;

  // Shared procedural textures & disposables
  private starGlowTex: THREE.CanvasTexture;
  private disposables: Array<{ dispose: () => void }> = [];

  // Cached ring textures reused across systems
  private orpheusRingTex: THREE.CanvasTexture;
  private glaciaRingTex: THREE.CanvasTexture;

  // Bound event handlers
  private boundResize: () => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisibilityChange: () => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;

  constructor(options: {
    container: HTMLElement;
    onError: (message: string) => void;
    onContextState?: (lost: boolean) => void;
    onPauseChange?: (paused: boolean) => void;
  }) {
    this.container = options.container;
    this.onError = options.onError;
    this.onContextState = options.onContextState;
    this.onPauseChange = options.onPauseChange;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      // Post-processing pipeline already renders offscreen + FXAA; canvas MSAA only wastes bandwidth/VRAM
      antialias: false,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
    });
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(this.computePixelRatio());
    this.renderer.shadowMap.enabled = false; // Analytic ray-sphere eclipse shadows in GLSL

    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    this.container.appendChild(this.renderer.domElement);

    // Pure deep-space obsidian background — zero baked PNG skyboxes!
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x010206);

    // Pure GLSL 3D celestial pinpoint starfield sphere (follows camera)
    this.skyStarfield = createDeepStarfieldSphere(this.renderer.getPixelRatio());
    this.scene.add(this.skyStarfield.points);

    // Real 3D volumetric ray-marched Carina Nebula / NGC 3324 ("Cosmic Cliffs") far downrange
    this.carinaNebula = createVolumetricCarinaNebula(
      this.isSoftwareGl,
      this.renderer.getPixelRatio()
    );
    this.scene.add(this.carinaNebula.group);

    // Hybrid PBR environment reflections so metallic ship hull & clearcoat glass react realistically
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.06);
    this.scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();
    this.disposables.push(envTarget);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.15, 2000000000);

    // Calibrated lighting rig: cobalt ionized cavity fill above, warm copper cliff bounce below
    this.hemiFill = new THREE.HemisphereLight(0x5c84c4, 0x422414, 0.36);
    this.scene.add(this.hemiFill);

    this.keySunLight = new THREE.DirectionalLight(0xffd2a1, 3.15);
    this.keySunLight.position.copy(SOL_CENTER).multiplyScalar(UNIVERSE_DISTANCE_SCALE);
    this.scene.add(this.keySunLight);
    this.scene.add(this.keySunLight.target);

    this.rimBackLight = new THREE.DirectionalLight(0x649be0, 0.56);
    this.rimBackLight.position.set(160, 120, 420);
    this.scene.add(this.rimBackLight);

    // Shared procedural geometry & textures
    this.spikeQuadGeo = new THREE.PlaneGeometry(1, 1);
    this.starGlowTex = generateStarGlowTexture();
    this.orpheusRingTex = generateRingTexture('orpheus', this.maxAnisotropy);
    this.glaciaRingTex = generateRingTexture('glacia', this.maxAnisotropy);
    this.disposables.push(
      this.spikeQuadGeo,
      this.starGlowTex,
      this.orpheusRingTex,
      this.glaciaRingTex
    );

    // Player & composite aerospace starship + 3D first-person cockpit interior
    this.scene.add(this.player);
    this.player.position.set(0, 26, 0);
    this.ship = buildStarship(this.maxAnisotropy, this.starGlowTex);
    this.player.add(this.ship.group);
    this.cockpit = buildCockpit(this.maxAnisotropy);
    this.player.add(this.cockpit.group);
    this.cockpitTelemetry.blips = this.radarBlips;

    this.camera.position.set(0, 30.2, 16.8);
    this.camera.lookAt(0, 26, SOL_CENTER.z * UNIVERSE_DISTANCE_SCALE);
    this.camChaseQuat.copy(this.player.quaternion);

    // Build real multi-star universe with orbiting planets around multiple stars
    this.buildUniverse();

    // Build sparse distant streaming background stars
    this.buildStarSectorMaterial();
    this.updateStarSectors(true);

    // Configure HDR post-processing pipeline
    this.setupPostProcessing(width, height);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.boundResize = () => this.handleResize();
    this.boundKeyDown = (e) => this.handleKeyDown(e);
    this.boundKeyUp = (e) => {
      this.keys[e.key.toLowerCase()] = false;
    };
    this.boundBlur = () => {
      for (const k in this.keys) this.keys[k] = false;
    };
    this.boundVisibilityChange = () => {
      this.handleVisibilityChange();
    };
    this.boundContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextState?.(true);
    };
    this.boundContextRestored = () => {
      this.contextLost = false;
      this.needsPausedRender = true;
      this.onContextState?.(false);
    };

    window.addEventListener('resize', this.boundResize);
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.boundContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.boundContextRestored);

    this.clock.start();
    this.explorer = this.createExplorer();
    this.deepSpace = new DeepSpace(this.scene, this.isSoftwareGl);
    this.skyStarfield.points.visible = false; // ersetzt durch echte Sterne
    this.explorer.extra = () => this.deepSpace.landable();
    this.tick();
  }

  private createExplorer(): ExplorerMode {
    const hero = this.starSystems[0];
    const base = { radius: hero.starRadius, mass: hero.starMass };
    const parts = [hero.sunSurface, hero.coronaInner, hero.coronaOuter, hero.spikeQuad, hero.flareGroup]
      .filter((o): o is NonNullable<typeof o> => !!o)
      .map((o) => ({ o, scale: o.scale.clone() }));
    const planets = this.starSystems.flatMap((sys, si) => sys.planets.map((p, pi) => ({
      name: si === 0 && pi < 4
        ? `${['Erde (prozedurale Ansicht)', 'Venus', 'Jupiter', 'Neptun'][pi]}`
        : `System ${si + 1}, Planet ${pi + 1} (${p.archetype})`,
      type: p.archetype,
      seed: p.seed,
      position: () => p.planetGroup.getWorldPosition(new THREE.Vector3()),
    })));
    return new ExplorerMode(this.renderer, this.container, planets, this.keys, {
      color: (hex) => {
        hero.color.set(hex);
        for (const m of [hero.sunSurfaceMat, hero.coronaInnerMat, hero.coronaOuterMat, ...hero.flareMaterials]) {
          m.uniforms.uColor?.value.set(hex);
        }
        for (const p of hero.planets) p.surfaceMat.uniforms.uSunColor?.value.set(hex);
        hero.glowSprite.material.color.set(hex);
      },
      size: (f) => {
        parts.forEach(({ o, scale }) => o.scale.copy(scale).multiplyScalar(f));
        hero.starRadius = base.radius * f;
      },
      gravity: (f) => { hero.starMass = base.mass * f; },
    });
  }

  private computePixelRatio(): number {
    if (this.isSoftwareGl) return 1;
    const base = Math.min(window.devicePixelRatio || 1, 1.5);
    return Math.max(0.75, base * this.renderScale);
  }

  private setupPostProcessing(width: number, height: number): void {
    if (this.isSoftwareGl) {
      this.composer = null;
      return;
    }

    const pr = this.computePixelRatio();
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(pr);
    composer.setSize(width, height);

    composer.addPass(new RenderPass(this.scene, this.camera));

    // Quarter-res tightly thresholded HDR bloom (crisp star/plume glow, zero milky nebula washout)
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(width / 4)), Math.max(1, Math.floor(height / 4))),
      0.18,
      0.34,
      0.94
    );
    composer.addPass(bloomPass);

    // Subtle film finish (gentle CAS sharpening, optical vignette, anti-banding dither)
    const filmPass = new ShaderPass(FilmFinishShader);
    filmPass.material.uniforms.uResolution.value.set(width * pr, height * pr);
    filmPass.material.uniforms.uSharpen.value = 0.16;
    filmPass.material.uniforms.uVignette.value = 0.28;
    filmPass.material.uniforms.uChromatic.value = 0.0008;
    composer.addPass(filmPass);

    const fxaaPass = new ShaderPass(FXAAShader);
    fxaaPass.material.uniforms.resolution.value.set(1 / (width * pr), 1 / (height * pr));
    composer.addPass(fxaaPass);

    composer.addPass(new OutputPass());

    this.composer = composer;
    this.bloomPass = bloomPass;
    this.filmPass = filmPass;
    this.fxaaPass = fxaaPass;
  }

  private createStarSystem(cfg: {
    center: THREE.Vector3;
    starRadius: number;
    starColor: number;
    isHero?: boolean;
    hasProminences?: boolean;
    planets: Array<{
      radius: number;
      distance: number;
      archetype: PlanetArchetype;
      seed: number;
      atmoColor: number;
      tilt: number;
      phase: number;
      hasClouds?: boolean;
      ringVariant?: 'orpheus' | 'glacia';
      normalScale?: number;
      emissiveStrength?: number;
      oceanSpecStrength?: number;
      atmoIntensity?: number;
      orbitSpeed: number;
      spinSpeed: number;
      eccentricity?: number;
      texW?: number;
      texH?: number;
    }>;
    hasMoonOnFirst?: boolean;
    hasAsteroidBelt?: boolean;
  }): StarSystemRecord {
    const center = cfg.center.clone().multiplyScalar(UNIVERSE_DISTANCE_SCALE);
    const starRadius = cfg.starRadius * STAR_RADIUS_SCALE;
    const group = new THREE.Group();
    group.position.copy(center);
    this.scene.add(group);

    const starColor = new THREE.Color(cfg.starColor);
    const segs = cfg.isHero ? 112 : 48;

    // Photosphere with live convective plasma granulation & Eddington limb darkening
    const surfGeo = new THREE.SphereGeometry(starRadius, segs, Math.round(segs * 0.72));
    const surfMat = createSunSurfaceMaterial(starColor);
    surfMat.uniforms.uFlarePower.value = cfg.isHero ? 0.72 : 0.45;
    const sunSurface = new THREE.Mesh(surfGeo, surfMat);
    group.add(sunSurface);
    this.disposables.push(surfGeo, surfMat);

    // Dual volumetric Fresnel corona shells
    const innerGeo = new THREE.SphereGeometry(starRadius * 1.18, cfg.isHero ? 64 : 32, cfg.isHero ? 48 : 24);
    const innerMat = createSunCoronaMaterial(starColor, cfg.isHero ? 0.85 : 0.68, 3.1);
    const coronaInner = new THREE.Mesh(innerGeo, innerMat);
    group.add(coronaInner);

    const outerGeo = new THREE.SphereGeometry(starRadius * 1.56, cfg.isHero ? 48 : 28, cfg.isHero ? 36 : 20);
    const outerMat = createSunCoronaMaterial(starColor, cfg.isHero ? 0.44 : 0.34, 4.0);
    const coronaOuter = new THREE.Mesh(outerGeo, outerMat);
    group.add(coronaOuter);
    this.disposables.push(innerGeo, innerMat, outerGeo, outerMat);

    // Photographic inverse-square halo sprite
    const glowMat = new THREE.SpriteMaterial({
      map: this.starGlowTex,
      color: starColor,
      transparent: true,
      opacity: cfg.isHero ? 0.72 : 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowSprite = new THREE.Sprite(glowMat);
    const haloScale = starRadius * (cfg.isHero ? 7.8 : 11.5);
    glowSprite.scale.set(haloScale, haloScale, 1);
    group.add(glowSprite);
    this.disposables.push(glowMat);

    // Pure GLSL camera-facing 6-point hexagonal JWST diffraction spikes on hero & distant stars (zero PNGs!)
    const spikeMat = createJwstSpikeQuadMaterial(starColor, cfg.isHero ? 0.62 : 0.78);
    const spikeQuad = new THREE.Mesh(this.spikeQuadGeo, spikeMat);
    const flareScale = starRadius * (cfg.isHero ? 12.5 : 22.0);
    spikeQuad.scale.set(flareScale, flareScale, 1);
    group.add(spikeQuad);
    this.disposables.push(spikeMat);

    // Coronal magnetic prominence loops on hero star
    let flareGroup: THREE.Group | null = null;
    const flareMaterials: THREE.ShaderMaterial[] = [];
    if (cfg.hasProminences) {
      flareGroup = new THREE.Group();
      group.add(flareGroup);
      const rng = createRng(3319);
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const tilt = (rng() - 0.5) * 0.8;
        const h = starRadius * (1.15 + rng() * 0.28);
        const span = 0.22 + rng() * 0.18;

        const n = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
        const t = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0);
        const b = new THREE.Vector3(0, 0, Math.sin(tilt));

        const pts = [
          n.clone().multiplyScalar(starRadius * 0.96),
          n.clone().multiplyScalar(h * 0.96).addScaledVector(t, span * starRadius * 0.35).addScaledVector(b, starRadius * 0.12),
          n.clone().multiplyScalar(h * 1.1).addScaledVector(t, span * starRadius * 0.78).addScaledVector(b, starRadius * 0.18),
          n.clone().multiplyScalar(h * 0.97).addScaledVector(t, span * starRadius * 1.2).addScaledVector(b, starRadius * 0.08),
          n.clone().multiplyScalar(starRadius * 0.96).addScaledVector(t, span * starRadius * 1.45),
        ];
        pts[4].normalize().multiplyScalar(starRadius * 0.95);

        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeGeo = new THREE.TubeGeometry(curve, 36, starRadius * (0.012 + (i % 3) * 0.005), 8, false);
        const tubeMat = createProminenceMaterial(starColor, i * 0.95);
        flareGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
        flareMaterials.push(tubeMat);
        this.disposables.push(tubeGeo, tubeMat);
      }
    }

    // Orbiting planets illuminated strictly by THIS parent star's world position & spectral color
    const planets: PlanetRecord[] = [];
    for (const p of cfg.planets) {
      const orbitPivot = new THREE.Group();
      orbitPivot.position.copy(center);
      orbitPivot.rotation.x = p.tilt;
      orbitPivot.rotation.y = 0;
      this.scene.add(orbitPivot);

      const planetGroup = new THREE.Group();
      planetGroup.position.set(p.distance * UNIVERSE_DISTANCE_SCALE, 0, 0);
      orbitPivot.add(planetGroup);

      const tw = p.texW ?? (cfg.isHero ? 512 : 256);
      const th = p.texH ?? (cfg.isHero ? 256 : 128);
      const tex = generatePlanetTextures(p.archetype, this.maxAnisotropy, p.seed, tw, th);
      this.disposables.push(tex.albedo, tex.height, tex.normal, tex.roughness, tex.emissive, tex.specularMask);
      const cloudTex = p.hasClouds
        ? generateCloudTexture(
            this.maxAnisotropy,
            p.seed + 271,
            cfg.isHero ? 512 : 256,
            cfg.isHero ? 256 : 128
          )
        : null;
      if (cloudTex) this.disposables.push(cloudTex);

      const pSegs = cfg.isHero ? (this.isSoftwareGl ? 112 : 144) : this.isSoftwareGl ? 48 : 64;
      const surfaceGeo = new THREE.SphereGeometry(p.radius, pSegs, Math.round(pSegs * 0.68));
      const surfaceMat = createPlanetSurfaceMaterial({
        albedo: tex.albedo,
        heightMap: tex.height,
        normal: tex.normal,
        roughness: tex.roughness,
        emissive: tex.emissive,
        specularMask: tex.specularMask,
        atmosphereColor: p.atmoColor,
        sunWorldPos: center,
        sunColor: starColor,
        normalScale: p.normalScale ?? 1.0,
        displacementScale:
          p.archetype === 'gas'
            ? 0
            : p.radius *
              (p.archetype === 'ice' ? 0.055 : p.archetype === 'crystal' ? 0.075 : 0.065) *
              (this.isSoftwareGl ? 0.7 : 1),
        emissiveStrength: p.emissiveStrength ?? 1.0,
        oceanSpecStrength: p.oceanSpecStrength ?? 1.0,
        hasAtmosphere: true,
        cloudShadowMap: cloudTex,
      });
      const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
      planetGroup.add(surfaceMesh);
      this.disposables.push(surfaceGeo, surfaceMat);

      let cloudMesh: THREE.Mesh | null = null;
      if (cloudTex) {
        const cGeo = new THREE.SphereGeometry(p.radius * 1.016, cfg.isHero ? 80 : 40, cfg.isHero ? 52 : 26);
        const cMat = createCloudLayerMaterial(cloudTex, center, starColor);
        cloudMesh = new THREE.Mesh(cGeo, cMat);
        planetGroup.add(cloudMesh);
        this.disposables.push(cGeo, cMat);
      }

      const atmoGeo = new THREE.SphereGeometry(p.radius * 1.092, cfg.isHero ? 64 : 32, cfg.isHero ? 44 : 24);
      const atmoMat = createAtmosphereHaloMaterial(p.atmoColor, center, starColor, p.atmoIntensity ?? 0.92);
      planetGroup.add(new THREE.Mesh(atmoGeo, atmoMat));
      this.disposables.push(atmoGeo, atmoMat);

      let ringMat: THREE.ShaderMaterial | null = null;
      if (p.ringVariant) {
        const innerR = p.radius * 1.38;
        const outerR = p.radius * (p.ringVariant === 'orpheus' ? 2.42 : 2.12);
        const ringGeo = new THREE.RingGeometry(innerR, outerR, cfg.isHero ? 192 : 96, 1);
        const ringTex = p.ringVariant === 'orpheus' ? this.orpheusRingTex : this.glaciaRingTex;
        ringMat = createRingMaterial(
          ringTex,
          new THREE.Vector3(),
          p.radius,
          innerR,
          outerR,
          center,
          starColor
        );
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = p.ringVariant === 'orpheus' ? 1.24 : 1.08;
        ringMesh.rotation.y = 0.24;
        planetGroup.add(ringMesh);
        this.disposables.push(ringGeo, ringMat);
      }

      planets.push({
        orbitPivot,
        planetGroup,
        surfaceMesh,
        surfaceMat,
        cloudMesh,
        ringMat,
        archetype: p.archetype,
        seed: p.seed,
        orbitSpeed: p.orbitSpeed,
        orbitDistance: p.distance * UNIVERSE_DISTANCE_SCALE,
        meanAnomaly: p.phase,
        eccentricity: p.eccentricity ?? 0.02 + createRng(p.seed + 1973)() * 0.16,
        spinSpeed: p.spinSpeed,
        radius: p.radius,
        mass: GRAV_K_PLANET * p.radius * p.radius * p.radius,
      });
    }

    // Optional natural moon around first planet
    let moonPivot: THREE.Group | undefined;
    let moonMesh: THREE.Mesh | undefined;
    let moonRadius: number | undefined;
    let moonMass: number | undefined;
    if (cfg.hasMoonOnFirst && planets[0]) {
      moonPivot = new THREE.Group();
      planets[0].planetGroup.add(moonPivot);
      const moonTex = generatePlanetTextures('ice', this.maxAnisotropy, 9912, 256, 128);
      this.disposables.push(moonTex.albedo, moonTex.height, moonTex.normal, moonTex.roughness, moonTex.emissive, moonTex.specularMask);
      moonRadius = 14;
      moonMass = GRAV_K_PLANET * moonRadius * moonRadius * moonRadius;
      const moonGeo = new THREE.SphereGeometry(moonRadius, 64, 44);
      const moonMat = createPlanetSurfaceMaterial({
        albedo: moonTex.albedo,
        heightMap: moonTex.height,
        normal: moonTex.normal,
        roughness: moonTex.roughness,
        emissive: moonTex.emissive,
        specularMask: moonTex.specularMask,
        atmosphereColor: 0x8cc8e8,
        sunWorldPos: center,
        sunColor: starColor,
        normalScale: 1.4,
        displacementScale: moonRadius * 0.055,
        emissiveStrength: 0.1,
        oceanSpecStrength: 0.2,
        hasAtmosphere: false,
      });
      moonMesh = new THREE.Mesh(moonGeo, moonMat);
      moonMesh.position.set(3480, 0, 0);
      moonPivot.add(moonMesh);
      this.disposables.push(moonGeo, moonMat);
    }

    // Multi-variant cratered procedural PBR asteroid belts (3 distinct geometries × GPU instancing)
    const asteroidBelts: THREE.InstancedMesh[] = [];
    if (cfg.hasAsteroidBelt) {
      const mat = createAsteroidMaterial(center, starColor);
      this.disposables.push(mat);

      const buildBeltRing = (
        count: number,
        rMin: number,
        rSpan: number,
        ySpan: number,
        sizeMin: number,
        sizeMax: number,
        tiltX: number,
        tintHex: number,
        baseSeed: number
      ) => {
        const variants = 3;
        const perVar = Math.ceil(count / variants);
        const baseTint = new THREE.Color(tintHex);
        for (let v = 0; v < variants; v++) {
          const rng = createRng(baseSeed + v * 137);
          const geo = buildCrateredAsteroidGeometry(baseSeed + v * 53, cfg.isHero ? 2 : 1);
          const mesh = new THREE.InstancedMesh(geo, mat, perVar);
          mesh.position.copy(center);
          mesh.rotation.x = tiltX;
          for (let i = 0; i < perVar; i++) {
            const a = rng() * Math.PI * 2;
            const r = rMin + rng() * rSpan;
            const y = (rng() - 0.5) * ySpan;
            _pos.set(Math.cos(a) * r, y, Math.sin(a) * r);
            _quat.setFromEuler(new THREE.Euler(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI));
            const sc = sizeMin + Math.pow(rng(), 2.6) * (sizeMax - sizeMin);
            _scale.set(sc * (0.76 + rng() * 0.48), sc * (0.62 + rng() * 0.46), sc * (0.76 + rng() * 0.48));
            _mat4.compose(_pos, _quat, _scale);
            mesh.setMatrixAt(i, _mat4);
            const shade = 0.62 + rng() * 0.46;
            _color.copy(baseTint).multiplyScalar(shade);
            mesh.setColorAt(i, _color);
          }
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          mesh.computeBoundingSphere();
          this.scene.add(mesh);
          asteroidBelts.push(mesh);
          this.disposables.push(geo);
        }
      };

      // Inner rocky silicate main belt
      buildBeltRing(cfg.isHero ? 360 : 120, 3150 * UNIVERSE_DISTANCE_SCALE, 620 * UNIVERSE_DISTANCE_SCALE, 160 * UNIVERSE_DISTANCE_SCALE, 2.2, 16.0, 0.2, 0xcabfaf, 6217);
      // Outer icy Kuiper boulder belt around hero system
      if (cfg.isHero) {
        buildBeltRing(240, 43500 * UNIVERSE_DISTANCE_SCALE, 22000 * UNIVERSE_DISTANCE_SCALE, 420 * UNIVERSE_DISTANCE_SCALE, 4.0, 26.0, 0.34, 0xa8c2d8, 9431);
      }
    }

    const record: StarSystemRecord = {
      center,
      color: starColor,
      starRadius,
      starMass: GRAV_K_STAR * starRadius * starRadius * starRadius,
      sunSurface,
      sunSurfaceMat: surfMat,
      coronaInner,
      coronaInnerMat: innerMat,
      coronaOuter,
      coronaOuterMat: outerMat,
      glowSprite,
      spikeQuad,
      flareGroup,
      flareMaterials,
      planets,
      moonPivot,
      moonMesh,
      moonRadius,
      moonMass,
      asteroidBelts,
    };
    this.starSystems.push(record);
    return record;
  }

  private buildUniverse(): void {
    // 1. Primary System — SOL (expansive realistic orbital distances, quiet empty void between worlds)
    this.createStarSystem({
      center: SOL_CENTER,
      starRadius: 215,
      starColor: 0xffa654,
      isHero: true,
      hasProminences: true,
      hasMoonOnFirst: true,
      hasAsteroidBelt: true,
      planets: [
        {
          radius: 58,
          distance: 1450,
          archetype: 'azure',
          seed: 1024,
          atmoColor: 0x5ab8ff,
          tilt: 0.22,
          phase: 0.52,
          hasClouds: true,
          normalScale: 1.15,
          emissiveStrength: 1.0,
          oceanSpecStrength: 1.45,
          atmoIntensity: 1.0,
          orbitSpeed: 0.016,
          spinSpeed: 0.045,
        },
        {
          radius: 55,
          distance: 1040,
          archetype: 'terra',
          seed: 2048,
          atmoColor: 0xff7e4e,
          tilt: 0.36,
          phase: 2.38,
          normalScale: 1.35,
          emissiveStrength: 1.55,
          oceanSpecStrength: 0.32,
          atmoIntensity: 0.68,
          orbitSpeed: 0.0095,
          spinSpeed: 0.036,
        },
        {
          radius: 650,
          distance: 7540,
          archetype: 'gas',
          seed: 3096,
          atmoColor: 0xebb686,
          tilt: 0.14,
          phase: 4.35,
          ringVariant: 'orpheus',
          normalScale: 0.42,
          emissiveStrength: 0.0,
          oceanSpecStrength: 0.12,
          atmoIntensity: 0.82,
          orbitSpeed: 0.0052,
          spinSpeed: 0.072,
        },
        {
          radius: 226,
          distance: 43500,
          archetype: 'ice',
          seed: 4120,
          atmoColor: 0x9cdfff,
          tilt: 0.48,
          phase: 5.55,
          ringVariant: 'glacia',
          normalScale: 1.2,
          emissiveStrength: 0.22,
          oceanSpecStrength: 0.78,
          atmoIntensity: 0.78,
          orbitSpeed: 0.0031,
          spinSpeed: 0.042,
        },
      ],
    });

    // 2. Vastly separated distant star systems — each with its own real orbiting planets!
    this.createStarSystem({
      center: new THREE.Vector3(38000, 7600, -52000),
      starRadius: 340,
      starColor: 0xa4ceff,
      planets: [
        { radius: 54, distance: 1650, archetype: 'crystal', seed: 5111, atmoColor: 0x9fd8ff, tilt: 0.18, phase: 1.1, orbitSpeed: 0.015, spinSpeed: 0.05 },
        { radius: 96, distance: 3400, archetype: 'gas', seed: 5122, atmoColor: 0xb0d0ff, tilt: 0.28, phase: 3.4, ringVariant: 'glacia', orbitSpeed: 0.007, spinSpeed: 0.07 },
        { radius: 48, distance: 5200, archetype: 'ocean', seed: 5133, atmoColor: 0x62baff, tilt: 0.12, phase: 5.2, hasClouds: true, orbitSpeed: 0.0042, spinSpeed: 0.04 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(-56000, -9800, -72000),
      starRadius: 520,
      starColor: 0xff8d52,
      hasAsteroidBelt: true,
      planets: [
        { radius: 64, distance: 2200, archetype: 'desert', seed: 6211, atmoColor: 0xffb36b, tilt: 0.3, phase: 0.4, orbitSpeed: 0.012, spinSpeed: 0.038 },
        { radius: 138, distance: 4600, archetype: 'gas', seed: 6222, atmoColor: 0xe8a878, tilt: 0.16, phase: 2.9, ringVariant: 'orpheus', orbitSpeed: 0.0055, spinSpeed: 0.068 },
        { radius: 72, distance: 7400, archetype: 'ice', seed: 6233, atmoColor: 0x8cc8ef, tilt: 0.42, phase: 4.9, orbitSpeed: 0.003, spinSpeed: 0.044 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(82000, 18000, -112000),
      starRadius: 290,
      starColor: 0xd4e8ff,
      planets: [
        { radius: 46, distance: 1500, archetype: 'crystal', seed: 7311, atmoColor: 0xb6a8ff, tilt: 0.22, phase: 1.8, orbitSpeed: 0.014, spinSpeed: 0.05 },
        { radius: 88, distance: 3150, archetype: 'verdant', seed: 7322, atmoColor: 0x6ac4ff, tilt: 0.14, phase: 4.1, hasClouds: true, orbitSpeed: 0.0068, spinSpeed: 0.042 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(-96000, 14500, -142000),
      starRadius: 430,
      starColor: 0xffe4b3,
      planets: [
        { radius: 52, distance: 1900, archetype: 'terra', seed: 8411, atmoColor: 0xf4986a, tilt: 0.25, phase: 0.9, orbitSpeed: 0.011, spinSpeed: 0.04 },
        { radius: 112, distance: 3900, archetype: 'gas', seed: 8422, atmoColor: 0xe8c096, tilt: 0.18, phase: 3.1, ringVariant: 'orpheus', orbitSpeed: 0.0058, spinSpeed: 0.064 },
        { radius: 68, distance: 6100, archetype: 'ice', seed: 8433, atmoColor: 0x9dd8ff, tilt: 0.38, phase: 5.4, ringVariant: 'glacia', orbitSpeed: 0.0034, spinSpeed: 0.045 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(132000, -26000, -172000),
      starRadius: 460,
      starColor: 0xffc184,
      planets: [
        { radius: 58, distance: 2050, archetype: 'verdant', seed: 9511, atmoColor: 0x68baff, tilt: 0.16, phase: 1.5, hasClouds: true, orbitSpeed: 0.01, spinSpeed: 0.046 },
        { radius: 124, distance: 4400, archetype: 'gas', seed: 9522, atmoColor: 0xebb686, tilt: 0.2, phase: 4.4, ringVariant: 'orpheus', orbitSpeed: 0.005, spinSpeed: 0.07 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(180000, -240000, -360000),
      starRadius: 310,
      starColor: 0x7affdd,
      hasAsteroidBelt: true,
      planets: [
        { radius: 52, distance: 1700, archetype: 'desert', seed: 10311, atmoColor: 0xffc079, tilt: 0.32, phase: 0.8, orbitSpeed: 0.013, spinSpeed: 0.043 },
        { radius: 74, distance: 3500, archetype: 'crystal', seed: 10322, atmoColor: 0x9c9bff, tilt: 0.21, phase: 2.9, ringVariant: 'glacia', orbitSpeed: 0.0062, spinSpeed: 0.052 },
        { radius: 68, distance: 5900, archetype: 'ocean', seed: 10333, atmoColor: 0x54d9ff, tilt: 0.12, phase: 4.8, hasClouds: true, orbitSpeed: 0.0038, spinSpeed: 0.039 },
      ],
    });

    this.createStarSystem({
      center: new THREE.Vector3(-126000, -18000, -76000),
      starRadius: 400,
      starColor: 0xff7458,
      planets: [
        { radius: 62, distance: 1800, archetype: 'terra', seed: 11411, atmoColor: 0xff7650, tilt: 0.29, phase: 1.2, emissiveStrength: 1.7, orbitSpeed: 0.011, spinSpeed: 0.04 },
        { radius: 54, distance: 3500, archetype: 'verdant', seed: 11422, atmoColor: 0x79e8b3, tilt: 0.18, phase: 3.3, hasClouds: true, orbitSpeed: 0.006, spinSpeed: 0.047 },
        { radius: 148, distance: 6200, archetype: 'gas', seed: 11433, atmoColor: 0xffb584, tilt: 0.14, phase: 5.1, ringVariant: 'orpheus', orbitSpeed: 0.0038, spinSpeed: 0.07 },
        { radius: 76, distance: 9600, archetype: 'crystal', seed: 11444, atmoColor: 0x99baff, tilt: 0.41, phase: 0.2, ringVariant: 'glacia', orbitSpeed: 0.0026, spinSpeed: 0.045 },
      ],
    });
  }

  // Ultra-sparse, crisp pinpoint distant star sectors using pure GLSL JWST diffraction shader
  private buildStarSectorMaterial(): void {
    this.starPointsMat = createJwstStarPointsMaterial(28.0);
    this.starPointsMat.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
    this.disposables.push(this.starPointsMat);
  }

  private createStarSector(sx: number, sy: number, sz: number): void {
    const key = `${sx}:${sy}:${sz}`;
    if (this.starSectors.has(key)) return;

    const seed = (Math.imul(sx, 73856093) ^ Math.imul(sy, 19349663) ^ Math.imul(sz, 83492791)) >>> 0;
    const rng = createRng(seed);
    const positions: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];
    const phases: number[] = [];
    const spikes: number[] = [];

    const palette = [0xa8ccff, 0xd4e6ff, 0xf6f8ff, 0xfff0d4, 0xffcc98, 0xffa676];

    for (let i = 0; i < STARS_PER_SECTOR; i++) {
      const px = sx * SECTOR_SIZE + rng() * SECTOR_SIZE;
      const py = sy * SECTOR_SIZE + rng() * SECTOR_SIZE;
      const pz = sz * SECTOR_SIZE + rng() * SECTOR_SIZE;
      if (Math.hypot(px, py, pz - SOL_CENTER.z * UNIVERSE_DISTANCE_SCALE) < STAR_EXCLUSION_DIST) continue;

      positions.push(px, py, pz);
      _color.setHex(palette[Math.floor(rng() * palette.length)]);
      colors.push(_color.r, _color.g, _color.b);
      const mag = Math.pow(rng(), 3.4);
      sizes.push((1.4 + mag * 4.2) * UNIVERSE_DISTANCE_SCALE);
      phases.push(rng());
      spikes.push(mag > 0.78 ? 0.65 + (mag - 0.78) * 1.4 : 0.0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
    geo.setAttribute('aSpike', new THREE.Float32BufferAttribute(spikes, 1));
    geo.computeBoundingSphere();

    const pts = new THREE.Points(geo, this.starPointsMat);
    this.scene.add(pts);
    this.starSectors.set(key, pts);
  }

  private updateStarSectors(force = false): void {
    const cx = Math.floor(this.player.position.x / SECTOR_SIZE);
    const cy = Math.floor(this.player.position.y / SECTOR_SIZE);
    const cz = Math.floor(this.player.position.z / SECTOR_SIZE);
    const key = `${cx}:${cy}:${cz}`;
    if (!force && key === this.sectorCenterKey) return;
    this.sectorCenterKey = key;

    const wanted = new Set<string>();
    for (let x = -SECTOR_RADIUS; x <= SECTOR_RADIUS; x++) {
      for (let y = -SECTOR_RADIUS; y <= SECTOR_RADIUS; y++) {
        for (let z = -SECTOR_RADIUS; z <= SECTOR_RADIUS; z++) {
          const sx = cx + x;
          const sy = cy + y;
          const sz = cz + z;
          const k = `${sx}:${sy}:${sz}`;
          wanted.add(k);
          this.createStarSector(sx, sy, sz);
        }
      }
    }

    for (const [k, pts] of this.starSectors) {
      if (!wanted.has(k)) {
        this.scene.remove(pts);
        pts.geometry.dispose();
        this.starSectors.delete(k);
      }
    }
  }

  public setKeyState(key: string, pressed: boolean): void {
    this.keys[key.toLowerCase()] = pressed;
  }

  private handleKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
      event.preventDefault();
    }
    this.keys[key] = true;
    if (/^[1-9]$/.test(key) && !this.paused && !event.repeat) {
      this.speedPreset = SPEED_PRESETS[Number(key) - 1];
    } else if (key === '0' && !this.paused && !event.repeat) {
      this.speedPreset = null;
    } else if (key === 'escape') {
      this.paused = !this.paused;
      this.needsPausedRender = this.paused;
      this.clock.getDelta();
      this.onPauseChange?.(this.paused);
    } else if (key === 'l' && !this.paused && !event.repeat) {
      this.explorer.landNearest(this.player.position);
    } else if (key === 'c' && !this.paused) {
      const order: CameraMode[] = ['chase', 'cinematic', 'cockpit'];
      this.cameraMode = order[(order.indexOf(this.cameraMode) + 1) % order.length];
      this.camChaseQuat.copy(this.player.quaternion);
      if (this.cameraMode === 'cockpit') this.forceCockpitRedraw = true;
    } else if (key === 'v' && !this.paused) {
      // Quick direct toggle between 1st-person cockpit and 3rd-person chase view
      this.cameraMode = this.cameraMode === 'cockpit' ? 'chase' : 'cockpit';
      this.camChaseQuat.copy(this.player.quaternion);
      if (this.cameraMode === 'cockpit') this.forceCockpitRedraw = true;
    } else if (key === 's') {
      this.speedPreset = null;
    }
  }

  private handleVisibilityChange(): void {
    this.hidden = document.hidden;
    if (this.hidden) {
      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      for (const k in this.keys) this.keys[k] = false;
    } else if (!this.disposed) {
      this.clock.getDelta();
      this.needsPausedRender = this.paused;
      this.emaFrameMs = 16.6;
      this.tick();
    }
  }

  private applyResolution(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return;

    const pr = this.computePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);

    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.max(1, Math.floor(width / 4)), Math.max(1, Math.floor(height / 4)));
    }
    if (this.filmPass) {
      this.filmPass.material.uniforms.uResolution.value.set(width * pr, height * pr);
    }
    if (this.fxaaPass) {
      this.fxaaPass.material.uniforms.resolution.value.set(1 / (width * pr), 1 / (height * pr));
    }
    this.starPointsMat.uniforms.uPixelRatio.value = pr;
    this.skyStarfield.material.uniforms.uPixelRatio.value = pr;
    this.carinaNebula.cavityStarsMat.uniforms.uPixelRatio.value = pr;
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.applyResolution();
    if (this.paused) this.needsPausedRender = true;
  }

  private updateWorld(dt: number): void {
    this.elapsed += dt;

    // Locate closest star so ship PBR hull is always lit by the actual nearest sun
    let nearestStar = this.starSystems[0];
    let nearestDistSq = this.player.position.distanceToSquared(nearestStar.center);

    for (const sys of this.starSystems) {
      const dSq = this.player.position.distanceToSquared(sys.center);
      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearestStar = sys;
      }

      sys.sunSurfaceMat.uniforms.uTime.value = this.elapsed;
      sys.coronaInnerMat.uniforms.uTime.value = this.elapsed;
      sys.coronaOuterMat.uniforms.uTime.value = this.elapsed;
      sys.sunSurface.rotation.y += dt * 0.025;
      sys.coronaInner.rotation.y -= dt * 0.011;
      sys.coronaOuter.rotation.z += dt * 0.006;

      if (sys.flareGroup) {
        sys.flareGroup.rotation.z += dt * 0.022;
        for (const fm of sys.flareMaterials) {
          fm.uniforms.uTime.value = this.elapsed;
        }
      }

      // Subtle atmospheric pulse + billboard JWST spike quad toward camera
      sys.glowSprite.material.opacity = 0.72 + Math.sin(this.elapsed * 1.1) * 0.035;
      sys.spikeQuad.quaternion.copy(this.camera.quaternion);

      // Planets orbit smoothly around their parent star
      for (const p of sys.planets) {
        p.meanAnomaly += dt * p.orbitSpeed;
        let eccentricAnomaly = p.meanAnomaly;
        for (let i = 0; i < 4; i++) {
          eccentricAnomaly -=
            (eccentricAnomaly - p.eccentricity * Math.sin(eccentricAnomaly) - p.meanAnomaly) /
            (1 - p.eccentricity * Math.cos(eccentricAnomaly));
        }
        const orbitZ =
          p.orbitDistance * Math.sqrt(1 - p.eccentricity ** 2) * Math.sin(eccentricAnomaly);
        p.planetGroup.position.set(
          p.orbitDistance * (Math.cos(eccentricAnomaly) - p.eccentricity),
          0,
          orbitZ
        );
        p.orbitPivot.rotation.y += dt * 0.000025;
        p.surfaceMesh.rotation.y += dt * p.spinSpeed;
        p.surfaceMat.uniforms.uTime.value = this.elapsed;
        if (p.cloudMesh) {
          p.cloudMesh.rotation.y += dt * (p.spinSpeed + 0.018);
          p.surfaceMat.uniforms.uCloudOffset.value =
            (p.cloudMesh.rotation.y - p.surfaceMesh.rotation.y) / (Math.PI * 2);
        }
        if (p.ringMat) {
          p.planetGroup.getWorldPosition(_worldPos);
          p.ringMat.uniforms.uPlanetPos.value.copy(_worldPos);
        }
      }

      if (sys.moonPivot) {
        sys.moonPivot.rotation.y += dt * 0.085;
      }
      for (let b = 0; b < sys.asteroidBelts.length; b++) {
        sys.asteroidBelts[b].rotation.y += dt * (b < 3 ? 0.007 : 0.0028);
      }
    }

    // Update real 3D volumetric Carina Nebula, starfield sphere & dynamic in-nebula ambient fill
    this.starPointsMat.uniforms.uTime.value = this.elapsed;
    this.skyStarfield.material.uniforms.uTime.value = this.elapsed;
    this.skyStarfield.points.position.copy(this.camera.position);
    this.deepSpace.update(dt, this.camera);
    this.carinaNebula.update(this.elapsed, this.camera.position);

    const neb = this.carinaNebula.getImmersionFactor(this.player.position);
    this.hemiFill.intensity = 0.36 + neb.density * 0.45;
    this.hemiFill.color.setRGB(
      THREE.MathUtils.lerp(0.36, 0.22 + neb.warmDust * 0.58, neb.density),
      THREE.MathUtils.lerp(0.52, 0.56 + neb.ionized * 0.26, neb.density),
      THREE.MathUtils.lerp(0.77, 0.96 - neb.warmDust * 0.44, neb.density)
    );

    // Dynamic solar key light synced to nearest star
    _shipToStar.subVectors(nearestStar.center, this.player.position).normalize();
    this.keySunLight.color.copy(nearestStar.color).lerp(_whiteTint, 0.35);
    this.keySunLight.position.copy(this.player.position).addScaledVector(_shipToStar, 500);
    this.keySunLight.target.position.copy(this.player.position);

    // Smooth spacecraft attitude controls (Arrows = pitch/yaw, Q/E = roll)
    const pitch = (this.keys.arrowup ? 1 : 0) - (this.keys.arrowdown ? 1 : 0);
    const yaw = (this.keys.arrowleft ? 1 : 0) - (this.keys.arrowright ? 1 : 0);
    const roll = (this.keys.e ? 1 : 0) - (this.keys.q ? 1 : 0);
    const turnRate = 1.25;

    this.player.rotateX(pitch * turnRate * dt);
    this.player.rotateY(yaw * turnRate * dt);
    this.player.rotateZ(roll * turnRate * dt);

    _forward.set(0, 0, -1).applyQuaternion(this.player.quaternion).normalize();
    _up.set(0, 1, 0).applyQuaternion(this.player.quaternion).normalize();
    _right.set(1, 0, 0).applyQuaternion(this.player.quaternion).normalize();
    _invPlayerQuat.copy(this.player.quaternion).invert();

    // ── REAL NEWTONIAN N-BODY GRAVITY FIELD (Stars + Orbiting Planets + Moon) ──
    _gravAcc.set(0, 0, 0);
    let dominantPull = 0;
    let dominantType: 'STAR' | 'PLANET' | 'MOON' | 'NONE' = 'NONE';
    let dominantDist = 0;
    let dominantRadius = 1;
    let blipIdx = 0;
    const isCockpit = this.cameraMode === 'cockpit';

    const applyBodyGravity = (
      bx: number,
      by: number,
      bz: number,
      radius: number,
      mass: number,
      kind: 'STAR' | 'PLANET' | 'MOON',
      blipColor: string
    ) => {
      _toBody.set(
        bx - this.player.position.x,
        by - this.player.position.y,
        bz - this.player.position.z
      );
      const distSq = _toBody.lengthSq();
      const dist = Math.sqrt(distSq);

      // Softened inverse-square gravity pull (no singularity inside core)
      const soft = radius * 0.45;
      let accMag = mass / (distSq + soft * soft);
      if (accMag > GRAV_ACC_CAP) accMag = GRAV_ACC_CAP;

      if (dist > 0.001) {
        const invD = 1 / dist;
        _gravAcc.x += _toBody.x * invD * accMag;
        _gravAcc.y += _toBody.y * invD * accMag;
        _gravAcc.z += _toBody.z * invD * accMag;

        if (accMag > dominantPull) {
          dominantPull = accMag;
          dominantType = kind;
          dominantDist = Math.max(0, dist - radius);
          dominantRadius = radius;
        }

        // Safe solid-surface / corona repulsion so ship never clips inside planets or stars
        const minSafe = radius * 1.12;
        if (dist < minSafe) {
          const nx = -_toBody.x * invD;
          const ny = -_toBody.y * invD;
          const nz = -_toBody.z * invD;
          this.player.position.set(bx + nx * minSafe, by + ny * minSafe, bz + nz * minSafe);
          const radialVel = this.velocity.x * nx + this.velocity.y * ny + this.velocity.z * nz;
          if (radialVel < 0) {
            this.velocity.x -= nx * radialVel * 1.25;
            this.velocity.y -= ny * radialVel * 1.25;
            this.velocity.z -= nz * radialVel * 1.25;
          }
        }

        // Populate zero-GC radar blip buffer only when in cockpit mode
        if (isCockpit && blipIdx < this.radarBlips.length) {
          const addBlip = kind === 'STAR' || dist < 16000 * UNIVERSE_DISTANCE_SCALE;
          if (addBlip) {
            _localDir.set(_toBody.x * invD, _toBody.y * invD, _toBody.z * invD).applyQuaternion(_invPlayerQuat);
            const bl = this.radarBlips[blipIdx++];
            bl.dx = _localDir.x;
            bl.dy = _localDir.y;
            bl.dz = _localDir.z;
            bl.dist = dist;
            bl.kind = kind === 'STAR' ? 'star' : kind === 'MOON' ? 'moon' : 'planet';
            bl.color = blipColor;
          }
        }
      }
    };

    for (let s = 0; s < this.starSystems.length; s++) {
      const sys = this.starSystems[s];
      applyBodyGravity(
        sys.center.x,
        sys.center.y,
        sys.center.z,
        sys.starRadius,
        sys.starMass,
        'STAR',
        '#ffca78'
      );

      for (let p = 0; p < sys.planets.length; p++) {
        const pl = sys.planets[p];
        pl.planetGroup.getWorldPosition(_worldPos);
        applyBodyGravity(
          _worldPos.x,
          _worldPos.y,
          _worldPos.z,
          pl.radius,
          pl.mass,
          'PLANET',
          '#5ee8ff'
        );
      }

      if (sys.moonMesh && sys.moonRadius && sys.moonMass) {
        sys.moonMesh.getWorldPosition(_worldPos);
        applyBodyGravity(
          _worldPos.x,
          _worldPos.y,
          _worldPos.z,
          sys.moonRadius,
          sys.moonMass,
          'MOON',
          '#c8d8e8'
        );
      }
    }

    // Hero stars inside the Carina Nebula also exert real gravitational pull & appear on radar!
    for (let h = 0; h < this.carinaNebula.heroStars.length; h++) {
      const hs = this.carinaNebula.heroStars[h];
      applyBodyGravity(
        hs.position.x,
        hs.position.y,
        hs.position.z,
        hs.radius,
        hs.mass,
        'STAR',
        '#c2e2ff'
      );
    }

    // Add Carina Nebula core reference marker to cockpit radar
    if (isCockpit && blipIdx < this.radarBlips.length) {
      _toBody.subVectors(NEBULA_CENTER, this.player.position);
      const nd = _toBody.length() || 1;
      _localDir.copy(_toBody).multiplyScalar(1 / nd).applyQuaternion(_invPlayerQuat);
      const bl = this.radarBlips[blipIdx++];
      bl.dx = _localDir.x;
      bl.dy = _localDir.y;
      bl.dz = _localDir.z;
      bl.dist = nd;
      bl.kind = 'nebula';
      bl.color = '#ffa25a';
    }

    // ── GRAVITY HEADING ALIGNMENT (camera & ship naturally look toward pull, counter-steerable with arrow keys!) ──
    this.deepSpace.applyGravity(this.player.position, this.velocity, _gravAcc);
    this.deepSpace.warp(dt, this.player, Boolean(this.keys.j), dominantPull > 0 ? dominantDist : Infinity);
    const gravPull = _gravAcc.length();
    const gravGs = gravPull / 9.81;
    if (gravPull > 0.25) {
      _gravDir.copy(_gravAcc).multiplyScalar(1 / gravPull);
      const isCounterSteering = pitch !== 0 || yaw !== 0;
      const baseRate = Math.max(0.14, Math.min(1.0, gravPull / 38.0) * 1.15);
      // Player arrow keys cleanly overcome gravity torque while still feeling the heavy pull
      const alignRate = isCounterSteering ? baseRate * 0.18 : baseRate;
      _alignQuat.setFromUnitVectors(_forward, _gravDir);
      _targetGravQuat.copy(_alignQuat).multiply(this.player.quaternion);
      this.player.quaternion.slerp(_targetGravQuat, 1 - Math.exp(-alignRate * dt));

      _forward.set(0, 0, -1).applyQuaternion(this.player.quaternion).normalize();
      _up.set(0, 1, 0).applyQuaternion(this.player.quaternion).normalize();
      _right.set(1, 0, 0).applyQuaternion(this.player.quaternion).normalize();
      _invPlayerQuat.copy(this.player.quaternion).invert();
    }

    // ── REAL 3D VELOCITY INTEGRATION (Thrust + Gravity + Gentle Retrograde Assist) ──
    _prevVel.copy(this.velocity);
    const boosting = Boolean(this.keys.w && this.keys.shift);
    const thrusting = Boolean(this.keys.w);
    const braking = Boolean(this.keys.s);

    // Apply gravitational acceleration continuously
    this.velocity.addScaledVector(_gravAcc, dt);

    if (this.speedPreset !== null && !braking) {
      const presetForwardSpeed = this.velocity.dot(_forward);
      const nextForwardSpeed = THREE.MathUtils.damp(
        presetForwardSpeed,
        this.speedPreset,
        2.8,
        dt
      );
      _lateralVel.copy(this.velocity).addScaledVector(_forward, -presetForwardSpeed);
      _lateralVel.multiplyScalar(1 - Math.min(1, dt * 2.4));
      this.velocity.copy(_forward).multiplyScalar(nextForwardSpeed).add(_lateralVel);
    } else if (boosting) {
      _thrustVec.copy(_forward).multiplyScalar(2550 * dt);
      this.velocity.add(_thrustVec);
      // Gentle lateral inertial assist while boosting so ship tracks tightly
      const fwdSpd = this.velocity.dot(_forward);
      _lateralVel.copy(this.velocity).addScaledVector(_forward, -fwdSpd);
      _lateralVel.multiplyScalar(1 - Math.min(1, dt * 1.45));
      this.velocity.copy(_forward).multiplyScalar(fwdSpd).add(_lateralVel);
    } else if (thrusting) {
      const fwdSpd = this.velocity.dot(_forward);
      const thrustMag = fwdSpd < CRUISE_SPEED ? 860 : 120;
      _thrustVec.copy(_forward).multiplyScalar(thrustMag * dt);
      this.velocity.add(_thrustVec);
      const newFwd = this.velocity.dot(_forward);
      _lateralVel.copy(this.velocity).addScaledVector(_forward, -newFwd);
      _lateralVel.multiplyScalar(1 - Math.min(1, dt * 1.1));
      this.velocity.copy(_forward).multiplyScalar(newFwd).add(_lateralVel);
    } else if (braking) {
      // Active retrograde thruster brake smoothly kills velocity vector
      const spdNow = this.velocity.length();
      if (spdNow > 0.01) {
        const drop = Math.min(spdNow, 1550 * dt);
        this.velocity.multiplyScalar((spdNow - drop) / spdNow);
      }
    } else {
      // Very subtle deep-space stabilizer so drifting stays smooth & controllable without erasing gravity curves
      const spdNow = this.velocity.length();
      if (spdNow > 160) {
        const damped = THREE.MathUtils.damp(spdNow, 160, 0.08, dt);
        this.velocity.multiplyScalar(damped / spdNow);
      }
    }

    // Enforce max velocity ceiling
    this.speed = this.velocity.length();
    const approachLimit = dominantPull > 0
      ? MAX_SPEED * THREE.MathUtils.clamp(dominantDist / Math.max(1, dominantRadius * 8), 0.035, 1)
      : MAX_SPEED;
    if (this.speed > approachLimit) {
      const blend = Math.min(1, dt * 1.8);
      this.velocity.multiplyScalar(1 - (1 - approachLimit / this.speed) * blend);
      this.speed = this.velocity.length();
    }
    if (this.speed > MAX_SPEED) {
      this.velocity.multiplyScalar(MAX_SPEED / this.speed);
      this.speed = MAX_SPEED;
    }

    // Felt G-load (instantaneous acceleration magnitude / 9.81 m/s²)
    if (dt > 0.0005) {
      const ax = (this.velocity.x - _prevVel.x) / dt;
      const ay = (this.velocity.y - _prevVel.y) / dt;
      const az = (this.velocity.z - _prevVel.z) / dt;
      const instG = Math.hypot(ax, ay, az) / 9.81;
      this.gLoad = THREE.MathUtils.damp(this.gLoad, instG, 6.0, dt);
    }

    _move.copy(this.velocity).multiplyScalar(dt);
    this.player.position.add(_move);
    this.updateStarSectors();

    // Responsive ship banking & engine plume shader response
    const thrust01 = boosting ? 1.0 : thrusting ? 0.72 : Math.min(0.45, this.speed / 2200);
    this.ship.group.rotation.z = THREE.MathUtils.damp(this.ship.group.rotation.z, -yaw * 0.26, 5.2, dt);
    this.ship.group.rotation.x = THREE.MathUtils.damp(this.ship.group.rotation.x, pitch * 0.09, 5.2, dt);
    this.ship.group.visible = !isCockpit;
    this.cockpit.group.visible = isCockpit;
    this.ship.update(this.elapsed, Math.max(thrust01, Math.min(1, this.speed / 1400)), boosting);

    // Feed live 3D cockpit instruments when in first-person view
    if (isCockpit) {
      const ct = this.cockpitTelemetry;
      ct.elapsed = this.elapsed;
      ct.speed = this.speed;
      ct.forwardSpeed = this.velocity.dot(_forward);
      _lateralVel.copy(this.velocity).addScaledVector(_forward, -ct.forwardSpeed);
      ct.driftSpeed = _lateralVel.length();
      ct.thrust01 = thrust01;
      ct.isBoosting = boosting;
      ct.isBraking = braking;
      ct.gravityPull = gravPull;
      ct.gravityGs = gravGs;
      if (gravPull > 0.01) {
        _localDir.copy(_gravAcc).multiplyScalar(1 / gravPull).applyQuaternion(_invPlayerQuat);
        ct.gravityDirLocalX = _localDir.x;
        ct.gravityDirLocalY = _localDir.y;
        ct.gravityDirLocalZ = _localDir.z;
      } else {
        ct.gravityDirLocalX = 0;
        ct.gravityDirLocalY = 0;
        ct.gravityDirLocalZ = -1;
      }
      if (this.speed > 1) {
        _localDir.copy(this.velocity).multiplyScalar(1 / this.speed).applyQuaternion(_invPlayerQuat);
        ct.progradeLocalX = _localDir.x;
        ct.progradeLocalY = _localDir.y;
        ct.progradeLocalZ = _localDir.z;
      } else {
        ct.progradeLocalX = 0;
        ct.progradeLocalY = 0;
        ct.progradeLocalZ = -1;
      }
      ct.gLoad = this.gLoad;
      ct.pitchRad = Math.asin(Math.max(-1, Math.min(1, _forward.y)));
      ct.rollRad = Math.atan2(_right.y, _up.y);
      ct.headingDeg = (Math.atan2(_forward.x, -_forward.z) * 180) / Math.PI;
      if (ct.headingDeg < 0) ct.headingDeg += 360;
      ct.pitchInput = pitch;
      ct.yawInput = yaw;
      ct.rollInput = roll;
      ct.dominantType = dominantType;
      ct.dominantDist = dominantDist;
      ct.dominantRadius = dominantRadius;
      ct.inNebula = neb.density;
      ct.blipCount = blipIdx;

      this.cockpit.update(ct, dt, this.forceCockpitRedraw);
      this.forceCockpitRedraw = false;
    }

    // Camera choreography: locked directly onto player.position (ZERO lag under heavy gravity pulls or hyper-thrust!)
    if (this.cameraMode === 'chase') {
      this.camChaseQuat.slerp(this.player.quaternion, 1 - Math.exp(-9.0 * dt));
      _camOffset.set(0, 3.8, 16.5).applyQuaternion(this.camChaseQuat);
      this.camera.position.copy(this.player.position).add(_camOffset);
      _lookTarget.copy(this.player.position).addScaledVector(_forward, 12);
      _up.set(0, 1, 0).applyQuaternion(this.camChaseQuat);
      this.camera.up.copy(_up);
      this.camera.lookAt(_lookTarget);
    } else if (this.cameraMode === 'cinematic') {
      this.camChaseQuat.slerp(this.player.quaternion, 1 - Math.exp(-5.5 * dt));
      _camOffset.set(8.2, 4.8, 20.0).applyQuaternion(this.camChaseQuat);
      this.camera.position.copy(this.player.position).add(_camOffset);
      _lookTarget.copy(this.player.position).addScaledVector(_forward, 14);
      _up.set(0, 1, 0).applyQuaternion(this.camChaseQuat);
      this.camera.up.copy(_up);
      this.camera.lookAt(_lookTarget);
    } else {
      // First-person cockpit eye aligned cleanly inside sculpted canopy frame
      const shakeAmt = (boosting ? 0.008 : 0) + Math.min(0.014, Math.max(0, (gravGs - 3) * 0.0012));
      const sx = shakeAmt > 0 ? Math.sin(this.elapsed * 47.0) * shakeAmt : 0;
      const sy = shakeAmt > 0 ? Math.cos(this.elapsed * 53.0) * shakeAmt : 0;
      _camOffset.set(sx, 0.56 + sy, -1.65).applyQuaternion(this.player.quaternion);
      this.camera.position.copy(this.player.position).add(_camOffset);
      this.camera.quaternion.copy(this.player.quaternion);
      this.camera.up.copy(_up);
    }

    const baseFov = isCockpit ? 74 : 62;
    const targetFov = baseFov + Math.min(16, (this.speed / MAX_SPEED) * 16) + (boosting ? 3 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 4.2, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed || this.hidden) return;

    try {
      const rawDelta = this.clock.getDelta();
      const dt = Math.min(rawDelta, 0.05);

      if (!this.contextLost) {
        const shouldDraw = !this.paused || this.needsPausedRender;

        if (this.explorer.active) {
          if (!this.paused) this.explorer.render(dt);
        } else if (!this.paused) {
          this.updateWorld(dt);

          // Gentle hysteresis-based Dynamic Resolution Scaling (GPU only, zero UI)
          if (!this.isSoftwareGl && rawDelta > 0 && rawDelta < 0.25) {
            const frameMs = rawDelta * 1000;
            this.emaFrameMs = this.emaFrameMs * 0.92 + frameMs * 0.08;
            this.drsCooldown -= rawDelta;
            if (this.drsCooldown <= 0) {
              let nextScale = this.renderScale;
              let nextSteps = this.carinaNebula.volumeMat.uniforms.uSteps.value;
              if (this.emaFrameMs > 23.0) {
                if (this.renderScale > 0.9) nextScale = 0.85;
                else if (this.renderScale > 0.78) nextScale = 0.72;
                nextSteps = Math.max(14, nextSteps - 2);
              } else if (this.emaFrameMs < 13.5) {
                if (this.renderScale < 0.8) nextScale = 0.85;
                else if (this.renderScale < 0.95) nextScale = 1.0;
                nextSteps = Math.min(22, nextSteps + 2);
              }
              if (nextScale !== this.renderScale) {
                this.renderScale = nextScale;
                this.applyResolution();
                this.drsCooldown = 1.2;
              }
              if (nextSteps !== this.carinaNebula.volumeMat.uniforms.uSteps.value) {
                this.carinaNebula.volumeMat.uniforms.uSteps.value = nextSteps;
                this.drsCooldown = Math.max(this.drsCooldown, 0.9);
              }
            }
          }
        }

        if (shouldDraw && !this.explorer.active) {
          if (this.composer && !this.isSoftwareGl) {
            this.composer.render();
          } else {
            this.renderer.render(this.scene, this.camera);
          }
          this.needsPausedRender = false;
        }
      }
    } catch (err) {
      this.onError(err instanceof Error ? err.message : String(err));
      return;
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.boundContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.boundContextRestored);

    this.explorer.dispose();
    this.deepSpace.dispose();
    this.ship.dispose();
    this.cockpit.dispose();
    this.skyStarfield.dispose();
    this.carinaNebula.dispose();
    for (const [, pts] of this.starSectors) {
      pts.geometry.dispose();
    }
    this.starSectors.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
    if (this.composer) {
      this.composer.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
