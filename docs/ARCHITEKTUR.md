# Architektur (verbindlicher Vertrag zwischen den Modulen)

Reines ES-Modul-Projekt ohne Build-Schritt. `public/` wird statisch von Cloudflare ausgeliefert.
Importmap in `index.html`: `three` -> `/vendor/three/three.module.js`, `three/addons/` -> `/vendor/three/addons/`,
`chess.js` -> `/vendor/chess.js`. Keine externen CDNs, keine externen Assets: alle Texturen sind prozedural.
1 Einheit = 1 Meter. Y ist oben. UI-Sprache Deutsch. Funktioniert mit Maus/Tastatur UND Touch (iPad Safari).

## Zuständigkeiten (niemand ändert fremde Dateien)
| Agent | Dateien |
|---|---|
| G1 Raum/Licht | `public/js/gfx/room.js`, `public/js/gfx/room-*.js` |
| G2 Figuren/Brett | `public/js/gfx/pieces.js`, `public/js/gfx/board.js`, `public/js/gfx/pieces-*.js` |
| G3 Bühne/Kamera/Interaktion | `public/js/gfx/stage.js`, `public/js/gfx/stage-*.js` |
| B Bots | `public/js/bots/*`, `test/bots*.mjs` |
| O Overlay | `public/index.html`, `public/css/*`, `public/js/ui/*` |
| S Sound | `public/js/audio/*`, `public/sounds/*`, `test/audio*.mjs` |
| F Funktionen/Online | `worker/*`, `wrangler.toml`, `public/js/net/*`, `public/js/game/*`, `public/js/main.js`, `README.md`, `test/game*.mjs`, `test/online*.mjs` |

## Maße und Koordinaten
- Bühne: Ursprung = Brettmitte, y=0 = OBERFLÄCHE DER SPIELFELDER.
- Feld 0,055 m, Spielfläche 0,44 m, Brett mit Rahmen 0,52 m, Brettdicke 0,025 m -> Tischplatte bei y = -0,025.
- Tischplatte 0,74 m über dem Fußboden -> Fußboden bei y = -0,765. Tisch ca. 1,1 (x) x 0,9 (z) m.
- Weiß sitzt bei +z, Schwarz bei -z. a-Linie bei x<0. Feldmitte: x=(datei-3.5)*0.055, z=(3.5-reihe)*0.055 (datei a=0, reihe 1=0).
- Staunton: König 0,095 m hoch, Basis 0,037 Ø; Dame 0,085; Läufer 0,070; Springer 0,062; Turm 0,052; Bauer 0,046 (Basis 0,029).
- Geschlagene Figuren stehen neben dem Brett auf der Tischplatte (|x| ca. 0,31-0,42).
- Raum ca. 6 x 7 x 3 m. Uhr (mechanische Schachuhr, 3D) neben dem Brett bei x ca. +0,40 (Bühne G3 sorgt dafür, dass geschlagene Figuren ihr ausweichen).
- Farben überall `'w' | 'b'`, Figuren `'p','n','b','r','q','k'`, Felder `'e4'`.

## Qualität
`quality`: `'low' | 'medium' | 'high'`. low = iPad älter/Handy, medium = iPad/Laptop, high = Desktop. Nur Bildkosten, nie Funktion.

## G1: room.js
```js
export async function createRoom({ scene, renderer, quality, camera })
// -> { group, update(dt, elapsed), setQuality(q), setSeason(1..4), setTimeOfDay?(h), colliders: THREE.Box3[] (Laufkollision), sun: DirectionalLight, dispose() }
```
Fügt Raum, Tisch, Stühle, Schachuhr-Freiraum, Lichter, `scene.environment`, Fenster mit Außenwelt selbst in `scene` ein. Setzt NICHT Tone-Mapping, Renderer-Größe oder Post-Processing (G3).

## G2: pieces.js / board.js
```js
export async function createPieceFactory({ renderer, quality })
// -> { create(type, color) -> THREE.Object3D (Ursprung Mitte der Standfläche, y nach oben, Springer blickt zum Gegner; userData={type,color,height,radius}), dispose() }
export async function createBoard({ renderer, quality })
// -> { group (Oberfläche y=0), squareToLocal('e4') -> Vector3, localToSquare(vec3) -> 'e4'|null, dispose() }
export function createClock({ renderer, quality })
// -> { group (Standfläche y=0), setTimes(whiteMs, blackMs, activeColor|null), update(dt) , dispose() }
```
Geometrie und Material je Typ/Farbe geteilt; Unterschiede zwischen Exemplaren über Drehung/leichte Maserungs-Variation.

