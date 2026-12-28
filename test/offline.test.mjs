import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dateien, sollFassung } from '../scripts/offline.mjs';

const lies = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

test('sw.js kennt alle Spieldateien in der aktuellen Fassung (sonst: npm run offline)', () => {
  const ist = lies('sw.js');
  assert.ok(ist === sollFassung(ist), 'public/sw.js ist veraltet, bitte "npm run offline" ausführen');
});

test('Jeder Import und jede Datei der Startseite ist offline vorhanden', () => {
  const liste = new Set(dateien());
  for (const p of liste) {
    if (!p.endsWith('.js') || p.startsWith('vendor/')) continue;
    for (const [, ziel] of lies(p).matchAll(/(?:from\s*|import\s*\(?\s*|new URL\(\s*)['"]([^'"]+\.js)['"]/g)) {
      const weg = ziel.startsWith('three/addons/') ? `vendor/${ziel}` : ziel.startsWith('/') ? ziel.slice(1) : ziel === 'chess.js' ? 'vendor/chess.js' : new URL(ziel, `http://x/${p}`).pathname.slice(1);
      if (existsSync(new URL(`../public/${weg}`, import.meta.url))) assert.ok(liste.has(weg), `${p} braucht ${weg}`);
      else assert.fail(`${p}: ${weg} fehlt`);
    }
  }
  for (const [, weg] of lies('index.html').matchAll(/(?:href|src)="\/([^"]+)"/g)) assert.ok(liste.has(weg), weg);
});
