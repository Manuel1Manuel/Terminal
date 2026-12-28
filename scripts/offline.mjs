// Schreibt Dateiliste und Fassung in public/sw.js. Nach jeder Änderung unter public/ ausführen: npm run offline
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const WURZEL = new URL('../public/', import.meta.url);
const NIE = [/^_headers$/, /^sw\.js$/, /\.md$/, /\.txt$/, /LICENSE$/, /^vendor\/three\/addons\/(?!postprocessing\/Pass\.js$)/];

export function dateien() {
  return readdirSync(WURZEL, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `${e.parentPath}/${e.name}`.replaceAll('\\', '/').split('/public/').pop().replace(/^\/+/, ''))
    .filter((p) => !NIE.some((r) => r.test(p)))
    .sort();
}

/** Kopf von sw.js: Prüfsumme über alle Inhalte, damit jede Änderung eine neue Fassung ergibt. */
export function kopf() {
  const summe = createHash('sha256');
  const liste = dateien();
  for (const p of liste) summe.update(p).update('\0').update(readFileSync(new URL(p, WURZEL)));
  const wege = liste.map((p) => (p === 'index.html' ? '/' : `/${p}`));
  return `const FASSUNG = '${summe.digest('hex').slice(0, 16)}';\nconst DATEIEN = ${JSON.stringify(wege, null, 1)};\n`;
}

const ANFANG = '// --- erzeugt von scripts/offline.mjs ---\n';
const ENDE = '// --- Ende ---\n';

export function sollFassung(text) {
  const a = text.indexOf(ANFANG) + ANFANG.length;
  const b = text.indexOf(ENDE);
  return text.slice(0, a) + kopf() + text.slice(b);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const ziel = new URL('sw.js', WURZEL);
  writeFileSync(ziel, sollFassung(readFileSync(ziel, 'utf8')));
  console.log('public/sw.js aktualisiert');
}
