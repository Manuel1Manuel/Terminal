export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export type SunShape = 'sphere' | 'oblate' | 'elongated' | 'unstable';

export type PlanetArchetype =
  | 'azure'
  | 'terra'
  | 'gas'
  | 'ice'
  | 'verdant'
  | 'ocean'
  | 'desert'
  | 'crystal';

export type AntiAliasingMode = 'off' | 'fxaa';

export type CameraMode = 'chase' | 'cinematic' | 'cockpit';

// Separate distance and stellar-radius units keep the Sun/Earth ratio realistic.
export const UNIVERSE_DISTANCE_SCALE = 1000;
export const STAR_RADIUS_SCALE = 30;

export interface GraphicsSettings {
  preset: QualityPreset;
  renderScale: number; // 0.6 to 1.75
  bloomEnabled: boolean;
  bloomIntensity: number; // 0 to 1.2
  exposure: number; // 0.7 to 1.6
  antiAliasing: AntiAliasingMode;
  volumetricCorona: boolean;
  atmosphericScattering: boolean;
  postSharpen: number; // 0 to 0.6
  vignette: number; // 0 to 0.8
  spaceDust: boolean;
  orbitLines: boolean;
  dynamicFov: boolean;
  asteroidBelt: boolean;
  lensFlare: boolean;
  shadowQuality: 'low' | 'medium' | 'high';
}

export interface SunConfig {
  radius: number; // 75 to 260
  color: string; // hex
  shape: SunShape;
  flarePower: number; // 0 to 100
  flareEnabled: boolean;
  granulationSpeed: number; // 0.2 to 2.5
}

export interface TelemetryData {
  speed: number;
  distanceKm: number;
  sectorX: number;
  sectorY: number;
  sectorZ: number;
  engineOutput: number;
  flightMode: 'STANDBY' | 'EXPLORING' | 'PAUSED';
  targetName: string;
  targetType: string;
  targetDistance: number;
  starObjectCount: number;
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  cameraMode: CameraMode;
  isSoftwareGl: boolean;
}

export interface CelestialTarget {
  id: string;
  name: string;
  type: string;
}

export const QUALITY_PRESETS: Record<QualityPreset, GraphicsSettings> = {
  low: {
    preset: 'low',
    renderScale: 0.75,
    bloomEnabled: false,
    bloomIntensity: 0.0,
    exposure: 1.08,
    antiAliasing: 'off',
    volumetricCorona: false,
    atmosphericScattering: true,
    postSharpen: 0.0,
    vignette: 0.2,
    spaceDust: false,
    orbitLines: true,
    dynamicFov: false,
    asteroidBelt: false,
    lensFlare: false,
    shadowQuality: 'low',
  },
  medium: {
    preset: 'medium',
    renderScale: 1.0,
    bloomEnabled: true,
    bloomIntensity: 0.34,
    exposure: 1.12,
    antiAliasing: 'off',
    volumetricCorona: true,
    atmosphericScattering: true,
    postSharpen: 0.14,
    vignette: 0.28,
    spaceDust: true,
    orbitLines: true,
    dynamicFov: true,
    asteroidBelt: true,
    lensFlare: false,
    shadowQuality: 'medium',
  },
  high: {
    preset: 'high',
    renderScale: 1.25,
    bloomEnabled: true,
    bloomIntensity: 0.44,
    exposure: 1.14,
    antiAliasing: 'fxaa',
    volumetricCorona: true,
    atmosphericScattering: true,
    postSharpen: 0.2,
    vignette: 0.34,
    spaceDust: true,
    orbitLines: true,
    dynamicFov: true,
    asteroidBelt: true,
    lensFlare: true,
    shadowQuality: 'high',
  },
  ultra: {
    preset: 'ultra',
    renderScale: 1.5,
    bloomEnabled: true,
    bloomIntensity: 0.52,
    exposure: 1.16,
    antiAliasing: 'fxaa',
    volumetricCorona: true,
    atmosphericScattering: true,
    postSharpen: 0.26,
    vignette: 0.38,
    spaceDust: true,
    orbitLines: true,
    dynamicFov: true,
    asteroidBelt: true,
    lensFlare: true,
    shadowQuality: 'high',
  },
};

export const DEFAULT_SUN_CONFIG: SunConfig = {
  radius: 160,
  color: '#ff9d4a',
  shape: 'sphere',
  flarePower: 75,
  flareEnabled: true,
  granulationSpeed: 1.0,
};

export const STORAGE_KEY_GRAPHICS = 'nullspace_graphics_v2';
export const STORAGE_KEY_SUN = 'nullspace_sun_v2';