## G3: stage.js
```js
export class Stage extends EventTarget {
  static async create({ canvas, quality, onProgress(0..1) }) -> Stage
  setPosition(fen, { animate })            // gleicht Figuren mit Stellung ab
  playMove(move) -> Promise                // move = verbose chess.js-Zug {from,to,color,piece,captured,promotion,flags}; animiert inkl. Rochade, en passant, Umwandlung
  undoMove(move, fenAfterUndo) -> Promise
  setOrientation('w'|'b', { animate })     // Kamera an diese Tischseite
  setInteractive({ colors: ['w'], legalMoves(square) -> verbose moves[] }) // colors [] = gesperrt
  setHighlights({ lastMove:{from,to}|null, check: square|null, hint:{from,to}|null, premove:{from,to}|null })
  setClock(whiteMs, blackMs, active)
  setSeason(1..4) ; setQuality(q) ; setCameraMode('sitz'|'oben'|'frei') ; resetPieces()
  setPaused(bool) ; dispose()
}
// Events (CustomEvent.detail): 'move' {from,to,promotionNeeded:boolean} (Stage bewegt die Figur optisch schon; Spiel ruft danach playMove ODER rejectMove() auf),
// 'select' {square|null}, 'camera' {mode}
// rejectMove() -> Figur gleitet zurück
```
playMove muss vertragen, dass die gezogene Figur nach Drag schon auf dem Zielfeld steht.

## B: bots.js
```js
export const BOTS // [{ id, name, elo, beschreibung, stil }] ca. 8 Stufen von ~400 bis so stark wie möglich
export function createBot(id) // -> { info, getMove({ fen, moves: uci[] seit Startstellung, startFen, wtime, btime, winc, binc }) -> Promise<{ uci, evalCp, depth, pv }>, stop(), dispose() }
export function createAnalyzer() // -> { analyse({ fen, depth, movetimeMs }) -> Promise<{ bestUci, evalCp (aus Sicht Weiß), mate|null, depth, pv: uci[] }>, stop(), dispose() }
```
Rechnet in einem Web Worker (Modul-Worker). Eigene Engine, keine Fremd-Engine.

## O: overlay.js
```js
export class Overlay extends EventTarget {
  constructor(root: HTMLElement, { bots: BOTS })
  setLoading(progress 0..1 | null)
  showMenu(state?) ; hideMenu()
  showGame({ mode:'bot'|'online'|'lokal', white:{name,elo?}, black:{name,elo?}, myColor:'w'|'b'|null, orientation, spectator })
  update({ whiteMs, blackMs, activeColor, turn, moves:[{san,from,to,color}], viewPly, captured:{w:[],b:[]}, materialDiff, evalCp?, mate?, status, canUndo, canHint })  // darf oft aufgerufen werden
  setConnection('verbunden'|'verbinde'|'getrennt'|'aus') ; setOpponentPresence(bool)
  showLobby({ code, url, color, time }) ; showSearching({ waiting }) ; hideLobby()
  askPromotion(color) -> Promise<'q'|'r'|'b'|'n'|null>
  showOffer({ kind:'remis'|'revanche'|'zuruecknehmen', from }) ; hideOffer()
  showResult({ result:'1-0'|'0-1'|'1/2-1/2', reason, myResult:'sieg'|'niederlage'|'remis'|null, pgn }) ; hideResult()
  addChat({ from, text, own }) ; toast(text, kind='info'|'fehler')
  settings // { quality:'auto'|'low'|'medium'|'high', sound:bool, season:1..4, camera, evalBar:bool, playerName } gespeichert in localStorage mit try/catch
}
// Events (CustomEvent.detail):
// 'start-bot' {botId,color:'w'|'b'|'zufall',time:{baseMs,incMs}|null} ; 'start-local' {time}
// 'create-room' {color,time,name} ; 'join-room' {code,name} ; 'quick-match' {time,name} ; 'cancel-search'
// 'resign' ; 'offer-draw' ; 'offer-reply' {kind,accept} ; 'undo' ; 'hint' ; 'rematch' ; 'leave'
// 'goto-ply' {ply} ; 'flip-board' ; 'chat' {text} ; 'copy-pgn' ; 'analyse' ; 'setting' {key,value}
```
Overlay kennt weder Three.js noch Schachregeln noch Netzwerk.

