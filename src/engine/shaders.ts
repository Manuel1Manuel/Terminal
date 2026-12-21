import * as THREE from 'three';

// Shared compact 3D simplex-like value noise + fBm for GLSL shaders
const GLSL_NOISE_3D = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 x) {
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

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise3(p);
    p = p * 2.04 + vec3(17.1, -9.2, 5.7);
    a *= 0.5;
  }
  return v * 1.033;
}

float fbm3Light(vec3 p) {
  float v = 0.5 * vnoise3(p);
  p = p * 2.04 + vec3(17.1, -9.2, 5.7);
  v += 0.25 * vnoise3(p);
  p = p * 2.04 + vec3(17.1, -9.2, 5.7);
  v += 0.125 * vnoise3(p);
  return v * 1.143;
}
`;

// 1. SOLAR PHOTOSPHERE SHADER (convective plasma granulation, sunspots, limb darkening)
export function createSunSurfaceMaterial(initialColor: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: initialColor.clone() },
      uFlarePower: { value: 0.75 },
      uGranulationSpeed: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vLocalDir;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uFlarePower;

      void main() {
        vLocalDir = normalize(position);
        vec3 displaced = position;
        float boil = sin(position.x * 0.09 + uTime * 1.4) * cos(position.y * 0.08 - uTime * 1.1) * sin(position.z * 0.09 + uTime * 0.9);
        displaced += normalize(position) * boil * (0.4 + uFlarePower * 1.45);

        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);

        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uFlarePower;
      uniform float uGranulationSpeed;
      varying vec3 vLocalDir;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      ${GLSL_NOISE_3D}

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float mu = clamp(dot(N, viewDir), 0.0, 1.0);

        float t = uTime * 0.16 * uGranulationSpeed;
        vec3 p = vLocalDir * 4.4;

        // Domain-warped multi-scale convective supergranulation + boiling granulation cells
        vec3 warp = vec3(
          fbm3Light(p + vec3(t, -t * 0.7, 0.0)),
          fbm3Light(p + vec3(-t * 0.6, t * 0.8, 3.1)),
          fbm3Light(p + vec3(2.4, t * 0.5, -t * 0.9))
        );
        float superGran = fbm3(p * 1.4 + warp * 1.7 + vec3(0.0, t * 0.55, 0.0));
        float gran = 1.0 - abs(vnoise3(vLocalDir * 16.5 + warp * 2.8 + vec3(t * 1.4)) * 2.0 - 1.0);
        float fineCells = 1.0 - abs(vnoise3(vLocalDir * 36.0 + warp * 3.6 - vec3(t * 2.2)) * 2.0 - 1.0);

        // Magnetic sunspot umbra, fibrous penumbra & incandescent faculae network
        float spotField = fbm3(vLocalDir * 2.75 - vec3(t * 0.22, 0.0, t * 0.14));
        float penumbra = smoothstep(0.32, 0.22, spotField);
        float umbra = smoothstep(0.24, 0.15, spotField);
        float faculae = smoothstep(0.64, 0.90, superGran * 0.72 + gran * 0.28) * (1.0 - penumbra * 0.6);

        // Blackbody-anchored temperature ramp around spectral star color
        vec3 umbraCol = uColor * vec3(0.18, 0.07, 0.04);
        vec3 deepCore = uColor * vec3(0.52, 0.24, 0.12);
        vec3 midPlasma = uColor * 1.24;
        vec3 hotCore = mix(uColor, vec3(1.0, 0.98, 0.93), 0.78) * 2.15;

        float heat = clamp(superGran * 0.62 + gran * 0.26 + fineCells * 0.14 + faculae * 0.36 - penumbra * 0.28 - umbra * 0.52, 0.0, 1.35);
        vec3 plasmaCol = mix(umbraCol, deepCore, smoothstep(0.02, 0.24, heat));
        plasmaCol = mix(plasmaCol, midPlasma, smoothstep(0.22, 0.66, heat));
        plasmaCol = mix(plasmaCol, hotCore, smoothstep(0.64, 1.18, heat));

        // Physically inspired Eddington solar limb darkening + bright chromospheric spicule rim
        float limbDark = pow(max(mu, 0.001), 0.44);
        float spicule = vnoise3(vLocalDir * 48.0 + vec3(t * 4.5, -t * 3.1, t * 2.6));
        float rimGlow = pow(max(1.0 - mu, 0.0), 3.4) * (0.65 + uFlarePower * 0.65) * (0.72 + spicule * 0.56);
        vec3 finalCol = plasmaCol * (0.52 + 0.68 * limbDark) + mix(uColor, vec3(1.0, 0.92, 0.74), 0.35) * rimGlow * 1.45;

        gl_FragColor = vec4(finalCol, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
    toneMapped: true,
  });
}

// 2. VOLUMETRIC SOLAR CORONA SHELL (soft Fresnel falloff + animated streamers, zero hard edge)
export function createSunCoronaMaterial(initialColor: THREE.Color, intensity = 0.75, power = 3.2): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: initialColor.clone() },
      uIntensity: { value: intensity },
      uPower: { value: power },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;

      void main() {
        vLocalDir = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uPower;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;

      ${GLSL_NOISE_3D}

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        // BackSide normal faces away from camera near center -> dot(-N, viewDir) is highest at center, 0 at silhouette
        float facing = clamp(dot(-normalize(vNormalW), viewDir), 0.0, 1.0);
        float halo = pow(max(facing, 0.0), uPower);

        // Equatorial helmet streamer + delicate polar plume rays
        float latBand = 0.68 + 0.52 * (1.0 - abs(vLocalDir.y));
        float streamer = fbm3Light(vLocalDir * 4.2 + vec3(uTime * 0.14, -uTime * 0.09, uTime * 0.06));
        float fineRays = fbm3Light(vLocalDir * 9.5 - vec3(uTime * 0.22, uTime * 0.12, 0.0));
        float wisps = smoothstep(0.24, 0.84, streamer * 0.72 + fineRays * 0.28);
        float alpha = halo * (0.42 + wisps * 0.86) * latBand * uIntensity;

        vec3 col = mix(uColor, mix(uColor, vec3(1.0, 0.96, 0.90), 0.62), pow(max(facing, 0.0), uPower * 1.35));
        gl_FragColor = vec4(col * (1.28 + wisps * 0.48), clamp(alpha, 0.0, 0.95));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

// 3. CORONAL PROMINENCE LOOP SHADER (animated glowing plasma flowing along magnetic arc)
export function createProminenceMaterial(initialColor: THREE.Color, phase: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: initialColor.clone() },
      uStrength: { value: 0.75 },
      uPhase: { value: phase },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uPhase;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float edge = clamp(abs(dot(normalize(vNormalW), viewDir)), 0.0, 1.0);
        float taper = sin(vUv.x * 3.14159265);
        float flow1 = sin(vUv.x * 16.0 - uTime * 2.4 + uPhase) * 0.5 + 0.5;
        float flow2 = sin(vUv.x * 29.0 + uTime * 1.5 - uPhase * 1.7) * 0.5 + 0.5;
        float flicker = 0.58 + 0.42 * sin(uTime * 1.9 + uPhase * 2.3);

        float alpha = pow(taper, 1.45) * pow(edge, 0.7) * (0.4 + flow1 * 0.35 + flow2 * 0.25) * uStrength * flicker;
        vec3 col = mix(uColor, vec3(1.0, 0.94, 0.78), flow1 * 0.48 + edge * 0.2);

        gl_FragColor = vec4(col * 1.65, clamp(alpha, 0.0, 0.85));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// 4. PLANETARY SURFACE SHADER (accurate world-space solar illumination, specular oceans, night emissive, atmospheric rim)
export interface PlanetShaderOptions {
  albedo: THREE.Texture;
  heightMap: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
  emissive: THREE.Texture;
  specularMask: THREE.Texture;
  atmosphereColor: number;
  sunWorldPos: THREE.Vector3;
  sunColor: THREE.Color;
  normalScale?: number;
  displacementScale?: number;
  emissiveStrength?: number;
  oceanSpecStrength?: number;
  hasAtmosphere?: boolean;
  cloudShadowMap?: THREE.Texture | null;
}

export function createPlanetSurfaceMaterial(opts: PlanetShaderOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedo: { value: opts.albedo },
      uHeightMap: { value: opts.heightMap },
      uDisplacement: { value: opts.displacementScale ?? 0 },
      uNormalMap: { value: opts.normal },
      uRoughnessMap: { value: opts.roughness },
      uEmissiveMap: { value: opts.emissive },
      uSpecMask: { value: opts.specularMask },
      uSunWorldPos: { value: opts.sunWorldPos.clone() },
      uSunColor: { value: opts.sunColor.clone() },
      uAtmoColor: { value: new THREE.Color(opts.atmosphereColor) },
      uNormalScale: { value: opts.normalScale ?? 1.0 },
      uEmissiveStrength: { value: opts.emissiveStrength ?? 1.0 },
      uOceanSpecStrength: { value: opts.oceanSpecStrength ?? 1.0 },
      uAtmoEnabled: { value: opts.hasAtmosphere !== false ? 1.0 : 0.0 },
      uCloudMap: { value: opts.cloudShadowMap ?? opts.albedo },
      uHasClouds: { value: opts.cloudShadowMap ? 1.0 : 0.0 },
      uCloudOffset: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform sampler2D uHeightMap;
      uniform float uDisplacement;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        float height = texture2D(uHeightMap, uv).r;
        vec3 displacedPosition = position + normalize(normal) * ((height - 0.5) * uDisplacement);
        vec4 worldPos = modelMatrix * vec4(displacedPosition, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uAlbedo;
      uniform sampler2D uNormalMap;
      uniform sampler2D uRoughnessMap;
      uniform sampler2D uEmissiveMap;
      uniform sampler2D uSpecMask;
      uniform sampler2D uCloudMap;
      uniform float uHasClouds;
      uniform float uCloudOffset;
      uniform float uTime;
      uniform vec3 uSunWorldPos;
      uniform vec3 uSunColor;
      uniform vec3 uAtmoColor;
      uniform float uNormalScale;
      uniform float uEmissiveStrength;
      uniform float uOceanSpecStrength;
      uniform float uAtmoEnabled;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      // Cotangent-frame tangent-space normal perturbation without precomputed vertex tangents
      vec3 perturbNormal(vec3 surfNorm, vec3 pos, vec2 uv, vec3 mapN) {
        vec3 q0 = dFdx(pos);
        vec3 q1 = dFdy(pos);
        vec2 st0 = dFdx(uv);
        vec2 st1 = dFdy(uv);
        vec3 N = normalize(surfNorm);
        vec3 q1perp = cross(q1, N);
        vec3 q0perp = cross(N, q0);
        vec3 T = q1perp * st0.x + q0perp * st1.x;
        vec3 B = q1perp * st0.y + q0perp * st1.y;
        float det = max(dot(T, T), dot(B, B));
        float scale = (det == 0.0) ? 0.0 : inversesqrt(det);
        return normalize(T * (mapN.x * scale) + B * (mapN.y * scale) + N * mapN.z);
      }

      // GGX / Trowbridge-Reitz NDF + Schlick Fresnel for realistic ocean glints & polar ice sheen
      float ggxSpecular(float NdotH, float NdotV, float NdotL, float rough) {
        float a = max(0.045, rough * rough);
        float a2 = a * a;
        float denom = (NdotH * NdotH * (a2 - 1.0) + 1.0);
        float D = a2 / (3.14159265 * denom * denom + 1e-5);
        float k = (rough + 1.0);
        k = (k * k) / 8.0;
        float Gv = NdotV / (NdotV * (1.0 - k) + k + 1e-5);
        float Gl = NdotL / (NdotL * (1.0 - k) + k + 1e-5);
        return D * Gv * Gl * 0.25;
      }

      void main() {
        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        float rough = clamp(texture2D(uRoughnessMap, vUv).r, 0.08, 0.98);
        float specMask = texture2D(uSpecMask, vUv).r;
        vec3 emissiveTex = texture2D(uEmissiveMap, vUv).rgb;

        vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
        mapN.xy *= uNormalScale * 1.18;

        vec3 Ngeom = normalize(vWorldNormal);
        vec3 N = perturbNormal(Ngeom, vWorldPos, vUv, mapN);

        vec3 L = normalize(uSunWorldPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 H = normalize(L + V);

        float ndlGeom = dot(Ngeom, L);
        float ndl = max(dot(N, L), 0.0);
        float ndv = max(dot(N, V), 0.001);
        float ndh = max(dot(N, H), 0.0);

        // Oren-Nayar inspired roughness-aware diffuse (chalky land vs crisp glassy oceans)
        float sig2 = rough * rough;
        float orenA = 1.0 - 0.5 * (sig2 / (sig2 + 0.33));
        float diffuseRaw = ndl * mix(1.0, orenA, 1.0 - specMask);
        float terminatorWrap = mix(0.22, 1.0, smoothstep(-0.24, 0.14, ndlGeom));
        float diffuseTerm = smoothstep(-0.08, 0.96, diffuseRaw) * terminatorWrap;

        // Animated cloud layer shadows projected subtly onto land & oceans
        float cloudShadow = 1.0;
        if (uHasClouds > 0.5) {
          vec2 cUv = vec2(fract(vUv.x + uCloudOffset), vUv.y);
          float cAlpha = texture2D(uCloudMap, cUv).a;
          cloudShadow = 1.0 - cAlpha * 0.46;
        }

        // GGX microfacet specular with Schlick Fresnel
        float F0 = mix(0.035, 0.022, specMask);
        float fresnel = F0 + (1.0 - F0) * pow(max(1.0 - max(dot(H, V), 0.0), 0.0), 5.0);
        float spec = ggxSpecular(ndh, ndv, max(ndl, 0.001), rough) * fresnel * specMask * uOceanSpecStrength;
        spec *= smoothstep(-0.04, 0.22, ndlGeom) * 2.8;

        // Warm Rayleigh sunset scattering across terminator (safe squared exponent — zero NaN!)
        float tBand = (ndlGeom - 0.035) * 6.2;
        float terminatorBand = exp(-(tBand * tBand)) * uAtmoEnabled;
        vec3 sunsetTint = mix(vec3(1.0, 0.42, 0.18), uSunColor, 0.32);

        // Deep space ambient + subtle distant cobalt Carina ionized-cavity bounce facing -Z/+Y
        float nebFacing = clamp(dot(Ngeom, normalize(vec3(0.0, 0.35, -0.94))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 ambient = albedo * mix(vec3(0.028, 0.038, 0.068), vec3(0.055, 0.095, 0.165), nebFacing * 0.55);

        // Direct solar illumination
        vec3 direct = (albedo * diffuseTerm * uSunColor * 1.48 + uSunColor * spec * 1.85) * cloudShadow;
        direct += albedo * sunsetTint * terminatorBand * 0.38;

        // Atmospheric Fresnel limb aerial perspective on day/twilight edge
        float atmoScatter = pow(max(1.0 - max(dot(Ngeom, V), 0.0), 0.0), 3.0) * smoothstep(-0.28, 0.55, ndlGeom) * uAtmoEnabled;
        vec3 limbCol = mix(uAtmoColor, uSunColor, 0.2) * atmoScatter * 0.92;

        // Night-side city lights / gently pulsing molten lava fissures
        float nightMask = smoothstep(0.18, -0.22, ndlGeom);
        float magmaPulse = 0.9 + 0.14 * sin(uTime * 1.8 + vUv.x * 24.0 + vUv.y * 16.0);
        vec3 nightGlow = emissiveTex * mix(0.28, 1.0, nightMask) * uEmissiveStrength * magmaPulse;

        vec3 color = ambient + direct + limbCol + nightGlow;
        gl_FragColor = vec4(color, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
  });
}

// 5. PLANETARY CLOUD LAYER SHADER (sun-lit scattering & terminator warm tint)
export function createCloudLayerMaterial(
  cloudMap: THREE.Texture,
  sunWorldPos: THREE.Vector3,
  sunColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCloudMap: { value: cloudMap },
      uSunWorldPos: { value: sunWorldPos.clone() },
      uSunColor: { value: sunColor.clone() },
      uOpacity: { value: 0.72 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uCloudMap;
      uniform vec3 uSunWorldPos;
      uniform vec3 uSunColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec4 c = texture2D(uCloudMap, vUv);
        if (c.a < 0.02) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunWorldPos - vWorldPos);
        float ndl = dot(N, L);
        float lit = smoothstep(-0.18, 0.48, ndl);
        // Safe squared sunset exponent (zero NaN!) + subtle silver-lining Mie backlight
        float st = (ndl - 0.025) * 7.2;
        float sunset = exp(-(st * st));
        float silver = pow(max(dot(-V, L), 0.0), 5.0) * smoothstep(-0.2, 0.35, ndl) * 0.35;

        vec3 base = c.rgb * (vec3(0.03, 0.045, 0.08) + uSunColor * (lit * 1.28 + silver));
        base += vec3(1.0, 0.46, 0.22) * sunset * 0.48;

        gl_FragColor = vec4(base, c.a * uOpacity * (0.35 + lit * 0.65));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

// 6. RAYLEIGH / MIE ATMOSPHERE SCATTERING HALO (sun-directional crescent glow)
export function createAtmosphereHaloMaterial(
  colorHex: number,
  sunWorldPos: THREE.Vector3,
  sunColor: THREE.Color,
  intensity = 1.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunWorldPos: { value: sunWorldPos.clone() },
      uSunColor: { value: sunColor.clone() },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uSunWorldPos;
      uniform vec3 uSunColor;
      uniform float uIntensity;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunWorldPos - vWorldPos);

        // BackSide outer shell: strongest glow hugging the planet's horizon edge
        float edge = clamp(dot(-N, V), 0.0, 1.0);
        float glow = pow(edge, 4.2);

        // Directional sun-side scattering + subtle Mie forward glow
        float sunWrap = smoothstep(-0.42, 0.72, dot(N, L));
        float mie = pow(max(dot(-V, L), 0.0), 6.0) * 0.48;

        vec3 tint = mix(uColor, uSunColor, clamp(mie * 0.65, 0.0, 0.55));
        float alpha = glow * (0.14 + sunWrap * 0.96 + mie) * uIntensity;

        gl_FragColor = vec4(tint * (1.15 + mie), clamp(alpha, 0.0, 0.92));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

// 7. PLANETARY RING SHADER (analytic ray-sphere planet shadow casting + Mie phase scatter!)
export function createRingMaterial(
  ringTex: THREE.Texture,
  planetWorldPos: THREE.Vector3,
  planetRadius: number,
  innerRadius: number,
  outerRadius: number,
  sunWorldPos: THREE.Vector3,
  sunColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingTex: { value: ringTex },
      uPlanetPos: { value: planetWorldPos.clone() },
      uPlanetRadius: { value: planetRadius },
      uInnerRadius: { value: innerRadius },
      uOuterRadius: { value: outerRadius },
      uSunWorldPos: { value: sunWorldPos.clone() },
      uSunColor: { value: sunColor.clone() },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldPos;
      varying float vRadialDist;

      void main() {
        vRadialDist = length(position.xy);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uRingTex;
      uniform vec3 uPlanetPos;
      uniform float uPlanetRadius;
      uniform float uInnerRadius;
      uniform float uOuterRadius;
      uniform vec3 uSunWorldPos;
      uniform vec3 uSunColor;
      varying vec3 vWorldPos;
      varying float vRadialDist;

      void main() {
        float t = clamp((vRadialDist - uInnerRadius) / (uOuterRadius - uInnerRadius), 0.0, 1.0);
        vec4 ringSample = texture2D(uRingTex, vec2(t, 0.5));
        if (ringSample.a < 0.01) discard;

        // Analytic ray-sphere eclipse shadow from parent planet onto the ring plane + warm atmospheric penumbra
        vec3 toSun = normalize(uSunWorldPos - vWorldPos);
        vec3 rel = vWorldPos - uPlanetPos;
        float proj = dot(rel, toSun);
        float shadow = 1.0;
        vec3 penumbraTint = vec3(1.0);
        if (proj < 0.0) {
          float perpDist = length(rel - toSun * proj);
          shadow = smoothstep(uPlanetRadius * 0.93, uPlanetRadius * 1.09, perpDist);
          float edge = smoothstep(uPlanetRadius * 0.93, uPlanetRadius * 1.01, perpDist) * (1.0 - smoothstep(uPlanetRadius * 1.01, uPlanetRadius * 1.12, perpDist));
          penumbraTint = mix(vec3(1.0), vec3(1.0, 0.56, 0.34), edge * 0.55);
        }

        // Subtle Mie phase angle forward scattering when backlit by star
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float phaseBoost = 0.78 + 0.68 * pow(max(dot(-viewDir, toSun), 0.0), 3.0);

        // Micro-ringlet sparkle variation from radial harmonic interference
        float wave = 0.94 + 0.06 * sin(t * 280.0);
        vec3 litCol = ringSample.rgb * wave * (vec3(0.045, 0.06, 0.095) + uSunColor * penumbraTint * shadow * phaseBoost * 1.32);
        gl_FragColor = vec4(litCol, ringSample.a * 0.92);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

// 8. IONIZED ENGINE PLUME SHADER (Mach diamond core + dynamic throttle stretch)
export function createEnginePlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uThrust: { value: 0.35 },
      uColorCore: { value: new THREE.Color(0xcffff6) },
      uColorOuter: { value: new THREE.Color(0x28b8ff) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform float uThrust;
      uniform vec3 uColorCore;
      uniform vec3 uColorOuter;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float edge = clamp(abs(dot(normalize(vNormalW), viewDir)), 0.0, 1.0);

        // vUv.y: 1 near nozzle -> 0 at tip (ConeGeometry UV)
        float along = 1.0 - vUv.y;
        float shock = 0.72 + 0.28 * sin(along * 26.0 - uTime * 38.0);
        float fadeTail = smoothstep(1.0, 0.12, along);
        float fadeNozzle = smoothstep(0.0, 0.08, along);

        float alpha = fadeTail * fadeNozzle * pow(edge, 1.15) * shock * (0.45 + uThrust * 0.55);
        vec3 col = mix(uColorOuter, uColorCore, pow(edge, 1.8) * fadeTail * (0.65 + uThrust * 0.35));

        gl_FragColor = vec4(col * (1.2 + uThrust * 1.4), clamp(alpha, 0.0, 1.0));
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// 9. FILM FINISH POST-PROCESSING SHADER (CAS-inspired subtle sharpening, vignette, micro chromatic aberration, anti-banding dither)
export const FilmFinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSharpen: { value: 0.2 },
    uVignette: { value: 0.32 },
    uChromatic: { value: 0.0012 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSharpen;
    uniform float uVignette;
    uniform float uChromatic;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 center = vUv - 0.5;
      float distSq = dot(center, center);

      // Subtle edge-only lateral chromatic aberration (simulates precision optics)
      vec2 caOffset = center * distSq * uChromatic * 4.0;
      float r = texture2D(tDiffuse, vUv + caOffset).r;
      vec4 cCenter = texture2D(tDiffuse, vUv);
      float b = texture2D(tDiffuse, vUv - caOffset).b;
      vec3 color = vec3(r, cCenter.g, b);

      // Subtle Contrast-Adaptive Unsharp Mask (avoids ringing on bright stars)
      if (uSharpen > 0.001) {
        vec2 texel = 1.0 / uResolution;
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        vec3 blur = (n + s + e + w) * 0.25;
        vec3 detail = color - blur;
        float lum = dot(color, vec3(0.299, 0.587, 0.114));
        // Protect bright star highlights from harsh halos
        float weight = (1.0 - smoothstep(0.65, 1.0, lum)) * uSharpen;
        color = max(vec3(0.0), color + detail * weight);
      }

      // Gentle optical vignette
      float vig = 1.0 - distSq * uVignette * 1.45;
      color *= clamp(vig, 0.45, 1.0);

      // Minimal 8-bit anti-banding dither (eliminates dark space gradient steps)
      float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
      color += dither;

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

// 10. PROCEDURAL 3D PBR ASTEROID MATERIAL (triplanar regolith/basalt grain, crater micro-normals, vertex AO, crisp vacuum terminator)
export function createAsteroidMaterial(
  sunWorldPos: THREE.Vector3,
  sunColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunWorldPos: { value: sunWorldPos.clone() },
      uSunColor: { value: sunColor.clone() },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;
      varying float vAo;
      varying vec3 vInstColor;

      void main() {
        vLocalPos = position;
        // Baked crater crevice AO stored in vertex color R if present, else neutral 1.0
        #ifdef USE_COLOR
          vAo = color.r;
        #else
          vAo = 1.0;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vInstColor = instanceColor;
        #else
          vInstColor = vec3(1.0);
        #endif

        vec4 worldPos = vec4(position, 1.0);
        vec3 transformedNormal = normal;
        #ifdef USE_INSTANCING
          worldPos = instanceMatrix * worldPos;
          transformedNormal = mat3(instanceMatrix) * transformedNormal;
        #endif
        worldPos = modelMatrix * worldPos;
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * transformedNormal);

        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunWorldPos;
      uniform vec3 uSunColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;
      varying float vAo;
      varying vec3 vInstColor;

      ${GLSL_NOISE_3D}

      void main() {
        // Pure 3D procedural regolith & basalt strata (zero UV stretching/seams!)
        vec3 p = vLocalPos * 4.8;
        float strata = fbm3(p * vec3(1.0, 2.2, 1.0));
        float grain = fbm3Light(p * 3.8 + vec3(strata * 0.8));
        float speckle = vnoise3(p * 18.0);

        // Derivative bump perturbation for razor-sharp craggy rock micro-relief
        float h = strata * 0.5 + grain * 0.38 + speckle * 0.12;
        vec3 dPosX = dFdx(vWorldPos);
        vec3 dPosY = dFdy(vWorldPos);
        float dHx = dFdx(h);
        float dHy = dFdy(h);
        vec3 Ngeom = normalize(vWorldNormal);
        vec3 r1 = cross(dPosY, Ngeom);
        vec3 r2 = cross(Ngeom, dPosX);
        float det = max(dot(dPosX, r1), 1e-6);
        vec3 surfGrad = (r1 * dHx + r2 * dHy) * (0.42 / det);
        vec3 N = normalize(Ngeom - surfGrad);

        vec3 L = normalize(uSunWorldPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 H = normalize(L + V);

        // Rocky carbonaceous / silicate asteroid albedo with subtle mineral sparkle
        vec3 baseDark = vec3(0.16, 0.145, 0.135);
        vec3 baseMid = vec3(0.38, 0.35, 0.32);
        vec3 baseLight = vec3(0.56, 0.51, 0.45);
        vec3 albedo = mix(baseDark, baseMid, smoothstep(0.22, 0.65, strata));
        albedo = mix(albedo, baseLight, smoothstep(0.62, 0.92, grain));
        albedo *= vInstColor * (0.72 + 0.32 * vAo);

        float ndlGeom = dot(Ngeom, L);
        float ndl = max(dot(N, L), 0.0);
        // Hard vacuum shadow terminator softened slightly by dusty regolith backscatter
        float lit = ndl * smoothstep(-0.08, 0.18, ndlGeom);
        float metalFleck = smoothstep(0.84, 0.97, speckle) * pow(max(dot(N, H), 0.0), 28.0) * lit * 0.65;

        // Subtle cool distant ionized nebula rim fill on shadowed face so asteroids never vanish to flat black
        float nebRim = clamp(dot(Ngeom, normalize(vec3(0.0, 0.4, -0.92))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 ambient = albedo * mix(vec3(0.025, 0.032, 0.048), vec3(0.058, 0.088, 0.145), nebRim * 0.65) * vAo;

        vec3 col = ambient + albedo * uSunColor * lit * 1.65 + uSunColor * metalFleck;
        gl_FragColor = vec4(col, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
    vertexColors: true,
  });
}
