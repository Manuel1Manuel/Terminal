// Offline-Betrieb: legt alle Spieldateien beim ersten Besuch im Gerät ab und liefert sie danach von dort.
// Eine Fassung wird immer vollständig geladen, bevor sie gilt; alte und neue Dateien mischen sich nie.
// --- erzeugt von scripts/offline.mjs ---
const FASSUNG = '076e84218a97327b';
const DATEIEN = [
 "/css/board2d.css",
 "/css/icon-180.png",
 "/css/icon-512.png",
 "/css/icon.svg",
 "/css/konto.css",
 "/css/manifest.webmanifest",
 "/css/overlay.css",
 "/",
 "/js/audio/sound.js",
 "/js/bots/book.js",
 "/js/bots/bot-worker.js",
 "/js/bots/bots.js",
 "/js/bots/brain.js",
 "/js/bots/engine.js",
 "/js/bots/personas.js",
 "/js/game/brett.js",
 "/js/game/regeln.js",
 "/js/game/speicher.js",
 "/js/game/spiel.js",
 "/js/game/uhr.js",
 "/js/gfx/board.js",
 "/js/gfx/pieces-clock.js",
 "/js/gfx/pieces-geometry.js",
 "/js/gfx/pieces-knight.js",
 "/js/gfx/pieces-turned.js",
 "/js/gfx/pieces-wood.js",
 "/js/gfx/pieces.js",
 "/js/gfx/room-bake.js",
 "/js/gfx/room-furniture.js",
 "/js/gfx/room-geo.js",
 "/js/gfx/room-glsl.js",
 "/js/gfx/room-material.js",
 "/js/gfx/room-outside.js",
 "/js/gfx/room-textures.js",
 "/js/gfx/room.js",
 "/js/gfx/stage-camera.js",
 "/js/gfx/stage-input.js",
 "/js/gfx/stage-marks.js",
 "/js/gfx/stage-math.js",
 "/js/gfx/stage-physics.js",
 "/js/gfx/stage-pieces.js",
 "/js/gfx/stage-render.js",
 "/js/gfx/stage.js",
 "/js/konto/konto.js",
 "/js/main.js",
 "/js/net/online.js",
 "/js/offline.js",
 "/js/ui/board2d.js",
 "/js/ui/dialoge.js",
 "/js/ui/dom.js",
 "/js/ui/einstellungen.js",
 "/js/ui/figuren2d.js",
 "/js/ui/menue.js",
 "/js/ui/overlay.js",
 "/js/ui/spiel.js",
 "/js/ui/symbole.js",
 "/js/ui/uhr.js",
 "/sounds/clack-1.wav",
 "/sounds/clack-2.wav",
 "/sounds/clack-3.wav",
 "/sounds/clack-4.wav",
 "/sounds/clack-5.wav",
 "/sounds/clock-1.wav",
 "/sounds/clock-2.wav",
 "/sounds/clock-3.wav",
 "/sounds/drop-1.wav",
 "/sounds/drop-2.wav",
 "/sounds/drop-3.wav",
 "/sounds/drop-4.wav",
 "/sounds/drop-5.wav",
 "/sounds/pick-1.mp3",
 "/sounds/pick-2.mp3",
 "/sounds/pick-3.mp3",
 "/sounds/pick-4.mp3",
 "/sounds/place-leicht-1.wav",
 "/sounds/place-leicht-2.wav",
 "/sounds/place-leicht-3.wav",
 "/sounds/place-leicht-4.wav",
 "/sounds/place-leicht-5.wav",
 "/sounds/place-schwer-1.wav",
 "/sounds/place-schwer-2.wav",
 "/sounds/place-schwer-3.wav",
 "/sounds/place-schwer-4.wav",
 "/sounds/place-schwer-5.wav",
 "/sounds/slide-1.mp3",
 "/sounds/slide-2.mp3",
 "/sounds/slide-3.mp3",
 "/sounds/step-1.mp3",
 "/sounds/step-2.mp3",
 "/sounds/step-3.mp3",
 "/sounds/step-4.mp3",
 "/sounds/step-5.mp3",
 "/sounds/step-6.mp3",
 "/sounds/tick-1.wav",
 "/sounds/tick-2.wav",
 "/sounds/tick-3.wav",
 "/sounds/tick-4.wav",
 "/sounds/topple-1.mp3",
 "/sounds/topple-2.mp3",
 "/sounds/topple-3.mp3",
 "/sounds/ui-1.wav",
 "/sounds/ui-2.wav",
 "/sounds/ui-3.wav",
 "/vendor/chess.js",
 "/vendor/three/addons/postprocessing/Pass.js",
 "/vendor/three/three.core.js",
 "/vendor/three/three.module.js"
];
// --- Ende ---
const VORSATZ = 'schach-';
const LAGER = VORSATZ + FASSUNG;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const lager = await caches.open(LAGER);
    // no-cache: beim Server nachfragen, statt eine alte Kopie aus dem Browser-Zwischenspeicher zu übernehmen.
    await lager.addAll(DATEIEN.map((weg) => new Request(weg, { cache: 'no-cache' })));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(VORSATZ) && name !== LAGER) await caches.delete(name);
  })());
});

// Die Seite meldet, wann ein Wechsel nicht stört (keine laufende Partie).
self.addEventListener('message', (e) => { if (e.data === 'uebernehmen') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Einladungslinks (/?raum=CODE) bekommen dieselbe Startseite.
  const weg = request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html') ? '/' : url.pathname;
  e.respondWith((async () => {
    const treffer = await (await caches.open(LAGER)).match(weg);
    return treffer ?? fetch(request);
  })());
});
