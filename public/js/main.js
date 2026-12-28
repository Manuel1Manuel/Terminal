// Einstiegspunkt: verbindet Bühne, Oberfläche, Bots, Netz und Ton.
import { Overlay } from '/js/ui/overlay.js';
import { Spiel } from '/js/game/spiel.js';
import * as netz from '/js/net/online.js';

const $ = (id) => document.getElementById(id);

const istIpad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const istTelefon = /iPhone|iPod|Android.*Mobile|Mobile.*Android/.test(navigator.userAgent);

/** 'auto' -> passende Stufe. Im Zweifel die niedrigere: flüssig schlägt fein. */
function passendeQualitaet() {
  let grafik = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    grafik = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* dann entscheiden die übrigen Merkmale */ }
  if (/swiftshader|llvmpipe|software|basic render/i.test(grafik)) return 'low';
  if (istTelefon) return 'low';
  if (istIpad || navigator.maxTouchPoints > 1) return 'medium';
  if (/intel|uhd|iris|mali|adreno|powervr/i.test(grafik)) return 'medium';
  if ((navigator.deviceMemory ?? 8) <= 4 || (navigator.hardwareConcurrency ?? 8) <= 4) return 'medium';
  return 'high';
}
const stufe = (wahl) => (wahl === 'auto' || !wahl ? passendeQualitaet() : wahl);

function zeigeFehler(titel, text) {
  const el = $('startfehler');
  el.querySelector('h1').textContent = titel;
  el.querySelector('p').textContent = text;
  el.querySelector('button').onclick = () => location.reload();
  $('overlay').hidden = true;
  el.hidden = false;
}

/** Optionale Teile dürfen fehlen, ohne das Spiel aufzuhalten. */
async function ladeWennMoeglich(pfad) {
  try {
    return await import(pfad);
  } catch (f) {
    console.error(`${pfad} nicht verfügbar:`, f);
    return {};
  }
}

const STUMM = { unlock() {}, preload() {}, setEnabled() {}, play() {}, suspend() {}, resume() {} };

function richteTonEin(modul, an) {
  let ton = STUMM;
  try { ton = modul.createSound?.({ enabled: an }) ?? STUMM; } catch (f) { console.error('Ton:', f); }
  const ruf = (name, ...werte) => {
    try { Promise.resolve(ton[name]?.(...werte)).catch(() => {}); } catch (f) { console.warn('Ton:', f); }
  };
  // iOS gibt Ton nur in einer echten Geste frei und kann ihn nach einem Anruf wieder sperren: jede Geste versucht es.
  for (const art of ['pointerdown', 'pointerup', 'keydown']) addEventListener(art, () => ruf('unlock'), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => ruf(document.hidden ? 'suspend' : 'resume'));
  ruf('preload');
  return { spiele: (kind, detail) => ruf('play', kind, detail), setzeAn: (wert) => ruf('setEnabled', wert) };
}

/** Bildschirm anlassen, solange eine Partie läuft (wird beim Verbergen der Seite vom System gelöst). */
function richteWachhaltenEin(spiel) {
  let sperre = null;
  const pruefe = async () => {
    const noetig = spiel.aktiv && !document.hidden;
    try {
      if (noetig && (!sperre || sperre.released)) sperre = await navigator.wakeLock?.request('screen');
      else if (!noetig && sperre) { await sperre.release(); sperre = null; }
    } catch { /* z. B. Stromsparmodus */ }
  };
  spiel.addEventListener('partie', pruefe);
  document.addEventListener('visibilitychange', pruefe);
}

function setzeRaumAdresse(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('raum', code);
  else url.searchParams.delete('raum');
  history.replaceState(null, '', url);
}

async function starte() {
  const botTeil = await ladeWennMoeglich('/js/bots/bots.js');
  const bots = botTeil.BOTS ?? [];
  const overlay = new Overlay($('overlay'), { bots });
  overlay.setLoading(0.02);
  const { settings } = overlay;

  const tonTeil = ladeWennMoeglich('/js/audio/sound.js');
  let stage;
  try {
    const { Stage } = await import('/js/gfx/stage.js');
    stage = await Stage.create({ canvas: $('szene'), quality: stufe(settings.quality), onProgress: (p) => overlay.setLoading(0.05 + 0.95 * p) });
  } catch (f) {
    console.error(f);
    zeigeFehler('Der Raum konnte nicht aufgebaut werden', 'Die 3D-Grafik ist beim Start ausgefallen. Schließe andere Tabs und lade die Seite neu.');
    window.__fehler = String(f?.stack ?? f);
    return;
  }
  stage.setSeason(settings.season);
  stage.setCameraMode(settings.camera);

  const ton = richteTonEin(await tonTeil, settings.sound);
  stage.addEventListener('sound', ({ detail }) => {
    const { kind, ...rest } = detail ?? {};
    if (kind) ton.spiele(kind, rest);
  });
  $('overlay').addEventListener('click', (e) => { if (e.target.closest?.('button')) ton.spiele('ui'); });

  const spiel = new Spiel({
    stage, overlay, bots, netz, createBot: botTeil.createBot, createAnalyzer: botTeil.createAnalyzer,
    bewertungAn: settings.evalBar, ton: ton.spiele,
    kopiere: async (text) => {
      try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
    },
    einladung: (code) => `${location.origin}/?raum=${encodeURIComponent(code)}`,
  });
  spiel.addEventListener('raum', ({ detail }) => setzeRaumAdresse(detail.code));
  richteWachhaltenEin(spiel);

  overlay.addEventListener('setting', ({ detail: { key, value } }) => {
    if (key === 'quality') stage.setQuality(stufe(value));
    if (key === 'season') stage.setSeason(value);
    if (key === 'camera') stage.setCameraMode(value);
    if (key === 'sound') ton.setzeAn(value);
    if (key === 'evalBar') spiel.setzeBewertung(value);
  });
  // Die Bühne kann den Kameramodus selbst wechseln (z. B. beim Loslaufen); die Anzeige folgt.
  stage.addEventListener('camera', ({ detail }) => overlay.setSetting?.('camera', detail?.mode, { silent: true }));

  addEventListener('keydown', (e) => {
    const t = e.target;
    const tippt = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (tippt || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[1-4]$/.test(e.key)) return;
    overlay.setSetting('season', Number(e.key));
  });
  const pausiere = () => stage.setPaused(document.hidden);
  document.addEventListener('visibilitychange', pausiere);
  addEventListener('pagehide', () => spiel.sichere());

  overlay.setLoading(null);
  const code = new URLSearchParams(location.search).get('raum');
  if (code) {
    overlay.showMenu({ view: 'online', code });
    overlay.setConnection('verbinde');
    spiel.treteBei({ code, name: settings.playerName });
  } else if (!spiel.setzeFort()) {
    overlay.showMenu();
  }
  window.__app = { stage, overlay, game: spiel };
  window.__ready = true;
}

starte().catch((f) => {
  console.error(f);
  window.__fehler = String(f?.stack ?? f);
  zeigeFehler('Das Spiel wurde nicht geladen', 'Prüfe die Internetverbindung und lade die Seite neu.');
});
