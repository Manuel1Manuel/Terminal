import * as THREE from 'three';
import { UNIVERSE_DISTANCE_SCALE } from './types';

/**
 * Real-time 3D Volumetric Carina Nebula — NGC 3324 ("Cosmic Cliffs")
 *
 * Astrophysically grounded emission & extinction model (no baked images / no PNGs):
 * - Ionized Atomic Hydrogen (Paα / F187N): hot cyan/sapphire-blue plasma streaming
 *   away from the intense UV radiation of young massive O/B stars above the cavity.
 * - Polycyclic Aromatic Hydrocarbons (PAHs / F335M): cream-gold luminous emission
 *   tracing the thin photo-dissociation region (PDR) rim where UV slams into cold gas.
 * - Warm Silicate & Carbon Dust Continuum (F444W): ochre, amber & burnt-copper
 *   volume scattering computed via directional Beer-Lambert self-shadowing.
 * - Shocked Molecular Hydrogen (H₂ / F470N): deep rust/crimson-sienna filaments
 *   and dense cold dark dust pillars extinguishing starlight behind them.
 *
 * Monumental physical scale (~16 ly wide × ~7 ly tall cliffs proportions):
 * Centered far downrange at (0, -4000, -108000) so reaching the outer ionized shell
 * and plunging into the glowing mountain ridges takes genuine sustained flight time.
 */

export const NEBULA_CENTER = new THREE.Vector3(0, -4000, -108000).multiplyScalar(UNIVERSE_DISTANCE_SCALE);
export const NEBULA_HALF_SIZE = new THREE.Vector3(145000, 74000, 58000).multiplyScalar(UNIVERSE_DISTANCE_SCALE);

export interface HeroStarEntry {
  position: THREE.Vector3;
  radius: number;
  mass: number;
}

export interface VolumetricNebulaRig {
  group: THREE.Group;
  volumeMesh: THREE.Mesh;
  volumeMat: THREE.ShaderMaterial;
  cavityStars: THREE.Points;
  cavityStarsMat: THREE.ShaderMaterial;
  heroStars: HeroStarEntry[];
  update: (elapsed: number, cameraPos: THREE.Vector3) => void;
  getImmersionFactor: (worldPos: THREE.Vector3) => {
    density: number;
    ionized: number;
    warmDust: number;
  };
  dispose: () => void;
}

