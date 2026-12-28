// Schachfiguren im Staunton-Stil. Geometrie je Typ geteilt, Maserung und
// Drehung unterscheiden sich je Exemplar, alle Holzmaterialien teilen sich
// ein einziges Shader-Programm.
import * as THREE from 'three';
import { DETAIL } from './pieces-geometry.js';
import { buildTurned, DIMENSIONS } from './pieces-turned.js';
import { buildKnight } from './pieces-knight.js';
import { WoodMaterial, WOODS, createNoiseVolume, makeRandom } from './pieces-wood.js';

const VARIANTS = 8; // unterschiedliche Holzstücke je Farbe

const FINISH = {
  high: { clearcoat: 0.75, clearcoatRoughness: 0.13, roughness: 0.42 },
  medium: { clearcoat: 0.75, clearcoatRoughness: 0.13, roughness: 0.42 },
  low: { clearcoat: 0, clearcoatRoughness: 0, roughness: 0.27 },
};

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * @returns {Promise<{ create(type: string, color: 'w'|'b'): THREE.Object3D, dispose(): void }>}
 * create() liefert eine Gruppe (Ursprung = Mitte der Standfläche) mit genau
 * einem Mesh. Die Exemplar-Drehung sitzt am Mesh, die Gruppe selbst ist
 * unverdreht und darf frei bewegt werden. Der Springer blickt zum Gegner:
 * Weiß nach -z, Schwarz nach +z.
 */
export async function createPieceFactory({ renderer, quality = 'high' } = {}) {
  const detail = DETAIL[quality] ?? DETAIL.high;
  const finish = FINISH[quality] ?? FINISH.high;

  const geometries = {};
  for (const type of ['p', 'r', 'b', 'q', 'k']) {
    geometries[type] = buildTurned(type, detail);
    await nextTask();
  }
  geometries.n = buildKnight(detail);
  await nextTask();

  const volume = createNoiseVolume();
  if (renderer) renderer.initTexture(volume);

  const materials = { w: [], b: [] };
  const random = makeRandom(20240517);
  for (const color of ['w', 'b']) {
    for (let i = 0; i < VARIANTS; i++) {
      const material = new WoodMaterial({
        volume,
        wood: color === 'w' ? WOODS.boxwood : WOODS.ebony,
        offset: new THREE.Vector3((random() - 0.5) * 46, random() * 1500, (random() - 0.5) * 46),
        tint: 0.95 + random() * 0.1,
        simple: quality === 'low',
        ...finish,
      });
      material.name = `holz-${color}-${i}`;
      materials[color].push(material);
    }
  }

  const counters = {};
  function create(type, color) {
    const geometry = geometries[type];
    if (!geometry) throw new Error(`Unbekannte Figur: ${type}`);
    const key = type + color;
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const set = materials[color === 'w' ? 'w' : 'b'];
    // Benachbarte gleiche Figuren bekommen nie dasselbe Holzstück.
    const mesh = new THREE.Mesh(geometry, set[(n * 3 + 'pnbrqk'.indexOf(type)) % VARIANTS]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const rand = makeRandom(n * 7919 + key.charCodeAt(0) * 131 + key.charCodeAt(1));
    const facing = color === 'w' ? 0 : Math.PI;
    if (type === 'n') mesh.rotation.y = facing + (rand() - 0.5) * 0.10;
    else if (type === 'k') mesh.rotation.y = facing + (rand() - 0.5) * 0.12;
    else if (type === 'b') mesh.rotation.y = facing + (n % 2 ? 0.35 : Math.PI - 0.35) + (rand() - 0.5) * 0.3;
    else mesh.rotation.y = rand() * Math.PI * 2;

    const object = new THREE.Group();
    object.name = `figur-${color}${type}`;
    object.add(mesh);
    const size = DIMENSIONS[type];
    object.userData = { type, color, height: size.height / 1000, radius: size.radius / 1000 };
    return object;
  }

  function dispose() {
    for (const g of Object.values(geometries)) g.dispose();
    for (const m of [...materials.w, ...materials.b]) m.dispose();
    volume.dispose();
  }

  return { create, dispose };
}
