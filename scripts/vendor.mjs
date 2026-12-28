// Kopiert die Browser-Bibliotheken aus node_modules nach public/vendor (kein Build-Schritt nötig).
import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('public/vendor', { recursive: true, force: true });
mkdirSync('public/vendor/three/addons', { recursive: true });
for (const f of ['three.module.js', 'three.core.js']) cpSync(`node_modules/three/build/${f}`, `public/vendor/three/${f}`);
for (const d of ['postprocessing', 'shaders', 'environments', 'geometries', 'utils', 'math', 'lights', 'objects'])
  cpSync(`node_modules/three/examples/jsm/${d}`, `public/vendor/three/addons/${d}`, { recursive: true });
cpSync('node_modules/three/LICENSE', 'public/vendor/three/LICENSE');
cpSync('node_modules/chess.js/dist/esm/chess.js', 'public/vendor/chess.js');
cpSync('node_modules/chess.js/LICENSE', 'public/vendor/chess.LICENSE');
