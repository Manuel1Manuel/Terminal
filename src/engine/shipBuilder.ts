import * as THREE from 'three';
import { generateShipHullTextures } from './proceduralTextures';
import { createEnginePlumeMaterial } from './shaders';

export interface StarshipRig {
  group: THREE.Group;
  update: (elapsed: number, thrust01: number, isBoosting: boolean) => void;
  dispose: () => void;
}

export function buildStarship(anisotropy: number, starGlowTex: THREE.Texture): StarshipRig {
  const group = new THREE.Group();
  const hullMaps = generateShipHullTextures(anisotropy);
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Distinct PBR material library (varied roughness & metalness across adjacent parts)
  const hullMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xaec2ce,
      map: hullMaps.map,
      normalMap: hullMaps.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: hullMaps.roughnessMap,
      roughness: 0.42,
      metalness: 0.88,
      envMapIntensity: 1.35,
    })
  );

  const ceramicWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9e3e8,
      roughness: 0.34,
      metalness: 0.22,
      envMapIntensity: 1.1,
    })
  );

  const carbonDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d2630,
      roughness: 0.62,
      metalness: 0.72,
      envMapIntensity: 1.0,
    })
  );

  const nozzleAlloyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x454e59,
      roughness: 0.28,
      metalness: 0.94,
      envMapIntensity: 1.45,
    })
  );

  const goldFoilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc99c4e,
      roughness: 0.32,
      metalness: 0.95,
      envMapIntensity: 1.4,
    })
  );

  const canopyGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x17445c,
      metalness: 0.15,
      roughness: 0.08,
      transparent: true,
      opacity: 0.82,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      ior: 1.52,
      reflectivity: 1.0,
      envMapIntensity: 1.75,
    })
  );

  const ionCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xbafff4,
    })
  );

  const hudGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x55ffe0,
    })
  );

  const armorPanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x557184,
      roughness: 0.3,
      metalness: 0.82,
      emissive: 0x102b3c,
      emissiveIntensity: 0.55,
    })
  );
  const cyanTrimMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x4ce9ff,
    })
  );

  const portLightMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff4b42 }));
  const starboardLightMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x44f59f }));

  // 1. Primary sculpted fuselage using LatheGeometry (tapered aerodynamic spine)
  const fuselageProfile = [
    new THREE.Vector2(0.001, -4.15),
    new THREE.Vector2(0.18, -3.7),
    new THREE.Vector2(0.36, -2.85),
    new THREE.Vector2(0.56, -1.6),
    new THREE.Vector2(0.72, -0.3),
    new THREE.Vector2(0.78, 1.15),
    new THREE.Vector2(0.68, 2.25),
    new THREE.Vector2(0.52, 2.75),
    new THREE.Vector2(0.001, 2.82),
  ];
  const fuselageGeo = trackGeo(new THREE.LatheGeometry(fuselageProfile, 28));
  fuselageGeo.rotateX(Math.PI / 2);
  fuselageGeo.scale(1.16, 0.72, 1.0);
  const fuselage = new THREE.Mesh(fuselageGeo, hullMat);
  group.add(fuselage);

  // Dorsal ceramic aero fairing ridge
  const spineGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.24, 3.8));
  const spine = new THREE.Mesh(spineGeo, ceramicWhiteMat);
  spine.position.set(0, 0.44, 0.6);
  group.add(spine);

  // Forward sensor nose ring collar
  const noseCollarGeo = trackGeo(new THREE.TorusGeometry(0.32, 0.045, 10, 24));
  const noseCollar = new THREE.Mesh(noseCollarGeo, carbonDarkMat);
  noseCollar.position.set(0, 0, -2.92);
  group.add(noseCollar);

  // Forward thermal probe mast
  const probeGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.032, 0.85, 8));
  probeGeo.rotateX(Math.PI / 2);
  const probe = new THREE.Mesh(probeGeo, nozzleAlloyMat);
  probe.position.set(0, 0, -4.45);
  group.add(probe);

  // Recessed ventral docking / utility bay
  const bellyGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.26, 2.65));
  const belly = new THREE.Mesh(bellyGeo, carbonDarkMat);
  belly.position.set(0, -0.34, 0.45);
  group.add(belly);

  // Gold thermal foil shielding collar near engine section
  const foilGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.36, 0.68));
  const foil = new THREE.Mesh(foilGeo, goldFoilMat);
  foil.position.set(0, -0.05, 1.88);
  group.add(foil);

  // 2. Cockpit canopy + internal console glow + multi-strut titanium frame
  const canopyGeo = trackGeo(new THREE.SphereGeometry(0.5, 28, 18));
  canopyGeo.scale(0.86, 0.68, 1.68);
  const canopy = new THREE.Mesh(canopyGeo, canopyGlassMat);
  canopy.position.set(0, 0.42, -0.82);
  group.add(canopy);

  const consoleGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.14, 0.32));
  const consoleMesh = new THREE.Mesh(consoleGeo, hudGlowMat);
  consoleMesh.position.set(0, 0.27, -1.18);
  group.add(consoleMesh);

  for (const offset of [-0.36, 0.36]) {
    const strutGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.24, 1.35));
    const strut = new THREE.Mesh(strutGeo, carbonDarkMat);
    strut.position.set(offset, 0.44, -0.78);
    strut.rotation.z = offset > 0 ? 0.42 : -0.42;
    strut.rotation.x = 0.08;
    group.add(strut);
  }
  const archGeo = trackGeo(new THREE.TorusGeometry(0.43, 0.032, 8, 20, Math.PI));
  const arch = new THREE.Mesh(archGeo, ceramicWhiteMat);
  arch.position.set(0, 0.36, -0.35);
  arch.rotation.y = 0;
  group.add(arch);

  // 3. Beveled Extruded Swept Delta Wings + Winglets + Engine Nacelles
  const plumeMaterials: THREE.ShaderMaterial[] = [];
  const plumeMeshes: THREE.Mesh[] = [];
  const coreSprites: THREE.Sprite[] = [];
  const strobeSprites: THREE.Sprite[] = [];

  for (const side of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -1.25);
    wingShape.lineTo(side * 3.1, 0.85);
    wingShape.lineTo(side * 3.32, 1.38);
    wingShape.lineTo(side * 1.92, 1.55);
    wingShape.lineTo(0, 1.35);
    wingShape.closePath();

    const wingGeo = trackGeo(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.1,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.045,
        bevelSegments: 2,
      })
    );
    wingGeo.rotateX(Math.PI / 2);
    const wing = new THREE.Mesh(wingGeo, hullMat);
    wing.position.set(side * 0.54, 0.04, 0.65);
    group.add(wing);

    // Raised armored wing panels and a luminous leading-edge accent give the broad wings more depth.
    const panelShape = new THREE.Shape();
    panelShape.moveTo(side * 0.38, -0.68);
    panelShape.lineTo(side * 2.56, 0.77);
    panelShape.lineTo(side * 2.88, 1.06);
    panelShape.lineTo(side * 1.56, 1.18);
    panelShape.lineTo(side * 0.46, 0.89);
    panelShape.closePath();
    const panelGeo = trackGeo(
      new THREE.ExtrudeGeometry(panelShape, {
        depth: 0.025,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.018,
        bevelSegments: 1,
      })
    );
    panelGeo.rotateX(Math.PI / 2);
    const panel = new THREE.Mesh(panelGeo, armorPanelMat);
    panel.position.set(side * 0.54, 0.07, 0.65);
    group.add(panel);

    const wingTraceGeo = trackGeo(new THREE.BoxGeometry(0.035, 0.025, 2.15));
    const wingTrace = new THREE.Mesh(wingTraceGeo, cyanTrimMat);
    wingTrace.position.set(side * 2.05, 0.065, 0.05);
    wingTrace.rotation.y = -side * 0.92;
    group.add(wingTrace);

    const wingSignal = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.075, 12, 10)),
      side < 0 ? portLightMat : starboardLightMat
    );
    wingSignal.position.set(side * 2.78, 0.11, 0.86);
    group.add(wingSignal);

    // Leading-edge dark carbon thermal tile strip
    const tileGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.075, 2.75));
    const tile = new THREE.Mesh(tileGeo, carbonDarkMat);
    tile.position.set(side * 1.98, 0.01, 0.68);
    tile.rotation.y = -side * 0.92;
    group.add(tile);

    // Angled canted winglet stabilizer
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(0.85, 0);
    finShape.lineTo(1.2, 0.82);
    finShape.lineTo(0.68, 0.82);
    finShape.closePath();
    const finGeo = trackGeo(
      new THREE.ExtrudeGeometry(finShape, {
        depth: 0.045,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 1,
      })
    );
    finGeo.rotateY(Math.PI / 2);
    const fin = new THREE.Mesh(finGeo, ceramicWhiteMat);
    fin.position.set(side * 3.68, 0.04, 2.02);
    fin.rotation.z = -side * 0.28;
    group.add(fin);

    // Navigation light tip (red port / green starboard)
    const tipGeo = trackGeo(new THREE.SphereGeometry(0.065, 10, 8));
    const tipLight = new THREE.Mesh(tipGeo, side < 0 ? portLightMat : starboardLightMat);
    tipLight.position.set(side * 3.92, 0.78, 1.48);
    group.add(tipLight);

    const strobeMat = trackMat(
      new THREE.SpriteMaterial({
        map: starGlowTex,
        color: side < 0 ? 0xff4b42 : 0x44f59f,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const strobe = new THREE.Sprite(strobeMat);
    strobe.position.set(side * 3.92, 0.78, 1.48);
    strobe.scale.set(0.65, 0.65, 1);
    group.add(strobe);
    strobeSprites.push(strobe);

    // Lateral twin engine nacelle pod
    const podGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 2.35, 18));
    podGeo.rotateX(Math.PI / 2);
    const pod = new THREE.Mesh(podGeo, carbonDarkMat);
    pod.position.set(side * 0.96, -0.02, 1.35);
    group.add(pod);

    const intakeGeo = trackGeo(new THREE.TorusGeometry(0.3, 0.045, 10, 20));
    const intake = new THREE.Mesh(intakeGeo, ceramicWhiteMat);
    intake.position.set(side * 0.96, -0.02, 0.2);
    group.add(intake);

    // Gimbaled thruster bell (LatheGeometry)
    const bellProfile = [
      new THREE.Vector2(0.24, 0),
      new THREE.Vector2(0.29, 0.18),
      new THREE.Vector2(0.22, 0.42),
      new THREE.Vector2(0.31, 0.68),
      new THREE.Vector2(0.28, 0.72),
    ];
    const bellGeo = trackGeo(new THREE.LatheGeometry(bellProfile, 20));
    bellGeo.rotateX(Math.PI / 2);
    const bell = new THREE.Mesh(bellGeo, nozzleAlloyMat);
    bell.position.set(side * 0.96, -0.02, 2.48);
    group.add(bell);

    // Ionized thruster core disc inside bell
    const coreGeo = trackGeo(new THREE.CircleGeometry(0.22, 16));
    const core = new THREE.Mesh(coreGeo, ionCoreMat);
    core.position.set(side * 0.96, -0.02, 2.95);
    group.add(core);

    const nozzleRimGeo = trackGeo(new THREE.TorusGeometry(0.31, 0.045, 10, 28));
    const nozzleRim = new THREE.Mesh(nozzleRimGeo, goldFoilMat);
    nozzleRim.position.set(side * 0.96, -0.02, 2.78);
    group.add(nozzleRim);
    const nozzleInnerGeo = trackGeo(new THREE.TorusGeometry(0.22, 0.025, 8, 24));
    const nozzleInner = new THREE.Mesh(nozzleInnerGeo, cyanTrimMat);
    nozzleInner.position.set(side * 0.96, -0.02, 2.91);
    group.add(nozzleInner);

    // Volumetric engine flare sprite at nozzle mouth
    const flareMat = trackMat(
      new THREE.SpriteMaterial({
        map: starGlowTex,
        color: 0x5eeeff,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const flare = new THREE.Sprite(flareMat);
    flare.position.set(side * 0.96, -0.02, 3.22);
    flare.scale.set(1.65, 1.65, 1);
    group.add(flare);
    coreSprites.push(flare);

    // Custom GLSL ionized Mach-shock plasma cone plume
    const plumeGeo = trackGeo(new THREE.ConeGeometry(0.26, 2.8, 18, 8, true));
    plumeGeo.translate(0, -1.4, 0);
    plumeGeo.rotateX(-Math.PI / 2);
    const plumeMat = trackMat(createEnginePlumeMaterial());
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(side * 0.96, -0.02, 3.05);
    group.add(plume);
    plumeMaterials.push(plumeMat);
    plumeMeshes.push(plume);
  }

  // Dorsal tail stabilizer & communication antenna
  const tailGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.72, 1.25));
  const tail = new THREE.Mesh(tailGeo, ceramicWhiteMat);
  tail.position.set(0, 0.74, 2.15);
  tail.rotation.x = -0.35;
  group.add(tail);

  const dishGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.04, 0.14, 16));
  const dish = new THREE.Mesh(dishGeo, goldFoilMat);
  dish.position.set(-0.34, 0.42, 1.05);
  dish.rotation.x = 0.25;
  group.add(dish);

  // Fine dorsal armor plates catch the environment reflections along the fuselage spine.
  for (const [z, length] of [[-1.42, 0.58], [-0.48, 0.72], [0.52, 0.78], [1.48, 0.42]] as const) {
    const plateGeo = trackGeo(new THREE.BoxGeometry(0.3, 0.055, length));
    const plate = new THREE.Mesh(plateGeo, armorPanelMat);
    plate.position.set(0, 0.575, z);
    group.add(plate);
  }

  // Local engine bounce lights illuminating ship hull & wing trailing edges
  const engineBounce = new THREE.PointLight(0x3cbdff, 34, 48, 2);
  engineBounce.position.set(0, 0.1, 4.4);
  group.add(engineBounce);

  const cockpitRim = new THREE.PointLight(0x52ffde, 4.5, 14, 2);
  cockpitRim.position.set(0, 0.8, -0.9);
  group.add(cockpitRim);

  const update = (elapsed: number, thrust01: number, isBoosting: boolean) => {
    const t = Math.max(0.08, thrust01);
    const flicker = 0.92 + Math.sin(elapsed * 32) * 0.05 + Math.cos(elapsed * 47) * 0.03;
    const lenScale = (0.48 + t * 0.98 + (isBoosting ? 0.45 : 0)) * flicker;

    for (let i = 0; i < plumeMeshes.length; i++) {
      plumeMeshes[i].scale.set(0.88 + t * 0.28, 0.88 + t * 0.28, lenScale);
      plumeMaterials[i].uniforms.uTime.value = elapsed;
      plumeMaterials[i].uniforms.uThrust.value = isBoosting ? Math.min(1, t + 0.35) : t;
      const spriteSize = (1.1 + t * 1.15 + (isBoosting ? 0.65 : 0)) * flicker;
      coreSprites[i].scale.set(spriteSize, spriteSize, 1);
      coreSprites[i].material.opacity = 0.48 + t * 0.42;
    }

    // Aerospace navigation strobe pulse (clean slow blink)
    const blink = Math.sin(elapsed * 3.1) > 0.72 ? 1.0 : 0.35;
    for (const s of strobeSprites) {
      s.material.opacity = blink * 0.82;
    }

    engineBounce.intensity = (14 + t * 38 + (isBoosting ? 24 : 0)) * flicker;
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    hullMaps.map.dispose();
    hullMaps.normalMap.dispose();
    hullMaps.roughnessMap.dispose();
  };

  return { group, update, dispose };
}
