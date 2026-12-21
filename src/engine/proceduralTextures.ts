import * as THREE from 'three';
import type { PlanetArchetype } from './types';

// Deterministic fast PRNG (Mulberry32) so procedural worlds remain consistent across sessions
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast seamless tileable 3D value noise for equirectangular sphere mapping (eliminates UV seam!)
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1274126177);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const fz = smooth(z - iz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = n000 + (n100 - n000) * fx;
  const nx10 = n010 + (n110 - n010) * fx;
  const nx01 = n001 + (n101 - n001) * fx;
  const nx11 = n011 + (n111 - n011) * fx;

  const nxy0 = nx00 + (nx10 - nx00) * fy;
  const nxy1 = nx01 + (nx11 - nx01) * fy;

  return nxy0 + (nxy1 - nxy0) * fz;
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 5): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise3(x * freq, y * freq, z * freq, seed + i * 31);
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return value / norm;
}

// 3D rotated octave fBm eliminates axis-aligned vertical/horizontal streaking in volumetric nebulae
function fbmRot(x: number, y: number, z: number, seed: number, octaves = 5): number {
  let v = 0;
  let a = 0.5;
  let norm = 0;
  let px = x;
  let py = y;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    v += a * noise3(px, py, pz, seed + i * 47);
    norm += a;
    const nx = (0.8 * px - 0.6 * pz) * 2.03 + 1.7;
    const ny = (0.48 * px + 0.64 * py + 0.6 * pz) * 2.03 - 1.1;
    const nz = (0.6 * py - 0.8 * pz) * 2.03 + 0.9;
    px = nx;
    py = ny;
    pz = nz;
    a *= 0.5;
  }
  return v / norm;
}

// Inverted-abs billow noise produces soft puffy cumulus nebula domes instead of sharp lightning ridges
function billowRot(x: number, y: number, z: number, seed: number, octaves = 5): number {
  let v = 0;
  let a = 0.5;
  let norm = 0;
  let px = x;
  let py = y;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    const n = noise3(px, py, pz, seed + i * 61);
    const b = 1.0 - Math.abs(n * 2.0 - 1.0);
    v += a * b * b;
    norm += a;
    const nx = (0.76 * px + 0.64 * py) * 2.04 + 2.3;
    const ny = (-0.64 * px + 0.76 * py) * 2.04 - 0.7;
    const nz = (0.82 * pz + 0.56 * nx * 0.25) * 2.04 + 1.4;
    px = nx;
    py = ny;
    pz = nz;
    a *= 0.5;
  }
  return v / norm;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Convert height buffer into a tangent-space normal map (Sobel derivative, equirectangular wrap)
