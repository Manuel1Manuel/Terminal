# Schach am Kamin

Online-Schach im Browser: flaches 2D-Brett als Standard, auf Wunsch ein 3D-Zimmer. Gegen Bots, online oder zu zweit an einem Gerät. Läuft auf Computer und iPad (Safari ab 16.4).

## Lokal starten

```
npm install
npm run dev
```

Danach http://localhost:8787 öffnen. Online-Partien funktionieren lokal ebenfalls, zum Beispiel in zwei Tabs.

## Auf Cloudflare veröffentlichen

```
npx wrangler login
npm run deploy
```

Oder im Cloudflare-Dashboard beim Worker `terminal` dieses Repository verbinden (Deploy-Befehl `npx wrangler deploy`), dann veröffentlicht jeder Push.

Adresse: https://terminal.hagermax.workers.dev/

Veröffentlichen ersetzt die bisherige Seite unter dieser Adresse. Die alte D1-Datenbank bleibt bestehen, wird aber nicht mehr benutzt. Neue Datenbanken oder Secrets sind nicht nötig; der Gratis-Tarif genügt.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `worker/index.js` | API, Prüfung von Herkunft und Eingaben |
| `worker/spielraum.js` | Durable Object `GameRoom`: Züge, Uhr, Ergebnis, Wiederverbindung |
| `worker/vermittler.js` | Durable Object `Matchmaker`: Schnellpartien |
| `worker/konten*.js` | Konten: Name und Passwort, Zurücksetzen per Wiederherstellungscode |
| `public/js/main.js` | Einstiegspunkt |
| `public/js/game/` | Spielablauf, Regeln (chess.js), Uhr, Ansichtswechsel |
| `public/js/net/` | Verbindung zum Server |
| `public/js/ui/` | Oberfläche und 2D-Brett |
| `public/js/konto/` | Anmelden und Profil |
| `public/js/gfx/` | 3D-Ansicht (Three.js, wird erst bei Bedarf geladen) |
| `public/js/bots/` | eigene Schachengine im Web Worker |
| `public/js/audio/`, `public/sounds/` | Geräusche |
| `public/sw.js`, `public/js/offline.js` | Offline-Betrieb |
| `public/_headers` | Sicherheits- und Cache-Kopfzeilen |

Es gibt keinen Build-Schritt. `npm run vendor` kopiert chess.js und Three.js nach einem Update in `public/vendor/`. Die Schnittstellen zwischen den Teilen stehen in `docs/ARCHITEKTUR.md`.

## Offline

Nach dem ersten Besuch läuft alles außer Online-Partien und Konten ohne Netz (`public/sw.js`). Nach jeder Änderung unter `public/` einmal `npm run offline` ausführen, sonst sehen Besucher weiter die alte Fassung; `npm test` meldet das.

## Tests

```
npm test                          # alles
node --test test/game*.mjs        # Regeln und Spielablauf
node --test test/online*.mjs      # startet den Worker lokal auf Port 8791, dauert gut eine Minute
```