## F: Online-Protokoll, Spiellogik, main.js
- Cloudflare Worker `terminal` (Vorgabe des Nutzers: Adresse bleibt https://terminal.hagermax.workers.dev/), Durable Objects mit `new_sqlite_classes` (Gratis-Tarif), WebSocket Hibernation.
- `GameRoom` (ein Objekt je Partie) ist autoritativ: prüft Züge mit chess.js, führt die Uhr (Alarm für Zeitüberschreitung), Aufgabe, Remis, Revanche, Chat, Wiederverbindung per geheimem Spieler-Token, Zuschauer. `Matchmaker` (ein Objekt je Zeitkontrolle) paart Schnellpartien.
- `public/js/main.js` ist der Einstiegspunkt und verbindet Stage, Overlay, Bots, Netz, Ton. `?raum=CODE` tritt direkt bei.

## S: public/js/audio/sound.js (ersetzt public/js/game/sound.js)
```js
export function createSound({ enabled = true, volume = 1 } = {})
// -> { unlock() (in der ersten Nutzergeste aufrufen, iOS), preload() -> Promise, setEnabled(bool), setVolume(0..1),
//      play(kind, { strength = 1, pan = 0, piece, color, delay = 0 } = {}), suspend(), resume(), dispose() }
```
KEINE Musik, keine Melodien, keine Fanfaren: nur natürliche Geräusche.
`kind`: 'pick' Figur anheben | 'place' aufsetzen/ziehen | 'slide' über Holz schieben | 'capture' schlagen | 'castle' Rochade (zwei Figuren) |
'promote' Umwandlung (Bauer weg, neue Figur aufgesetzt) | 'check' Schach | 'topple' König fällt um | 'drop' Figur fällt auf Tisch/Boden |
'illegal' Zug abgewiesen | 'clock' Drücker der Schachuhr | 'tick' Ticken bei knapper Zeit | 'step' Schritt im Raum | 'setup' Figuren aufstellen | 'end' Partieende | 'ui' Knopf.
Unbekannte kinds werden still ignoriert. play() vor unlock() tut nichts und wirft nie.
Stage sendet 'sound' {kind, strength, pan?, piece?, color?} für alles, was in der 3D-Szene passiert (pick, place, slide, capture, castle, promote, topple, drop, illegal, step, setup).
main.js reicht diese Ereignisse an play() weiter und löst selbst NUR check, clock, tick, end, ui aus. So klingt nichts doppelt.

## 2D-Ansicht (Vorgabe des Nutzers: STANDARDANSICHT ist ein flaches 2D-Brett senkrecht von oben)
- `public/js/ui/board2d.js` (Agent O): `export class Board2D extends EventTarget` mit `static async create({ container, quality, onProgress })`
  und derselben Schnittstelle wie `Stage` (gleiche Methoden, gleiche Events 'move' | 'select' | 'sound', gleiches playMove/rejectMove/undoMove-Verhalten).
  Reine 3D-Methoden (setSeason, setCameraMode, setClock, toppleKing, resetPieces) existieren und tun nichts bzw. das 2D-Sinnvolle. Kein Three.js.
- Overlay stellt `overlay.boardSlot` (HTMLElement, quadratisch, immer vollständig sichtbar) bereit; Board2D wird dort eingehängt.
  In der 3D-Ansicht ist der Slot leer/unsichtbar und durchlässig für Berührungen.
- `settings.view`: '2d' (Standard) | '3d'; Event 'setting' {key:'view', value}. Kamera, Jahreszeit und Grafikqualität erscheinen nur bei '3d'.
- main.js lädt Stage samt Three.js per dynamischem import() ERST, wenn '3d' gewählt wird; Umschalten mitten in der Partie erhält Stellung, Ausrichtung,
  Markierungen und Interaktion. Das inaktive Brett ist angehalten (setPaused) und sendet nichts. Scheitert 3D, bleibt 2D.

## K: Kontensystem
Dateien von Agent K: `worker/konten*.js`, `public/js/konto/*`, `public/css/konto.css`, `test/konten*.mjs`.
- Gäste können weiter ohne Konto spielen. Konto = eindeutiger Name (Groß/Klein und Verwechslungszeichen egal) + Passwort, E-Mail optional (nur zum Zurücksetzen).
- `worker/konten.js` exportiert die Durable-Object-Klasse `Konten` (SQLite, Bindung `KONTEN`, kein D1) sowie
  `behandleKonto(request, env, ctx) -> Response` für alles unter `/api/konto/*` und
  `leseSitzung(request, env) -> Promise<{ id, name } | null>` (Cookie prüfen; auch beim WebSocket-Upgrade nutzbar) und
  `istNameVergeben(name, env) -> Promise<boolean>`.
- Agent F bindet das in `worker/index.js` und `wrangler.toml` ein (Migration in new_sqlite_classes). Online gilt: angemeldet -> der Kontoname vom SERVER zählt,
  nicht der vom Client gesendete; Gäste erhalten serverseitig den Zusatz " (Gast)" und können so keinen Kontonamen vortäuschen. Im Spielerobjekt zusätzlich `konto: true|false`.
- `public/js/konto/konto.js`: `createKonto({ root }) -> EventTarget mit { nutzer: {name,email?,emailBestaetigt}|null, laden(): Promise, oeffne(ansicht?: 'anmelden'|'registrieren'|'profil'|'zuruecksetzen'), schliesse(), abmelden() }`,
  Event 'aenderung' {nutzer}. Zeichnet seinen Dialog selbst (konto.css, nutzt die CSS-Variablen aus overlay.css).
- Overlay: Menüpunkt "Anmelden" bzw. Kontoname, Event 'konto' {}; `overlay.setKonto(nutzer|null)`; Namensfeld entfällt, wenn angemeldet.
- main.js (F): erzeugt Konto, verbindet 'konto' -> oeffne(), 'aenderung' -> overlay.setKonto(). `?reset=TOKEN` und `?bestaetigen=TOKEN` verarbeitet konto.js in laden() und entfernt sie sofort aus der Adresszeile.

ÄNDERUNG (Vorgabe des Nutzers, geht vor): KEINE E-Mail im Kontensystem, da keine Domain vorhanden. Kein E-Mail-Feld, kein Mailversand, keine
Reset-/Bestätigungslinks, keine Mail-Secrets. Das Passwort wird ausschließlich mit dem Wiederherstellungscode zurückgesetzt.
`nutzer` = { name }. `?reset=` und `?bestaetigen=` entfallen.