function buildNormalTextureFromHeight(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
  anisotropy: number
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    // Correct longitudinal derivative scaling near poles
    const lat = ((y + 0.5) / height - 0.5) * Math.PI;
    const cosLat = Math.max(0.22, Math.cos(lat));

    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;

      const tl = heights[ym * width + xm];
      const tc = heights[ym * width + x];
      const tr = heights[ym * width + xp];
      const ml = heights[y * width + xm];
      const mr = heights[y * width + xp];
      const bl = heights[yp * width + xm];
      const bc = heights[yp * width + x];
      const br = heights[yp * width + xp];

      const dx = ((tr + 2 * mr + br) - (tl + 2 * ml + bl)) * (strength / cosLat);
      const dy = ((bl + 2 * bc + br) - (tl + 2 * tc + tr)) * strength;
      const dz = 1.0;

      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * width + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface PlanetTextureBundle {
  albedo: THREE.DataTexture;
  height: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
  emissive: THREE.DataTexture;
  specularMask: THREE.DataTexture; // ocean/ice specularity in R
}

export function generatePlanetTextures(
  type: PlanetArchetype,
  anisotropy: number,
  seed: number,
  width = 512,
  height = 256
): PlanetTextureBundle {
  const albedo = new Uint8Array(width * height * 4);
  const rough = new Uint8Array(width * height * 4);
  const emissive = new Uint8Array(width * height * 4);
  const spec = new Uint8Array(width * height * 4);
  const heights = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = v * Math.PI; // 0 (north) .. PI (south)
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const absLat = Math.abs(cosPhi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const sx = sinPhi * Math.cos(theta);
      const sy = cosPhi;
      const sz = sinPhi * Math.sin(theta);

      const i = y * width + x;
      const idx = i * 4;

      if (type === 'azure' || type === 'ocean' || type === 'verdant') {
        // Domain-warped continents, coastal shelves, mountain ridges, polar caps & night lights
        const wx = fbm3(sx * 2.1 + 1.3, sy * 2.1, sz * 2.1 - 0.7, seed, 3) * 0.65;
        const wz = fbm3(sx * 2.1 - 2.4, sy * 2.1 + 0.9, sz * 2.1, seed + 17, 3) * 0.65;
        const cont = fbm3(sx * 2.35 + wx, sy * 2.35, sz * 2.35 + wz, seed + 53, 5);
        const detail = fbm3(sx * 11.0, sy * 11.0, sz * 11.0, seed + 97, 4);
        const moisture = fbm3(sx * 3.8 + 4.1, sy * 3.8 - 1.2, sz * 3.8, seed + 141, 3);
        const seaLevel = type === 'ocean' ? 0.62 : type === 'verdant' ? 0.47 : 0.505;
        const elevation = cont * 0.85 + detail * 0.15;

        const polarIce = smoothstep(0.76 - detail * 0.12, 0.89 - detail * 0.08, absLat);
        let r = 0, g = 0, b = 0;
        let ro = 0.85;
        let sp = 0.08;
        let er = 0, eg = 0, eb = 0;
        let hVal = seaLevel;

        if (polarIce > 0.5) {
          r = lerp(212, 236, detail);
          g = lerp(224, 244, detail);
          b = lerp(234, 248, detail);
          ro = 0.62;
          sp = 0.25;
          hVal = seaLevel + 0.06 + detail * 0.04;
        } else if (elevation < seaLevel) {
          const depth = clamp01((seaLevel - elevation) / 0.24);
          // Deep abyss -> mid sapphire -> turquoise coastal shelf
          const shelf = smoothstep(0.24, 0.0, depth);
          r = lerp(8, 22, shelf) + lerp(0, 26, Math.pow(shelf, 3));
          g = lerp(24, 78, shelf) + lerp(0, 52, Math.pow(shelf, 3));
          b = lerp(52, 118, shelf) + lerp(0, 32, Math.pow(shelf, 3));
          if (type === 'ocean') {
            r = lerp(4, 18, shelf);
            g = lerp(20, 92, shelf);
            b = lerp(58, 158, shelf);
          }
          ro = 0.16 + depth * 0.05;
          sp = 0.92;
          hVal = seaLevel - 0.004;
        } else {
          const landH = clamp01((elevation - seaLevel) / 0.34);
          hVal = seaLevel + landH * 0.25;
          ro = 0.78 + detail * 0.16;
          sp = 0.06;

          // Biome blend: beach -> lush forest -> arid savanna -> alpine rock -> snow
          const arid =
            type === 'verdant'
              ? 0
              : smoothstep(0.32, 0.66, moisture) *
                (1 - smoothstep(0.55, 0.82, absLat)) *
                (type === 'ocean' ? 0.18 : 1);
          if (landH < 0.05) {
            r = lerp(176, 152, detail);
            g = lerp(164, 146, detail);
            b = lerp(128, 114, detail);
          } else if (landH < 0.52) {
            const forestR = lerp(30, 58, detail);
            const forestG = lerp(74, 108, detail);
            const forestB = lerp(52, 58, detail);
            const desertR = lerp(168, 198, detail);
            const desertG = lerp(138, 162, detail);
            const desertB = lerp(96, 118, detail);
            r = lerp(forestR, desertR, arid);
            g = lerp(forestG, desertG, arid);
            b = lerp(forestB, desertB, arid);
          } else if (landH < 0.8) {
            r = lerp(94, 128, detail);
            g = lerp(88, 118, detail);
            b = lerp(80, 108, detail);
            ro = 0.9;
          } else {
            r = lerp(212, 238, detail);
            g = lerp(218, 240, detail);
            b = lerp(224, 244, detail);
            ro = 0.65;
          }

          if (type === 'verdant' && landH >= 0.05 && landH < 0.8) {
            r *= 0.72;
            g = Math.min(255, g * 1.28);
            b *= 0.82;
          }

          // Subtle night-side coastal & basin civilizations lights
          if (landH > 0.03 && landH < 0.34 && absLat < 0.68) {
            const popNoise = fbm3(sx * 18.0, sy * 18.0, sz * 18.0, seed + 303, 3);
            const cluster = smoothstep(0.56, 0.72, popNoise) * smoothstep(0.28, 0.05, landH);
            const twinkle = smoothstep(0.55, 0.85, detail);
            const lum = cluster * (0.45 + 0.55 * twinkle);
            er = lum * 255;
            eg = lum * 195;
            eb = lum * 115;
          }
        }

        // Blend polar snow rim cleanly
        if (polarIce > 0 && polarIce <= 0.5) {
          const p = polarIce * 2;
          r = lerp(r, 224, p);
          g = lerp(g, 234, p);
          b = lerp(b, 242, p);
          ro = lerp(ro, 0.64, p);
          sp = lerp(sp, 0.2, p);
          er *= 1 - p;
          eg *= 1 - p;
          eb *= 1 - p;
        }

        albedo[idx] = clamp01(r / 255) * 255;
        albedo[idx + 1] = clamp01(g / 255) * 255;
        albedo[idx + 2] = clamp01(b / 255) * 255;
        albedo[idx + 3] = 255;
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(ro * 255);
        rough[idx + 3] = 255;
        spec[idx] = spec[idx + 1] = spec[idx + 2] = Math.round(sp * 255);
        spec[idx + 3] = 255;
        emissive[idx] = Math.round(er);
        emissive[idx + 1] = Math.round(eg);
        emissive[idx + 2] = Math.round(eb);
        emissive[idx + 3] = 255;
        heights[i] = hVal;
      } else if (type === 'terra') {
        // Volcanic basalt world with tectonic cracks & incandescent magma rivers
        const warp = fbm3(sx * 3.0, sy * 3.0, sz * 3.0, seed, 3) * 0.7;
        const base = fbm3(sx * 3.8 + warp, sy * 3.8, sz * 3.8 - warp, seed + 19, 5);
        const ridge = 1 - Math.abs(fbm3(sx * 6.5 + warp, sy * 6.5 - warp, sz * 6.5, seed + 41, 4) * 2 - 1);
        const fine = fbm3(sx * 16.0, sy * 16.0, sz * 16.0, seed + 88, 3);
        const lavaMask = smoothstep(0.76, 0.89, ridge) * smoothstep(0.32, 0.62, base);

        let r = lerp(42, 118, base * 0.8 + fine * 0.2);
        let g = lerp(34, 62, base * 0.7 + fine * 0.3);
        let b = lerp(32, 48, base * 0.6 + fine * 0.4);
        // Rusty iron oxide highlands
        const rust = smoothstep(0.54, 0.8, base);
        r = lerp(r, 178 + fine * 35, rust * 0.65);
        g = lerp(g, 82 + fine * 28, rust * 0.65);
        b = lerp(b, 48 + fine * 18, rust * 0.65);

        let ro = lerp(0.92, 0.72, rust);
        let sp = 0.08 + rust * 0.06;
        let er = 0, eg = 0, eb = 0;

        if (lavaMask > 0.01) {
          const core = smoothstep(0.35, 0.92, lavaMask);
          r = lerp(r, lerp(215, 255, core), lavaMask);
          g = lerp(g, lerp(68, 198, core), lavaMask);
          b = lerp(b, lerp(16, 86, core), lavaMask);
          er = lerp(195, 255, core) * lavaMask;
          eg = lerp(52, 180, core) * lavaMask;
          eb = lerp(12, 62, core) * lavaMask;
          ro = lerp(ro, 0.22, lavaMask);
          sp = lerp(sp, 0.5, lavaMask);
        }

        albedo[idx] = Math.min(255, Math.round(r));
        albedo[idx + 1] = Math.min(255, Math.round(g));
        albedo[idx + 2] = Math.min(255, Math.round(b));
        albedo[idx + 3] = 255;
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(ro * 255);
        rough[idx + 3] = 255;
        spec[idx] = spec[idx + 1] = spec[idx + 2] = Math.round(sp * 255);
        spec[idx + 3] = 255;
        emissive[idx] = Math.round(er);
        emissive[idx + 1] = Math.round(eg);
        emissive[idx + 2] = Math.round(eb);
        emissive[idx + 3] = 255;
        heights[i] = base * 0.7 + fine * 0.3 - lavaMask * 0.28;
      } else if (type === 'desert') {
        const base = fbm3(sx * 3.2, sy * 3.2, sz * 3.2, seed, 5);
        const warp = fbm3(sx * 5.4, sy * 5.4, sz * 5.4, seed + 17, 4);
        const duneNoise = fbm3(sx * 16.0 + warp * 1.8, sy * 16.0, sz * 16.0 - warp, seed + 41, 4);
        const duneWave =
          Math.sin((sx * 0.8 + sy * 0.24 + sz * 0.6 + warp * 0.12) * 58 + duneNoise * 8) * 0.5 + 0.5;
        const dune = smoothstep(0.52, 0.79, duneWave) * smoothstep(0.3, 0.72, base);
        const rocky = smoothstep(0.48, 0.76, fbm3(sx * 7.0, sy * 7.0, sz * 7.0, seed + 73, 4));
        const craterField = fbm3(sx * 11.0 + warp, sy * 11.0, sz * 11.0, seed + 109, 3);
        const craterRim = smoothstep(0.72, 0.91, 1 - Math.abs(craterField * 2 - 1));
        const fine = fbm3(sx * 31.0, sy * 31.0, sz * 31.0, seed + 151, 3);
        let r = lerp(112, 190, base * 0.72 + fine * 0.12 + dune * 0.16);
        let g = lerp(58, 126, base * 0.68 + fine * 0.14 + dune * 0.18);
        let b = lerp(34, 76, base * 0.72 + fine * 0.18 + dune * 0.1);
        r = lerp(r, 218 + fine * 18, dune * 0.5);
        g = lerp(g, 160 + fine * 20, dune * 0.5);
        b = lerp(b, 98 + fine * 14, dune * 0.5);
        r = lerp(r, 68 + fine * 20, rocky * 0.48);
        g = lerp(g, 58 + fine * 18, rocky * 0.48);
        b = lerp(b, 52 + fine * 16, rocky * 0.48);
        r = lerp(r, 226, craterRim * 0.28);
        g = lerp(g, 174, craterRim * 0.25);
        b = lerp(b, 112, craterRim * 0.22);

        albedo[idx] = Math.round(r);
        albedo[idx + 1] = Math.round(g);
        albedo[idx + 2] = Math.round(b);
        albedo[idx + 3] = 255;
        const ro = lerp(0.96, 0.72, dune * 0.38 + rocky * 0.42 + craterRim * 0.2);
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(ro * 255);
        rough[idx + 3] = 255;
        spec[idx] = spec[idx + 1] = spec[idx + 2] = 12;
        spec[idx + 3] = 255;
        emissive[idx] = emissive[idx + 1] = emissive[idx + 2] = 0;
        emissive[idx + 3] = 255;
        heights[i] = 0.48 + base * 0.18 + dune * 0.11 + craterRim * 0.04 - rocky * 0.09;
      } else if (type === 'crystal') {
        const base = fbm3(sx * 3.6, sy * 3.6, sz * 3.6, seed, 5);
        const facetNoise = fbm3(sx * 9.0, sy * 9.0, sz * 9.0, seed + 23, 4);
        const facet = smoothstep(0.36, 0.76, facetNoise);
        const fractureField = fbm3(sx * 8.0 + base, sy * 8.0, sz * 8.0 - base, seed + 67, 4);
        const fractures = smoothstep(0.84, 0.97, 1 - Math.abs(fractureField * 2 - 1));
        const crystalField = fbm3(sx * 18.0, sy * 18.0, sz * 18.0, seed + 131, 3);
        const colorMix = clamp01(base * 0.58 + facet * 0.26 + crystalField * 0.16);
        const vein = fractures * (0.32 + facet * 0.68);
        let r = lerp(38, 176, colorMix);
        let g = lerp(72, 206, colorMix);
        let b = lerp(132, 246, colorMix);
        r = lerp(r, 206, facet * 0.32);
        g = lerp(g, 226, facet * 0.28);
        b = lerp(b, 255, facet * 0.25);
        r = lerp(r, 18, vein * 0.68);
        g = lerp(g, 190, vein * 0.45);
        b = lerp(b, 255, vein * 0.38);

        albedo[idx] = Math.round(r);
        albedo[idx + 1] = Math.round(g);
        albedo[idx + 2] = Math.round(b);
        albedo[idx + 3] = 255;
        const ro = lerp(0.78, 0.12, facet * 0.72 + vein * 0.18);
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(ro * 255);
        rough[idx + 3] = 255;
        const sp = lerp(0.22, 0.92, facet);
        spec[idx] = spec[idx + 1] = spec[idx + 2] = Math.round(sp * 255);
        spec[idx + 3] = 255;
        emissive[idx] = Math.round(vein * 12);
        emissive[idx + 1] = Math.round(vein * 80);
        emissive[idx + 2] = Math.round(vein * 135);
        emissive[idx + 3] = 255;
        heights[i] = 0.42 + base * 0.28 + facet * 0.12 - vein * 0.22;
      } else if (type === 'gas') {
        // Turbulent Jovian gas giant with zonal jet streams, Kelvin-Helmholtz eddies & Great Vortex
        const turb = fbm3(sx * 4.5, sy * 9.0, sz * 4.5, seed, 4);
        const fine = fbm3(sx * 12.0 + turb * 0.8, sy * 20.0, sz * 12.0, seed + 61, 4);
        // Great Anticyclonic Storm near southern tropics
        const dLon = Math.atan2(sz, sx) - 0.8;
        const wrappedLon = ((dLon + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        const dLat = sy + 0.34;
        const stormDist = Math.sqrt((wrappedLon / 0.32) ** 2 + (dLat / 0.16) ** 2);
        const storm = smoothstep(1.3, 0.0, stormDist);
        const bandCoord = sy * 11.5 + (turb - 0.5) * 1.45 + (fine - 0.5) * 0.38;
        const bandWave = Math.sin(bandCoord * Math.PI) * 0.5 + 0.5;
        const bandSub = Math.cos(bandCoord * Math.PI * 2.3 + fine * 2.0) * 0.5 + 0.5;

        // Warm ochre, sienna, cream ammonia clouds, dusty slate belts
        let r = lerp(118, 224, bandWave);
        let g = lerp(80, 186, bandWave);
        let b = lerp(62, 146, bandWave);
        r = lerp(r, 152, bandSub * 0.28);
        g = lerp(g, 114, bandSub * 0.28);
        b = lerp(b, 92, bandSub * 0.28);

        // Polar darkening
        const pole = smoothstep(0.68, 0.99, absLat);
        r = lerp(r, 82, pole * 0.65);
        g = lerp(g, 76, pole * 0.65);
        b = lerp(b, 86, pole * 0.6);

        // Vortex swirl color
        if (storm > 0.01) {
          const swirl = Math.sin(stormDist * 14.0 + fine * 4.0) * 0.5 + 0.5;
          r = lerp(r, lerp(196, 232, swirl), storm * 0.85);
          g = lerp(g, lerp(102, 148, swirl), storm * 0.85);
          b = lerp(b, lerp(72, 96, swirl), storm * 0.85);
        }

        albedo[idx] = Math.round(r);
        albedo[idx + 1] = Math.round(g);
        albedo[idx + 2] = Math.round(b);
        albedo[idx + 3] = 255;
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(lerp(0.84, 0.72, bandWave) * 255);
        rough[idx + 3] = 255;
        spec[idx] = spec[idx + 1] = spec[idx + 2] = Math.round(0.14 * 255);
        spec[idx + 3] = 255;
        emissive[idx] = emissive[idx + 1] = emissive[idx + 2] = 0;
        emissive[idx + 3] = 255;
        heights[i] = bandWave * 0.4 + fine * 0.25 + storm * 0.3;
      } else {
        // 'ice' / moon: Europa-style fractured cryogenic crust with subsurface teal rifts
        const base = fbm3(sx * 3.2, sy * 3.2, sz * 3.2, seed, 5);
        const fine = fbm3(sx * 14.0, sy * 14.0, sz * 14.0, seed + 29, 4);
        const crack1 = 1 - Math.abs(fbm3(sx * 7.5 + base * 0.5, sy * 7.5, sz * 7.5, seed + 109, 3) * 2 - 1);
        const crack2 = 1 - Math.abs(fbm3(sx * 12.0, sy * 12.0 - base * 0.6, sz * 12.0, seed + 173, 3) * 2 - 1);
        const rift = smoothstep(0.82, 0.96, Math.max(crack1, crack2 * 0.9));

        // Frosty glacial blue-white to slate dust
        let r = lerp(136, 224, base * 0.7 + fine * 0.3);
        let g = lerp(164, 238, base * 0.7 + fine * 0.3);
        let b = lerp(188, 248, base * 0.7 + fine * 0.3);

        // Cryogenic fractures expose darker blue-teal silicate ice
        r = lerp(r, 48, rift * 0.8);
        g = lerp(g, 92, rift * 0.8);
        b = lerp(b, 126, rift * 0.8);

        const ro = lerp(0.32, 0.78, rift * 0.6 + fine * 0.4);
        const sp = lerp(0.65, 0.18, rift * 0.7 + fine * 0.3);

        // Very faint bioluminescent/cryo tint in deepest rifts (minimal)
        const er = 0;
        const eg = rift * 12;
        const eb = rift * 22;

        albedo[idx] = Math.round(r);
        albedo[idx + 1] = Math.round(g);
        albedo[idx + 2] = Math.round(b);
        albedo[idx + 3] = 255;
        rough[idx] = rough[idx + 1] = rough[idx + 2] = Math.round(ro * 255);
        rough[idx + 3] = 255;
        spec[idx] = spec[idx + 1] = spec[idx + 2] = Math.round(sp * 255);
        spec[idx + 3] = 255;
        emissive[idx] = Math.round(er);
        emissive[idx + 1] = Math.round(eg);
        emissive[idx + 2] = Math.round(eb);
        emissive[idx + 3] = 255;
        heights[i] = base * 0.6 + fine * 0.3 - rift * 0.38;
      }
    }
  }

  const mkTex = (data: Uint8Array, isSRGB: boolean) => {
    const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  const heightData = new Uint8Array(width * height * 4);
  for (let i = 0; i < heights.length; i++) {
    const h = Math.round(clamp01(heights[i]) * 255);
    const idx = i * 4;
    heightData[idx] = heightData[idx + 1] = heightData[idx + 2] = h;
    heightData[idx + 3] = 255;
  }
  const heightTexture = mkTex(heightData, false);
  const normalStrength =
    type === 'gas' ? 0.55 : type === 'terra' || type === 'desert' ? 2.6 : type === 'crystal' ? 2.15 : 1.9;

  return {
    albedo: mkTex(albedo, true),
    height: heightTexture,
    normal: buildNormalTextureFromHeight(heights, width, height, normalStrength, anisotropy),
    roughness: mkTex(rough, false),
    emissive: mkTex(emissive, true),
    specularMask: mkTex(spec, false),
  };
}

// Seamless domain-warped swirling cloud deck texture (equirectangular)
export function generateCloudTexture(
  anisotropy: number,
  seed: number,
  width = 512,
  height = 256
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    // Trade wind latitudinal bands
    const bandBias = Math.cos(cosPhi * Math.PI * 3.0) * 0.08;

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const sx = sinPhi * Math.cos(theta);
      const sy = cosPhi;
      const sz = sinPhi * Math.sin(theta);

      const wx = fbm3(sx * 2.4, sy * 2.4, sz * 2.4, seed, 3) * 0.85;
      const wz = fbm3(sx * 2.4 + 3.1, sy * 2.4, sz * 2.4 - 1.7, seed + 19, 3) * 0.85;
      const c = fbm3(sx * 3.2 + wx, sy * 5.2, sz * 3.2 + wz, seed + 47, 5) + bandBias;
      const alpha = smoothstep(0.49, 0.78, c);

      const idx = (y * width + x) * 4;
      const tone = 240 + Math.round(clamp01(c) * 15);
      data[idx] = tone;
      data[idx + 1] = Math.min(255, tone + 2);
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 235);
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// High-resolution 1D radial ring profile with Cassini-like gaps & micro-ringlets
export function generateRingTexture(variant: 'orpheus' | 'glacia', anisotropy: number): THREE.CanvasTexture {
  const width = 512;
  const height = 16;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rng = createRng(variant === 'orpheus' ? 7711 : 4429);

  for (let x = 0; x < width; x++) {
    const t = x / (width - 1); // 0 inner .. 1 outer
    const edgeFade = smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.92, t);
    const fineBand =
      0.5 +
      0.24 * Math.sin(t * 95.0) +
      0.16 * Math.sin(t * 210.0 + 1.3) +
      0.1 * Math.sin(t * 420.0 + 2.7);
    const grain = (rng() - 0.5) * 0.14;

    let gap = 1.0;
    if (variant === 'orpheus') {
      // Cassini & Encke style divisions
      gap *= 1.0 - smoothstep(0.04, 0.005, Math.abs(t - 0.58)) * 0.92;
      gap *= 1.0 - smoothstep(0.015, 0.002, Math.abs(t - 0.81)) * 0.82;
      gap *= 1.0 - smoothstep(0.02, 0.003, Math.abs(t - 0.24)) * 0.55;
      const alpha = clamp01((fineBand * 0.78 + 0.18 + grain) * edgeFade * gap);
      const r = Math.round(lerp(156, 226, fineBand));
      const g = Math.round(lerp(134, 198, fineBand));
      const b = Math.round(lerp(112, 168, fineBand));
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
    } else {
      // Delicate icy ring system for Glacia
      gap *= 1.0 - smoothstep(0.05, 0.008, Math.abs(t - 0.44)) * 0.88;
      gap *= 1.0 - smoothstep(0.02, 0.003, Math.abs(t - 0.74)) * 0.75;
      const alpha = clamp01((fineBand * 0.62 + 0.12 + grain) * edgeFade * gap * 0.85);
      const r = Math.round(lerp(132, 214, fineBand));
      const g = Math.round(lerp(168, 232, fineBand));
      const b = Math.round(lerp(196, 248, fineBand));
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
    }
    ctx.fillRect(x, 0, 1, height);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

// Brushed aerospace titanium hull PBR set for the player starship
export function generateShipHullTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = albedoCanvas.height = size;
  const actx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const heights = new Float32Array(size * size);
  const rng = createRng(9901);

  actx.fillStyle = '#8b9fab';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#484848'; // ~0.28 metallic sheen baseline
  rctx.fillRect(0, 0, size, size);

  // Subtle brushed metal grain
  for (let y = 0; y < size; y++) {
    const shade = Math.round((rng() - 0.5) * 14);
    actx.fillStyle = `rgba(${160 + shade},${178 + shade},${190 + shade},0.08)`;
    actx.fillRect(0, y, size, 1);
    const rv = Math.round(62 + (rng() - 0.5) * 28);
    rctx.fillStyle = `rgba(${rv},${rv},${rv},0.16)`;
    rctx.fillRect(0, y, size, 1);
  }

  // Aerospace hull panels & subtle variation
  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tone = Math.round((rng() - 0.5) * 32);
      actx.fillStyle = `rgba(${128 + tone},${148 + tone},${160 + tone},0.22)`;
      actx.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
      const rTone = Math.round(48 + rng() * 58);
      rctx.fillStyle = `rgba(${rTone},${rTone},${rTone},0.35)`;
      rctx.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
      // Recessed panel seam lines
      actx.strokeStyle = 'rgba(20,30,38,0.65)';
      actx.lineWidth = 2;
      actx.strokeRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
      rctx.strokeStyle = 'rgba(210,210,210,0.6)';
      rctx.lineWidth = 2;
      rctx.strokeRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
      // Micro rivets near corners
      const pts = [
        [c * cw + 6, r * ch + 6],
        [(c + 1) * cw - 6, r * ch + 6],
        [c * cw + 6, (r + 1) * ch - 6],
        [(c + 1) * cw - 6, (r + 1) * ch - 6],
      ];
      actx.fillStyle = 'rgba(210,226,232,0.45)';
      for (const [px, py] of pts) {
        actx.fillRect(px - 1, py - 1, 2, 2);
      }
    }
  }

  // Extract luminance as height field for normal map
  const imgData = actx.getImageData(0, 0, size, size).data;
  for (let i = 0; i < size * size; i++) {
    heights[i] = imgData[i * 4] / 255;
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = anisotropy;

  const normalMap = buildNormalTextureFromHeight(heights, size, size, 1.35, anisotropy);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;

  return { map, normalMap, roughnessMap };
}

// Crisp photographic radial glow texture (tight core + realistic faint inverse-square halo)
export function generateStarGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.04, 'rgba(255,252,244,0.92)');
  grad.addColorStop(0.11, 'rgba(255,232,196,0.42)');
  grad.addColorStop(0.26, 'rgba(255,176,112,0.11)');
  grad.addColorStop(0.54, 'rgba(255,130,72,0.025)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Authentic JWST NIRCam 6-point hexagonal diffraction-spike flare sprite (razor-thin needles + minor horizontal strut)
export function generateLensFlareTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(half, half);

  // Tight luminous Airy disc core
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, half * 0.22);
  core.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  core.addColorStop(0.14, 'rgba(255,250,240,0.48)');
  core.addColorStop(0.45, 'rgba(205,228,255,0.08)');
  core.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, half * 0.22, 0, Math.PI * 2);
  ctx.fill();

  const drawRay = (angle: number, len: number, widthPx: number, alpha: number) => {
    ctx.save();
    ctx.rotate(angle);
    const ray = ctx.createLinearGradient(-len, 0, len, 0);
    ray.addColorStop(0.0, 'rgba(190,220,255,0)');
    ray.addColorStop(0.28, `rgba(210,232,255,${(alpha * 0.22).toFixed(3)})`);
    ray.addColorStop(0.46, `rgba(255,248,236,${(alpha * 0.78).toFixed(3)})`);
    ray.addColorStop(0.5, `rgba(255,255,255,${alpha.toFixed(3)})`);
    ray.addColorStop(0.54, `rgba(255,248,236,${(alpha * 0.78).toFixed(3)})`);
    ray.addColorStop(0.72, `rgba(210,232,255,${(alpha * 0.22).toFixed(3)})`);
    ray.addColorStop(1.0, 'rgba(190,220,255,0)');
    ctx.fillStyle = ray;
    ctx.fillRect(-len, -widthPx * 0.5, len * 2, widthPx);
    ctx.restore();
  };

  // Primary 6-point hexagonal mirror diffraction spikes (vertical + ±60°)
  drawRay(Math.PI / 2, half * 0.96, 2.2, 0.92);
  drawRay(Math.PI / 6, half * 0.88, 2.0, 0.84);
  drawRay(-Math.PI / 6, half * 0.88, 2.0, 0.84);
  // Subtle softer bloomed inner sheen along primary spikes
  drawRay(Math.PI / 2, half * 0.56, 6.0, 0.16);
  drawRay(Math.PI / 6, half * 0.5, 5.2, 0.14);
  drawRay(-Math.PI / 6, half * 0.5, 5.2, 0.14);
  // Secondary mirror strut faint horizontal spike
  drawRay(0, half * 0.44, 1.8, 0.34);

  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Seamless 360° JWST Carina Nebula "Cosmic Cliffs" (NGC 3324) skybox with Beer-Lambert UV self-shadowing