function hashSeed(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Procedural 3D JWST star shader (zero textures/PNGs): Airy core + razor-thin 6-point hexagonal diffraction spikes
export function createJwstStarPointsMaterial(maxPointSize = 36.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uMaxSize: { value: maxPointSize },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float aSize;
      attribute vec3 aColor;
      attribute float aPhase;
      attribute float aSpike;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uMaxSize;
      varying vec3 vColor;
      varying float vSpike;
      varying float vTwinkle;

      void main() {
        vColor = aColor;
        vSpike = aSpike;
        vTwinkle = 0.92 + 0.08 * sin(uTime * (0.8 + aPhase * 0.6) + aPhase * 6.2831);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(1.0, -mvPosition.z);
        float px = aSize * uPixelRatio * (1.0 + aSpike * 2.2);
        // Subtle gentle scale boost only as you approach real 3D embedded stars
        float atten = clamp(95000.0 / dist, 0.72, 2.2);
        gl_PointSize = clamp(px * (aSpike > 0.35 ? atten : 1.0), 1.35, uMaxSize * uPixelRatio);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vColor;
      varying float vSpike;
      varying float vTwinkle;

      void main() {
        vec2 c = (gl_PointCoord - 0.5) * 2.0;
        float d = length(c);
        if (d > 1.0) discard;

        // Sharp Airy core + soft inverse-square optical scatter halo
        float core = exp(-d * d * mix(22.0, 72.0, vSpike));
        float halo = exp(-d * mix(3.4, 6.2, vSpike)) * mix(0.28, 0.42, vSpike);

        float spikes = 0.0;
        if (vSpike > 0.2) {
          // Authentic JWST primary mirror hexagonal 6-point diffraction needles (vertical + ±60°)
          float sLenY = pow(max(0.0, 1.0 - abs(c.y)), 2.2);
          float r1 = exp(-abs(c.x) * 58.0) * sLenY;

          vec2 rotA = vec2(c.x * 0.5 - c.y * 0.866025, c.x * 0.866025 + c.y * 0.5);
          vec2 rotB = vec2(c.x * 0.5 + c.y * 0.866025, -c.x * 0.866025 + c.y * 0.5);
          float r2 = exp(-abs(rotA.x) * 60.0) * pow(max(0.0, 1.0 - abs(rotA.y)), 2.4);
          float r3 = exp(-abs(rotB.x) * 60.0) * pow(max(0.0, 1.0 - abs(rotB.y)), 2.4);

          // Secondary mirror horizontal strut faint spike
          float rH = exp(-abs(c.y) * 76.0) * pow(max(0.0, 1.0 - abs(c.x)), 3.2) * 0.34;
          spikes = (r1 + r2 * 0.92 + r3 * 0.92 + rH) * vSpike * 0.92;
        }

        float alpha = clamp((core + halo + spikes) * vTwinkle, 0.0, 1.0);
        vec3 col = mix(vColor, vec3(1.0, 0.99, 0.97), clamp(core * 0.85 + spikes * 0.28, 0.0, 1.0));
        gl_FragColor = vec4(col * (1.0 + core * 0.45), alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

// Pure procedural 3D JWST celestial background sphere shader (zero PNG skybox!)
export function createDeepStarfieldSphere(pixelRatio: number): {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  dispose: () => void;
} {
  const count = 12000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const spikes = new Float32Array(count);

  const palette = [
    new THREE.Color(0x9fc8ff), // O/B blue-white
    new THREE.Color(0xcde2ff), // A white-blue
    new THREE.Color(0xf6f8ff), // F pure white
    new THREE.Color(0xfff1d6), // G solar cream
    new THREE.Color(0xffcfa0), // K warm gold
    new THREE.Color(0xffad82), // M amber-red
  ];

  const radius = 900000 * UNIVERSE_DISTANCE_SCALE;
  for (let i = 0; i < count; i++) {
    const u = hashSeed(i * 3.1 + 1.0);
    const v = hashSeed(i * 7.3 + 2.0);
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);

    // Slight natural concentration along an oblique galactic plane
    let px = Math.sin(phi) * Math.cos(theta);
    let py = Math.cos(phi);
    let pz = Math.sin(phi) * Math.sin(theta);

    // Mild galactic tilt bias so sky feels astronomical rather than uniform grid noise
    if (i < count * 0.25) {
      py *= 0.32;
      const tilt = 0.42;
      const ty = py * Math.cos(tilt) - px * Math.sin(tilt);
      const tx = py * Math.sin(tilt) + px * Math.cos(tilt);
      px = tx;
      py = ty;
      const inv = 1 / Math.hypot(px, py, pz);
      px *= inv;
      py *= inv;
      pz *= inv;
    }

    positions[i * 3] = px * radius;
    positions[i * 3 + 1] = py * radius;
    positions[i * 3 + 2] = pz * radius;

    const cPick = hashSeed(i * 11.7 + 4.0);
    const col = palette[Math.floor(cPick * palette.length)];
    const mag = Math.pow(hashSeed(i * 19.3 + 9.0), 5.6);
    const lum = 0.32 + mag * 1.15;

    colors[i * 3] = Math.min(1.0, col.r * lum);
    colors[i * 3 + 1] = Math.min(1.0, col.g * lum);
    colors[i * 3 + 2] = Math.min(1.0, col.b * lum);

    const isHero = mag > 0.92;
    sizes[i] = isHero ? 4.4 + mag * 4.0 : 1.05 + mag * 2.6;
    phases[i] = hashSeed(i * 23.1 + 5.0);
    spikes[i] = isHero ? 0.55 + (mag - 0.92) * 5.0 : 0.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSpike', new THREE.BufferAttribute(spikes, 1));
  geo.computeBoundingSphere();

  const material = createJwstStarPointsMaterial(32.0);
  material.uniforms.uPixelRatio.value = pixelRatio;
  // Background celestial sphere stays strictly behind planets/nebula
  material.depthTest = true;
  material.depthWrite = false;

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  points.renderOrder = -10;

  return {
    points,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}

// Helper for JS ridge estimation matching GLSL Cosmic Cliffs curve (for ambient immersion lighting)
function evalRidgeHeight(nx: number): number {
  return (
    -0.05 +
    0.26 * Math.exp(-Math.pow((nx + 0.52) / 0.34, 2)) +
    0.22 * Math.exp(-Math.pow((nx - 0.62) / 0.42, 2)) -
    0.16 * Math.exp(-Math.pow((nx - 0.02) / 0.30, 2)) +
    0.09 * Math.sin(nx * 5.4 + 0.8) +
    0.05 * Math.cos(nx * 10.2 - 0.6)
  );
}

export function createVolumetricCarinaNebula(
  isSoftwareGl: boolean,
  pixelRatio: number
): VolumetricNebulaRig {
  const group = new THREE.Group();
  group.position.copy(NEBULA_CENTER);

  const boxGeo = new THREE.BoxGeometry(
    NEBULA_HALF_SIZE.x * 2,
    NEBULA_HALF_SIZE.y * 2,
    NEBULA_HALF_SIZE.z * 2
  );

  const steps = isSoftwareGl ? 10 : 22;

  const volumeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBoxCenter: { value: NEBULA_CENTER.clone() },
      uBoxHalf: { value: NEBULA_HALF_SIZE.clone() },
      uSteps: { value: steps },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>

      uniform float uTime;
      uniform vec3 uBoxCenter;
      uniform vec3 uBoxHalf;
      uniform float uSteps;

      varying vec3 vWorldPos;

      // Fast smooth 3D value noise (zero texture lookups, pure math)
      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(hash31(i + vec3(0, 0, 0)), hash31(i + vec3(1, 0, 0)), f.x),
            mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x),
            f.y
          ),
          mix(
            mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
            mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x),
            f.y
          ),
          f.z
        );
      }

      // Fast rotated 3-octave fBm (cuts ALU work ~40% vs 4-octave while keeping organic fluid gas)
      float fbm3Fast(vec3 p) {
        float v = 0.54 * noise3(p);
        p = mat3(0.80, -0.60, 0.00, 0.48, 0.64, 0.60, 0.36, 0.48, -0.80) * p * 2.04 + vec3(13.7, -9.2, 5.1);
        v += 0.30 * noise3(p);
        p = mat3(0.80, -0.60, 0.00, 0.48, 0.64, 0.60, 0.36, 0.48, -0.80) * p * 2.04 + vec3(13.7, -9.2, 5.1);
        v += 0.16 * noise3(p);
        return v;
      }

      // Fast 2-octave billow cumulus noise
      float billow2Fast(vec3 p) {
        float n1 = 1.0 - abs(noise3(p) * 2.0 - 1.0);
        p = mat3(0.76, 0.64, 0.0, -0.64, 0.76, 0.0, 0.0, 0.0, 1.0) * p * 2.08 + vec3(7.3, 11.1, -6.4);
        float n2 = 1.0 - abs(noise3(p) * 2.0 - 1.0);
        return n1 * n1 * 0.66 + n2 * n2 * 0.34;
      }

      // Interleaved Gradient Noise for band-free volumetric ray start jitter
      float ign(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }

      // Analytic Ray-AABB intersection
      vec2 intersectBox(vec3 ro, vec3 rd, vec3 halfSize) {
        vec3 invD = 1.0 / (rd + vec3(1e-7));
        vec3 t0 = (-halfSize - ro) * invD;
        vec3 t1 = (halfSize - ro) * invD;
        vec3 tMin = min(t0, t1);
        vec3 tMax = max(t0, t1);
        float tNear = max(max(tMin.x, tMin.y), tMin.z);
        float tFar = min(min(tMax.x, tMax.y), tMax.z);
        return vec2(max(tNear, 0.0), tFar);
      }

      // Real 3D Carina / NGC 3324 sculpted cavity wall crest curve (normalized local coords [-1..1])
      float ridgeProfile(float nx, float nz) {
        float lx = (nx + 0.54) / 0.30;
        float rx = (nx - 0.66) / 0.42;
        float cx = (nx - 0.02) / 0.32;
        float px = (nx + 0.12) / 0.12;
        float leftPeak = 0.28 * exp(-(lx * lx));
        float rightRamp = 0.32 * exp(-(rx * rx));
        float centerSaddle = -0.14 * exp(-(cx * cx));
        float subPillar = 0.14 * exp(-(px * px));
        float ruggedness = (noise3(vec3(nx * 19.0, nz * 13.0, nx * 8.0 + nz * 5.0)) - 0.5) * 0.13
          + (noise3(vec3(nx * 47.0, nz * 31.0, nx * 17.0 - nz * 11.0)) - 0.5) * 0.055;
        float pillars = 0.19 * exp(-pow((nx + 0.39 + 0.035 * sin(nz * 7.0)) / 0.043, 2.0))
          + 0.16 * exp(-pow((nx - 0.22 + 0.028 * sin(nz * 9.0 + 1.4)) / 0.036, 2.0))
          + 0.22 * exp(-pow((nx - 0.56 + 0.04 * sin(nz * 6.0 + 2.1)) / 0.052, 2.0));
        float bowCurve = -0.16 * nz * nz;
        return -0.06 + leftPeak + rightRamp + centerSaddle + subPillar + pillars + bowCurve
          + 0.075 * sin(nx * 5.2 + 0.9) + 0.045 * cos(nx * 10.1 - 0.5 + nz * 2.2) + ruggedness;
      }

      // Ultra-lightweight Beer-Lambert shadow density tap (2 noise ops instead of 12!)
      float shadowDensity(vec3 q, vec3 driftVec) {
        float ridgeY = ridgeProfile(q.x, q.z);
        float zCenter = -0.12 + 0.22 * sin(q.x * 2.3 + 0.4) - 0.20 * q.x * q.x;
        float wz = (q.z - zCenter) / 0.52;
        float wall = exp(-(wz * wz));
        if (wall < 0.05) return 0.0;
        vec3 nPos = vec3(q.x * 2.9, q.y * 2.4, q.z * 2.5) + driftVec;
        float n = noise3(nPos * 1.45) * 0.65 + noise3(nPos * 3.1 + vec3(2.4, -1.7, 3.1)) * 0.35;
        float hs = q.y - (ridgeY + (n - 0.48) * 0.34);
        return smoothstep(0.14, -0.14, hs) * wall * smoothstep(0.24, 0.72, n);
      }

      void main() {
        vec3 ro = cameraPosition - uBoxCenter;
        vec3 rd = normalize(vWorldPos - cameraPosition);

        vec2 hit = intersectBox(ro, rd, uBoxHalf);
        if (hit.x >= hit.y) discard;

        float tStart = hit.x;
        // Cap glancing diagonal ray length so step size stays tight & free of concentric bands
        float tEnd = min(hit.y, tStart + 185000.0);
        float rayLen = max(1.0, tEnd - tStart);
        float stepCount = uSteps;
        float ds = rayLen / stepCount;

        // Jitter eliminates ray-march shell slicing cleanly
        float jitter = ign(gl_FragCoord.xy + vec2(0.37, 0.71));
        float t = tStart + ds * jitter;

        // Hoist all loop invariants once per pixel
        vec3 invBoxHalf = 1.0 / uBoxHalf;
        vec3 uvLightDir = normalize(vec3(-0.12, 0.90, 0.42));
        vec3 shadowOffset = uvLightDir * 18500.0 * invBoxHalf;
        float forwardScatter = pow(max(dot(rd, uvLightDir), 0.0), 4.0) * 0.25;
        vec3 driftVec = vec3(uTime * 0.0009, uTime * 0.00048, 0.0);
        float normStep = ds * (0.5 * invBoxHalf.z);

        // Deep calibrated JWST NIRCam emission palette (high contrast, zero white washout!)
        vec3 colIonBlue = vec3(0.025, 0.16, 0.58);     // Paα / F187N deep sapphire-cobalt
        vec3 colIonCyan = vec3(0.08, 0.36, 0.74);      // Hot ionized mist edge
        vec3 colPahGold = vec3(0.95, 0.62, 0.26);      // PAHs / F335M luminous gold-amber rim
        vec3 colDustWarm = vec3(0.68, 0.26, 0.09);     // F444W rich copper/ochre
        vec3 colDustHot = vec3(0.92, 0.48, 0.18);      // Sunlit dust ledges
        vec3 colH2Rust = vec3(0.18, 0.04, 0.02);       // F470N shocked H2 deep dark sienna
        vec3 colValleyMist = vec3(0.10, 0.16, 0.30);   // Deep backlit bluish cavity vapor

        vec3 accum = vec3(0.0);
        float trans = 1.0;

        for (int i = 0; i < 24; i++) {
          if (float(i) >= stepCount || trans < 0.04) break;

          vec3 p = ro + rd * t;
          vec3 q = p * invBoxHalf;

          // Analytic empty-space skip BEFORE calling any expensive 3D noise!
          vec3 boxEdge = smoothstep(1.0, 0.68, abs(q));
          float bound = boxEdge.x * boxEdge.y * boxEdge.z;
          if (bound > 0.008) {
            float ridgeY = ridgeProfile(q.x, q.z);
            float zCenter = -0.12 + 0.22 * sin(q.x * 2.3 + 0.4) - 0.20 * q.x * q.x;
            float wz = (q.z - zCenter) / (0.48 + 0.18 * (1.0 - smoothstep(-0.2, 0.6, q.y)));
            float wallThickness = exp(-(wz * wz));
            float ionZ = (q.z - 0.06) / 0.78;
            float ionEnv = exp(-(ionZ * ionZ));

            // Only evaluate 3D noise if inside dust wall OR glowing ionized cavity envelope
            if (wallThickness > 0.025 || (ionEnv > 0.05 && q.y > ridgeY - 0.36 && q.y < ridgeY + 0.65)) {
              float camFade = smoothstep(0.0, 2600.0, t);

              vec3 nPos = vec3(q.x * 2.9, q.y * 2.4, q.z * 2.5) + driftVec;
              float warp = fbm3Fast(nPos * 0.95) - 0.5;
              vec3 qWarp = nPos + vec3(warp * 0.95, warp * 0.72, -warp * 0.65);

              float puffs = billow2Fast(qWarp * 1.45);
              float wisps = noise3(qWarp * 1.9 + vec3(2.4, -1.7, 3.1)) * 0.65 + noise3(qWarp * 3.9 - vec3(1.1, 2.2, 0.7)) * 0.35;
              float cloud = puffs * 0.58 + wisps * 0.42;

              float heightSigned = q.y - (ridgeY + (cloud - 0.48) * 0.46);

              // 1. Dense cold molecular dust & H2 cloud (F444W / F470N)
              float dust = smoothstep(0.18, -0.12, heightSigned) * wallThickness * smoothstep(0.22, 0.7, cloud) * bound;
              float voidPocket = smoothstep(-0.08, -0.68, q.y) * smoothstep(-0.1, -0.78, q.x) * smoothstep(0.62, 0.24, wisps);
              dust *= (1.0 - voidPocket * 0.72);

              // 2. Thin glowing PAH photo-dissociation rim (F335M)
              float rimD = (heightSigned - 0.01) / 0.085;
              float pdr = exp(-(rimD * rimD)) * wallThickness * smoothstep(0.2, 0.66, cloud) * bound;

              // 3. Hot ionized hydrogen cavity gas (Paα / F187N)
              float cavityDist = max(0.0, heightSigned + 0.10);
              float ion = exp(-cavityDist * cavityDist * 4.1)
                * smoothstep(-0.18, 0.48, q.y + 0.32)
                * ionEnv
                * (0.38 + 0.85 * smoothstep(0.24, 0.82, wisps))
                * bound;

              if (dust + pdr + ion > 0.005) {
                float directUv = 1.0;
                if (dust > 0.03) {
                  float occ = shadowDensity(q + shadowOffset, driftVec);
                  directUv = exp(-occ * 2.75);
                }

                // Ionized Hydrogen Cavity Plasma (rich sapphire, never milky white)
                float ionEmit = ion * normStep * 1.15 * camFade;
                vec3 ionCol = mix(colIonBlue, colIonCyan, smoothstep(0.16, 0.72, wisps) * 0.72);
                accum += trans * ionCol * ionEmit * (1.0 + forwardScatter * 0.65);

                // Sculpted Warm Dust & Shocked Molecular Hydrogen Wall
                if (dust > 0.006) {
                  float sigma = dust * normStep * 19.0 * camFade;
                  float stepTrans = exp(-sigma);

                  float lit = clamp(directUv * 1.05 + forwardScatter * 0.25, 0.0, 1.15);
                  vec3 dustCol = mix(colH2Rust, colDustWarm, smoothstep(0.12, 0.58, lit));
                  dustCol = mix(dustCol, colDustHot, smoothstep(0.62, 1.12, lit));

                  float vx = q.x / 0.38;
                  float vy = (q.y + 0.16) / 0.24;
                  float valleyMask = exp(-(vx * vx)) * exp(-(vy * vy));
                  dustCol = mix(dustCol, colValleyMist, valleyMask * 0.36 * (1.0 - dust * 0.35));

                  accum += trans * dustCol * (1.0 - stepTrans) * (0.14 + lit * 0.62);
                  trans *= stepTrans;
                }

                // Glowing PAH Photo-Dissociation Rim (crisp amber-gold crest)
                if (pdr > 0.006) {
                  float pdrEmit = pdr * normStep * 1.85 * (0.28 + 0.85 * directUv) * camFade;
                  accum += trans * colPahGold * pdrEmit * (0.8 + smoothstep(0.25, 0.82, cloud) * 0.4);
                }
              }
            }
          }

          t += ds;
        }

        // Strong filmic shoulder keeps peak emission rich & saturated below bloom blowout (< 0.90)
        accum = accum / (vec3(1.0) + accum * 0.95);
        float outAlpha = clamp(1.0 - trans + dot(accum, vec3(0.25, 0.35, 0.4)) * 0.35, 0.0, 0.94);
        if (outAlpha < 0.004) discard;

        gl_FragColor = vec4(accum, outAlpha);

        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });

  const volumeMesh = new THREE.Mesh(boxGeo, volumeMat);
  volumeMesh.frustumCulled = false;
  volumeMesh.renderOrder = -2;
  group.add(volumeMesh);

  // Every rendered point in the cavity is a real 3D stellar source.
  const starCount = 680;
  const sPos = new Float32Array(starCount * 3);
  const sCol = new Float32Array(starCount * 3);
  const sSize = new Float32Array(starCount);
  const sPhase = new Float32Array(starCount);
  const sSpike = new Float32Array(starCount);
  const heroStars: HeroStarEntry[] = [];

  for (let i = 0; i < starCount; i++) {
    const nx = hashSeed(i * 5.7 + 1.3) * 1.8 - 0.9;
    const nz = hashSeed(i * 9.1 + 3.7) * 1.4 - 0.7;
    const ridgeY = evalRidgeHeight(nx);
    const inCavity = i < 200;
    const ny = inCavity
      ? ridgeY + 0.08 + hashSeed(i * 13.3 + 2.1) * 0.82
      : ridgeY - 0.05 - hashSeed(i * 15.9 + 5.2) * 0.65;

    const wx = nx * NEBULA_HALF_SIZE.x;
    const wy = ny * NEBULA_HALF_SIZE.y;
    const wz = nz * NEBULA_HALF_SIZE.z;
    sPos[i * 3] = wx;
    sPos[i * 3 + 1] = wy;
    sPos[i * 3 + 2] = wz;

    const mag = Math.pow(hashSeed(i * 21.3 + 7.1), 4.0);
    const isHero = i < 16 || mag > 0.9;

    if (inCavity) {
      const col = new THREE.Color(isHero ? 0xd0e6ff : 0x9ac8ff);
      sCol[i * 3] = col.r;
      sCol[i * 3 + 1] = col.g;
      sCol[i * 3 + 2] = col.b;
    } else {
      const col = new THREE.Color(isHero ? 0xffe4b5 : 0xffb36c);
      sCol[i * 3] = col.r;
      sCol[i * 3 + 1] = col.g;
      sCol[i * 3 + 2] = col.b;
    }

    sSize[i] = isHero ? 5.2 + mag * 4.8 : 1.3 + mag * 2.2;
    sPhase[i] = hashSeed(i * 17.7 + 8.3);
    sSpike[i] = isHero ? 0.72 + mag * 0.2 : 0.0;

    // Register bright hero cavity stars as real world-space gravitating stars
    if (i < 16) {
      const r = 160 + mag * 140;
      heroStars.push({
        position: new THREE.Vector3(wx + NEBULA_CENTER.x, wy + NEBULA_CENTER.y, wz + NEBULA_CENTER.z),
        radius: r,
        mass: 4.2 * r * r * r,
      });
    }
  }

  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  sGeo.setAttribute('aColor', new THREE.BufferAttribute(sCol, 3));
  sGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  sGeo.setAttribute('aPhase', new THREE.BufferAttribute(sPhase, 1));
  sGeo.setAttribute('aSpike', new THREE.BufferAttribute(sSpike, 1));
  sGeo.computeBoundingSphere();

  const cavityStarsMat = createJwstStarPointsMaterial(26.0);
  cavityStarsMat.uniforms.uPixelRatio.value = pixelRatio;
  const cavityStars = new THREE.Points(sGeo, cavityStarsMat);
  cavityStars.frustumCulled = false;
  cavityStars.renderOrder = -1;
  group.add(cavityStars);

  return {
    group,
    volumeMesh,
    volumeMat,
    cavityStars,
    cavityStarsMat,
    heroStars,
    update: (elapsed: number, cameraPos: THREE.Vector3) => {
      volumeMat.uniforms.uTime.value = elapsed;
      cavityStarsMat.uniforms.uTime.value = elapsed;
      const dist = cameraPos.distanceTo(NEBULA_CENTER);
      volumeMesh.renderOrder = dist < NEBULA_HALF_SIZE.z * 1.1 ? 2 : -2;
    },
    getImmersionFactor: (worldPos: THREE.Vector3) => {
      const lx = (worldPos.x - NEBULA_CENTER.x) / NEBULA_HALF_SIZE.x;
      const ly = (worldPos.y - NEBULA_CENTER.y) / NEBULA_HALF_SIZE.y;
      const lz = (worldPos.z - NEBULA_CENTER.z) / NEBULA_HALF_SIZE.z;
      const inside = Math.max(
        0,
        1 - Math.max(Math.abs(lx), Math.abs(ly), Math.abs(lz))
      );
      const density = Math.min(1, inside * 2.2);
      const ridge = evalRidgeHeight(lx);
      const ionized = density * (ly > ridge ? 1.0 : 0.25);
      const warmDust = density * (ly <= ridge ? 1.0 : 0.15);
      return { density, ionized, warmDust };
    },
    dispose: () => {
      boxGeo.dispose();
      volumeMat.dispose();
      sGeo.dispose();
      cavityStarsMat.dispose();
    },
  };
}