// Base nebula computed at 768x384 for snappy startup, upscaled cleanly to 2048x1024 for razor-sharp 2K stars & needle spikes
export function generateDeepSpaceSkybox(anisotropy: number, width = 2048, height = 1024): THREE.CanvasTexture {
  const nebW = 768;
  const nebH = 384;
  const nebCanvas = document.createElement('canvas');
  nebCanvas.width = nebW;
  nebCanvas.height = nebH;
  const nebCtx = nebCanvas.getContext('2d')!;
  const nebImg = nebCtx.createImageData(nebW, nebH);
  const nebData = nebImg.data;
  const dustOpacityBuf = new Float32Array(nebW * nebH);

  // Phase offset aligns the iconic sweeping golden-peak saddle & upper-right rays directly along -Z forward view (u = 0.25)
  const yawShift = Math.PI;

  const macroHorizon = (cx: number, cz: number) => {
    const ang = Math.atan2(cz, cx);
    return (
      0.47 +
      0.08 * Math.sin(ang * 2.0 + 0.65) -
      0.055 * Math.cos(ang * 1.0 - 0.9) +
      0.04 * Math.sin(ang * 3.0 + 1.4)
    );
  };

  const mainRidge = (sx: number, sz: number) => {
    const base = macroHorizon(sx, sz);
    const f = (fbmRot(sx * 1.85, 0.35, sz * 1.85, 103, 4) - 0.5) * 0.16;
    const crag = (billowRot(sx * 3.6, 0.9, sz * 3.6, 151, 3) - 0.5) * 0.065;
    return base + f + crag;
  };

  const foregroundRidge = (sx: number, sz: number) => {
    const ang = Math.atan2(sz, sx);
    const macro =
      0.72 +
      0.09 * Math.cos(ang * 2.0 + 0.7) -
      0.07 * Math.sin(ang * 1.0 - 0.5);
    const f = (fbmRot(sx * 2.4 + 3.1, 1.4, sz * 2.4 - 1.8, 229, 3) - 0.5) * 0.14;
    return macro + f;
  };

  const densityOnly = (sx: number, sy: number, sz: number) => {
    const wx = fbmRot(sx * 2.1, sy * 2.1, sz * 2.1, 307, 2) - 0.5;
    const wy = fbmRot(sx * 2.1 + 4.3, sy * 2.1 - 2.1, sz * 2.1 + 1.2, 349, 2) - 0.5;
    const qx = sx * 3.0 + wx * 0.62;
    const qy = sy * 3.0 + wy * 0.62;
    const qz = sz * 3.0 + wx * 0.32;
    return billowRot(qx, qy, qz, 577, 3) * 0.55 + fbmRot(qx * 1.6 + 1.1, qy * 1.6 - 0.9, qz * 1.6, 631, 2) * 0.45;
  };

  const applyTone = (ch: number) => {
    const n = clamp01(ch / 255);
    const s = n < 0.5 ? Math.pow(n * 2, 1.1) * 0.5 : 1 - Math.pow((1 - n) * 2, 1.04) * 0.5;
    return Math.round(clamp01(s) * 255);
  };

  const stepSizes = [0.025, 0.06, 0.125];

  for (let y = 0; y < nebH; y++) {
    const v = y / (nebH - 1);
    const phi = (0.04 + v * 0.92) * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x < nebW; x++) {
      const u = x / (nebW - 1);
      const theta = u * Math.PI * 2 + yawShift;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);

      const sx = sinPhi * cx;
      const sy = cosPhi;
      const sz = sinPhi * cz;

      const horizon = macroHorizon(cx, cz);
      const ridge = mainRidge(cx, cz);

      // 1. Silky streak-free Obsidian -> Sapphire -> Cobalt ionized upper cavity
      const skyMacro = fbmRot(sx * 1.75, sy * 1.75, sz * 1.75, 17, 3);
      const skyWisps = fbmRot(sx * 3.4 + skyMacro * 0.65, sy * 3.4 - skyMacro * 0.45, sz * 3.4 + 1.2, 41, 3);
      const skyFine = fbmRot(sx * 7.8, sy * 7.8, sz * 7.8, 73, 2);

      const cavityGlowDist = Math.max(0, horizon - v + (skyMacro - 0.5) * 0.14);
      const poolBroad = Math.exp(-cavityGlowDist * cavityGlowDist * 4.4) * smoothstep(-0.02, 0.25, v);
      const poolNear = Math.exp(-cavityGlowDist * cavityGlowDist * 13.0) * smoothstep(0.06, 0.3, v);
      const cavityCloud = smoothstep(0.3, 0.8, skyWisps * 0.72 + skyFine * 0.28);

      let r = 1.0 + poolBroad * (4 + skyMacro * 8) + poolNear * (15 + cavityCloud * 24);
      let g = 3.0 + poolBroad * (24 + skyMacro * 26) + poolNear * (56 + cavityCloud * 56);
      let b = 9.0 + poolBroad * (68 + skyMacro * 52) + poolNear * (124 + cavityCloud * 72);

      let dustOpacity = 0;

      // Early-out high in open blue sky to skip costly dust evaluations
      if (v > ridge - 0.14) {
        const driftNoise = fbmRot(sx * 4.8 + skyMacro * 0.8, sy * 4.6, sz * 4.8 - skyMacro * 0.7, 89, 3);
        const vaporHaze =
          Math.exp(-Math.pow((v - ridge + 0.03) / 0.065, 2)) *
          smoothstep(0.42, 0.82, driftNoise);
        r += vaporHaze * 28;
        g += vaporHaze * 64;
        b += vaporHaze * 102;

        // 2. Sculpted opaque Cosmic Cliffs with Beer-Lambert UV self-shadowing
        const w1x = fbmRot(sx * 2.1, sy * 2.1, sz * 2.1, 307, 3) - 0.5;
        const w1y = fbmRot(sx * 2.1 + 4.3, sy * 2.1 - 2.1, sz * 2.1 + 1.2, 349, 3) - 0.5;
        const w1z = fbmRot(sx * 2.1 - 1.9, sy * 2.1 + 3.6, sz * 2.1 - 2.7, 397, 3) - 0.5;

        const qx = sx * 3.0 + w1x * 0.68;
        const qy = sy * 3.0 + w1y * 0.68;
        const qz = sz * 3.0 + w1z * 0.68;

        const puffs = billowRot(qx, qy, qz, 577, 4);
        const wisps = fbmRot(qx * 1.65 + 1.1, qy * 1.65 - 0.9, qz * 1.65, 631, 3);
        const micro = fbmRot(sx * 12.0 + w1x * 0.55, sy * 12.0 + w1y * 0.55, sz * 12.0 + w1z * 0.55, 709, 3);
        const powder = fbmRot(sx * 26.0, sy * 26.0, sz * 26.0, 761, 2);
        const density = puffs * 0.44 + wisps * 0.3 + micro * 0.18 + powder * 0.08;

        const edgeWarp = (density - 0.5) * 0.088 + (puffs - 0.5) * 0.048;
        const distBelow = v + edgeWarp - ridge;

        if (distBelow > -0.02) {
          const ridgeMask = smoothstep(-0.018, 0.01, distBelow);

          // 3-tap directional Beer-Lambert self-shadow march toward ionizing blue cavity above
          let occ = 0;
          for (let s = 0; s < stepSizes.length; s++) {
            const d = stepSizes[s];
            const sd = densityOnly(sx - 0.22 * d, sy + 0.94 * d, sz + 0.12 * d);
            occ += Math.max(0, sd - 0.34) * (1.25 - s * 0.18);
          }
          const directLight = Math.exp(-occ * 1.55);

          const eps = 0.019;
          const dUp = densityOnly(sx, sy + eps, sz);
          const dRight = densityOnly(sx + eps * -cz, sy, sz + eps * cx);
          const slopeLight = clamp01(0.5 + (density - dUp) * 2.8 + (density - dRight) * 1.5);
          const wallDepth = clamp01(distBelow / 0.55);

          const lum = clamp01(directLight * 0.56 + slopeLight * 0.44 + (puffs - 0.5) * 0.34 - wallDepth * 0.18 + 0.08);
          const denseCrevice = smoothstep(0.52, 0.24, puffs) * smoothstep(0.04, 0.28, wallDepth);

          let cr: number;
          let cg: number;
          let cb: number;
          if (lum < 0.3) {
            const t = lum / 0.3;
            cr = lerp(24, 98, t);
            cg = lerp(13, 44, t);
            cb = lerp(12, 28, t);
          } else if (lum < 0.62) {
            const t = (lum - 0.3) / 0.32;
            cr = lerp(98, 192, t);
            cg = lerp(44, 112, t);
            cb = lerp(28, 60, t);
          } else {
            const t = (lum - 0.62) / 0.38;
            cr = lerp(192, 248, t);
            cg = lerp(112, 190, t);
            cb = lerp(60, 122, t);
          }

          const warmRamp = smoothstep(0.3, 0.78, fbmRot(sx * 1.5 + 2.4, sy * 1.4, sz * 1.5 - 1.1, 821, 3));
          cr = lerp(cr, Math.min(255, cr * 1.14 + 30), warmRamp * 0.52 * (0.45 + 0.55 * directLight));
          cg = lerp(cg, Math.min(255, cg * 1.12 + 24), warmRamp * 0.48 * (0.45 + 0.55 * directLight));
          cb = lerp(cb, Math.min(255, cb * 1.06 + 10), warmRamp * 0.32);

          const dustVar = (micro - 0.5) * 34;
          cr += dustVar;
          cg += dustVar * 0.76;
          cb += dustVar * 0.55;

          const canyonCut = denseCrevice * (0.52 + 0.32 * (1 - directLight));
          cr *= 1 - canyonCut * 0.72;
          cg *= 1 - canyonCut * 0.75;
          cb *= 1 - canyonCut * 0.68;

          // Cool smoky blue-lavender backlit mist pooling inside mid-cliff hollows
          const valleyMistNoise = fbmRot(sx * 3.6 + 0.9, sy * 3.6, sz * 3.6 - 1.5, 907, 3);
          const mistZone =
            Math.exp(-Math.pow((distBelow - 0.2) / 0.13, 2)) *
            smoothstep(0.45, 0.79, valleyMistNoise) *
            smoothstep(0.26, 0.66, skyMacro);
          cr = lerp(cr, 146, mistZone * 0.5);
          cg = lerp(cg, 158, mistZone * 0.5);
          cb = lerp(cb, 192, mistZone * 0.58);

          // Soft overlapping powdery amber/copper foreground dust bank
          const fgRidge = foregroundRidge(cx, cz);
          const fgWarp = (puffs - 0.5) * 0.11;
          const fgDist = v + fgWarp - fgRidge;
          if (fgDist > -0.05) {
            const fgAlpha = smoothstep(-0.05, 0.12, fgDist) * smoothstep(0.25, 0.78, micro * 0.45 + puffs * 0.55) * 0.56;
            const fgGlow = smoothstep(0.26, 0.8, puffs * 0.6 + warmRamp * 0.4);
            cr = lerp(cr, lerp(88, 224, fgGlow), fgAlpha);
            cg = lerp(cg, lerp(42, 148, fgGlow), fgAlpha);
            cb = lerp(cb, lerp(28, 92, fgGlow), fgAlpha);
          }

          // Deep dark indigo starry recesses near bottom corners
          const cornerNoise = fbmRot(sx * 2.2 + 5.1, sy * 2.2, sz * 2.2 - 3.3, 941, 2);
          const voidMask = smoothstep(0.72, 0.99, v) * smoothstep(0.56, 0.3, cornerNoise);
          cr = lerp(cr, 8 + skyMacro * 10, voidMask * 0.86);
          cg = lerp(cg, 11 + skyMacro * 12, voidMask * 0.86);
          cb = lerp(cb, 22 + skyMacro * 20, voidMask * 0.86);

          r = lerp(r, cr, ridgeMask);
          g = lerp(g, cg, ridgeMask);
          b = lerp(b, cb, ridgeMask);

          // Delicate champagne-cream / golden UV photo-dissociation crest
          const rimSharp = Math.exp(-Math.pow((distBelow - 0.005) / 0.0085, 2));
          const rimSoft = Math.exp(-Math.pow((distBelow - 0.02) / 0.036, 2));
          const rimBreakup = 0.35 + 0.65 * smoothstep(0.26, 0.78, wisps * 0.6 + micro * 0.4);
          const rimGlow = (rimSharp + rimSoft * 0.36) * rimBreakup * (0.45 + 0.55 * directLight);
          r += rimGlow * 145;
          g += rimGlow * 122;
          b += rimGlow * 82;

          dustOpacity = clamp01(ridgeMask * (0.55 + density * 0.48) * (1 - voidMask * 0.76));
        }
      }

      const pIdx = y * nebW + x;
      dustOpacityBuf[pIdx] = dustOpacity;
      const idx = pIdx * 4;
      nebData[idx] = applyTone(r);
      nebData[idx + 1] = applyTone(g);
      nebData[idx + 2] = applyTone(b);
      nebData[idx + 3] = 255;
    }
  }
  nebCtx.putImageData(nebImg, 0, 0);

  // Upscale soft gaseous nebula smoothly to full 2K target canvas
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(nebCanvas, 0, 0, width, height);

  // Switch to additive compositing for razor-sharp full-res subpixel stars & JWST needle spikes
  const drawThinSpike = (cx: number, cy: number, angle: number, len: number, col: string, alpha: number, lw = 1.0) => {
    const ex = cx + Math.cos(angle) * len;
    const ey = cy + Math.sin(angle) * len;
    const grad = ctx.createLinearGradient(cx, cy, ex, ey);
    grad.addColorStop(0.0, col);
    grad.addColorStop(0.25, col);
    grad.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = grad;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.restore();
  };

  const stampJwstStar = (
    cx: number,
    cy: number,
    radius: number,
    rgb: [number, number, number],
    spikeLen: number,
    spikeAlpha: number
  ) => {
    const colStr = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 3.6);
    glow.addColorStop(0.0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.22, colStr);
    glow.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 3.6, 0, Math.PI * 2);
    ctx.fill();

    if (spikeLen > 4) {
      const angles = [Math.PI / 2, -Math.PI / 2, Math.PI / 6, -Math.PI / 6, (5 * Math.PI) / 6, -(5 * Math.PI) / 6];
      for (const a of angles) drawThinSpike(cx, cy, a, spikeLen, colStr, spikeAlpha, 1.05);
      drawThinSpike(cx, cy, 0, spikeLen * 0.42, colStr, spikeAlpha * 0.34, 0.85);
      drawThinSpike(cx, cy, Math.PI, spikeLen * 0.42, colStr, spikeAlpha * 0.34, 0.85);
    }
  };

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Very faint off-frame upper-right optical diffraction rays framing the forward hero view
  drawThinSpike(width * 0.27, 0, Math.PI / 2, height * 0.42, 'rgb(150,202,250)', 0.22, 1.2);
  drawThinSpike(width * 0.31, 0, (Math.PI * 5) / 6, width * 0.22, 'rgb(142,194,248)', 0.16, 1.1);

  // 3,200 crisp tiny pinpoint stars (physically reddened/attenuated behind molecular dust)
  const rng = createRng(48177);
  const coolCols: Array<[number, number, number]> = [
    [166, 208, 255],
    [212, 234, 255],
    [250, 252, 255],
  ];
  const warmCols: Array<[number, number, number]> = [
    [255, 234, 184],
    [255, 202, 138],
    [255, 246, 224],
  ];
  for (let i = 0; i < 3200; i++) {
    const px = rng() * width;
    const py = rng() * height;
    const dx = Math.min(nebW - 1, Math.floor((px / width) * nebW));
    const dy = Math.min(nebH - 1, Math.floor((py / height) * nebH));
    const dust = dustOpacityBuf[dy * nebW + dx];
    const effDust = rng() < 0.24 ? 0 : dust;

    const base =
      effDust < 0.25 && rng() < 0.75
        ? coolCols[Math.floor(rng() * coolCols.length)]
        : warmCols[Math.floor(rng() * warmCols.length)];
    const atten = lerp(1.0, 0.36, effDust);
    const col: [number, number, number] = [
      Math.round(base[0] * atten),
      Math.round(base[1] * atten * lerp(1.0, 0.84, effDust)),
      Math.round(base[2] * atten * lerp(1.0, 0.62, effDust)),
    ];

    const mag = Math.pow(rng(), 6.0);
    const rad = 0.45 + mag * 1.9;
    const alpha = clamp01((0.36 + mag * 0.85) * lerp(1.0, 0.55, effDust));
    ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();

    // Only the rarest ~0.5% brightest stars get small subtle JWST needle spikes
    if (mag > 0.945) {
      stampJwstStar(px, py, rad * 0.9, col, 24 + mag * 26, 0.56);
    }
  }

  // 10 curated hero JWST diffraction-spike stars shifted cleanly with the hero ridge (around u ≈ 0.25 forward!)
  const heroStars: Array<[number, number, number, [number, number, number], number, number]> = [
    [0.22, 0.19, 3.2, [255, 240, 206], 112, 0.86],
    [0.18, 0.11, 2.8, [190, 222, 255], 88, 0.82],
    [0.34, 0.24, 3.4, [255, 232, 186], 106, 0.84],
    [0.04, 0.27, 2.6, [198, 228, 255], 76, 0.78],
    [0.14, 0.84, 2.9, [196, 226, 255], 94, 0.82],
    [0.39, 0.9, 3.1, [196, 226, 255], 96, 0.84],
    [0.74, 0.16, 3.2, [202, 228, 255], 108, 0.84],
    [0.64, 0.28, 2.7, [255, 236, 198], 78, 0.78],
    [0.86, 0.76, 2.8, [206, 230, 255], 86, 0.8],
    [0.94, 0.14, 2.9, [255, 242, 214], 90, 0.82],
  ];
  for (const [u, v, rad, col, len, str] of heroStars) {
    stampJwstStar(width * u, height * v, rad, col, len, str);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.anisotropy = anisotropy;
  return tex;
}

// Soft organic fBm nebula cloud sprite texture (replaces primitive dot blobs)
export function generateNebulaTexture(hexColor: number, seed: number): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const col = new THREE.Color(hexColor);
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const radial = smoothstep(1.0, 0.08, dist);
      const w1 = fbm3(nx * 2.2, ny * 2.2, 0.5, seed, 3);
      const d = fbm3(nx * 2.6 + w1 * 0.9, ny * 2.6 - w1 * 0.7, 1.2, seed + 41, 4);
      const wispy = smoothstep(0.28, 0.82, d) * radial * radial;
      const highlight = smoothstep(0.56, 0.92, d);

      const idx = (y * size + x) * 4;
      data[idx] = Math.min(255, Math.round((col.r + highlight * 0.25) * 255));
      data[idx + 1] = Math.min(255, Math.round((col.g + highlight * 0.22) * 255));
      data[idx + 2] = Math.min(255, Math.round((col.b + highlight * 0.3) * 255));
      data[idx + 3] = Math.round(wispy * 190);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
