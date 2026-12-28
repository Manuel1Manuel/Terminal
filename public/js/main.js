// Einstiegspunkt: verbindet Brett (2D oder 3D), Oberfläche, Bots, Netz und Ton.
import { Overlay } from '/js/ui/overlay.js';
import { kopiere } from '/js/ui/dom.js';
import { Ansichten, Brett } from '/js/game/brett.js';
import { Spiel } from '/js/game/spiel.js';
import * as netz from '/js/net/online.js';
import { richteOfflineEin } from '/js/offline.js';

const $ = (id) => document.getElementById(id);

const istIpad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const istTelefon = /iPhone|iPod|Android.*Mobile|Mobile.*Android/.test(navigator.userAgent);

/** Name der Grafikeinheit, '' wenn unbekannt, null ohne WebGL 2. */
function grafikName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return null;
  }
}

/** 'auto' -> passende Stufe für die 3D-Ansicht. Im Zweifel die niedrigere: flüssig schlägt fein. */
function passendeQualitaet(grafik) {
  if (/swiftshader|llvmpipe|software|basic render/i.test(grafik)) return 'low';
  if (istTelefon) return 'low';
  if (istIpad || navigator.maxTouchPoints > 1) return 'medium';
  if (/intel|uhd|iris|mali|adreno|powervr/i.test(grafik)) return 'medium';
  if ((navigator.deviceMemory ?? 8) <= 4 || (navigator.hardwareConcurrency ?? 8) <= 4) return 'medium';
  return 'high';
}
const stufe = (wahl) => (['low', 'medium', 'high'].includes(wahl) ? wahl : passendeQualitaet(grafikName() ?? ''));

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

/** Bildschirm anlassen, solange eine Partie läuft (beim Verbergen der Seite löst das System die Sperre). */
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

function richteAnsichtenEin(brett, overlay) {
  const { settings } = overlay;
  const leinwand = $('szene');
  // Unsichtbar statt entfernt: Die Bühne braucht beim Aufbau schon die richtige Größe.
  leinwand.style.visibility = 'hidden';
  const fortschritt = (p) => { if (overlay.settings.view === '3d') overlay.setLoading(p); };
  const ansichten = new Ansichten(brett, {
    '2d': async () => {
      const { Board2D } = await import('/js/ui/board2d.js');
      return Board2D.create({ container: overlay.boardSlot, quality: 'high', onProgress: () => {} });
    },
    '3d': async () => {
      if (grafikName() === null) throw new Error('Kein WebGL 2');
      fortschritt(0.02);
      const { Stage } = await import('/js/gfx/stage.js');
      return Stage.create({ canvas: leinwand, quality: stufe(settings.quality), onProgress: (p) => fortschritt(0.05 + 0.95 * p) });
    },
  }, (ansicht, ziel) => {
    leinwand.style.visibility = ansicht === '3d' ? 'visible' : 'hidden';
    if (ansicht === '3d') {
      ziel.setSeason(settings.season);
      ziel.setCameraMode(settings.camera);
    }
  });

  /** Zeigt die Ansicht; scheitert sie, bleibt oder kommt die andere. */
  async function wechsle(ansicht) {
    try {
      const sichtbar = await ansichten.zeige(ansicht);
      if (sichtbar) { overlay.setLoading(null); passeRandAn(); }
    } catch (f) {
      console.error(f);
      const andere = ansicht === '3d' ? '2d' : '3d';
      overlay.setSetting('view', andere, { silent: true });
      await ansichten.zeige(andere);
      overlay.setLoading(null);
      overlay.toast(ansicht === '3d' ? '3D ist auf diesem Gerät nicht verfügbar.' : 'Die 2D-Ansicht konnte nicht geladen werden.', 'fehler');
    }
  }

  /** Sagt der 3D-Bühne, welchen Rand die Bedienelemente belegen, damit das Brett in der freien Fläche steht. */
  function passeRandAn() {
    const buehne = ansichten.geladen['3d'];
    if (!buehne?.setViewInsets || ansichten.aktuelle !== '3d') return;
    const kasten = (wahl) => {
      const r = document.querySelector(wahl)?.getBoundingClientRect();
      return r && r.width && r.height ? r : null;
    };
    const rand = { left: 0, right: 0, top: 0, bottom: 0 };
    const rechts = kasten('.spiel .spalte-rechts');
    if (rechts) {
      if (innerWidth > innerHeight) {
        rand.right = Math.min(innerWidth * 0.4, innerWidth - rechts.left);
      } else {
        const schilde = [...document.querySelectorAll('.spiel .spalte-links > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
        const oben = schilde.filter((r) => r.bottom < innerHeight / 2);
        const unten = [rechts, ...schilde].filter((r) => r.top > innerHeight / 2);
        rand.top = Math.min(innerHeight * 0.25, Math.max(0, ...oben.map((r) => r.bottom)));
        rand.bottom = Math.min(innerHeight * 0.45, innerHeight - Math.min(innerHeight, ...unten.map((r) => r.top)));
      }
    }
    buehne.setViewInsets(rand);
  }
  const waechter = new ResizeObserver(passeRandAn);
  for (const e of document.querySelectorAll('.spiel, .spiel .spalte-rechts, .spiel .spalte-links')) waechter.observe(e);
  addEventListener('resize', passeRandAn);

  return { ansichten, wechsle, passeRandAn };
}

/** Konten sind ein Zusatz: Fällt das Modul oder der Server dafür aus, spielt man als Gast. */
function richteKontoEin(modul, overlay) {
  if (!modul.createKonto) return null;
  try {
    const wurzel = document.createElement('div');
    wurzel.id = 'konto';
    document.body.append(wurzel);
    const konto = modul.createKonto({ root: wurzel });
    overlay.addEventListener('konto', () => konto.oeffne(konto.nutzer ? 'profil' : 'anmelden'));
    konto.addEventListener('aenderung', ({ detail }) => overlay.setKonto?.(detail.nutzer));
    Promise.resolve(konto.laden()).then(() => overlay.setKonto?.(konto.nutzer)).catch((f) => console.warn('Konto:', f));
    return konto;
  } catch (f) {
    console.error('Konto:', f);
    return null;
  }
}

async function starte() {
  const [botTeil, tonTeil] = await Promise.all([ladeWennMoeglich('/js/bots/bots.js'), ladeWennMoeglich('/js/audio/sound.js')]);
  const kontoTeil = ladeWennMoeglich('/js/konto/konto.js');
  const overlay = new Overlay($('overlay'), { bots: botTeil.BOTS ?? [] });
  const { settings } = overlay;
  overlay.setLoading(0.02);

  const brett = new Brett();
  const { ansichten, wechsle } = richteAnsichtenEin(brett, overlay);
  await wechsle(settings.view === '3d' ? '3d' : '2d');

  const ton = richteTonEin(tonTeil, settings.sound);
  brett.addEventListener('sound', ({ detail }) => {
    const { kind, ...rest } = detail ?? {};
    if (kind) ton.spiele(kind, rest);
  });
  $('overlay').addEventListener('click', (e) => { if (e.target.closest?.('button')) ton.spiele('ui'); });

  const konto = richteKontoEin(await kontoTeil, overlay);
  const spiel = new Spiel({
    brett, overlay, bots: botTeil.BOTS, netz, createBot: botTeil.createBot, createAnalyzer: botTeil.createAnalyzer,
    bewertungAn: settings.evalBar, vorauszugAn: settings.premove, ton: ton.spiele, kopiere, meinName: () => konto?.nutzer?.name || settings.playerName,
    einladung: (code) => `${location.origin}/?raum=${encodeURIComponent(code)}`,
  });
  spiel.addEventListener('raum', ({ detail }) => setzeRaumAdresse(detail.code));
  richteWachhaltenEin(spiel);

  overlay.addEventListener('setting', ({ detail: { key, value } }) => {
    const buehne = ansichten.geladen['3d'];
    if (key === 'view') wechsle(value).catch((f) => { console.error(f); overlay.toast('Die Ansicht konnte nicht gewechselt werden.', 'fehler'); });
    if (key === 'quality') buehne?.setQuality(stufe(value));
    if (key === 'season') buehne?.setSeason(value);
    if (key === 'camera') buehne?.setCameraMode(value);
    if (key === 'sound') ton.setzeAn(value);
    if (key === 'evalBar') spiel.setzeBewertung(value);
    if (key === 'premove') spiel.schalteVorauszug(value);
  });
  // Die Bühne kann den Kameramodus selbst wechseln (z. B. beim Loslaufen); die Anzeige folgt.
  brett.addEventListener('camera', ({ detail }) => overlay.setSetting('camera', detail?.mode, { silent: true }));

  addEventListener('keydown', (e) => {
    const t = e.target;
    const tippt = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (ansichten.aktuelle !== '3d' || tippt || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[1-4]$/.test(e.key)) return;
    overlay.setSetting('season', Number(e.key));
  });
  document.addEventListener('visibilitychange', () => brett.setPaused(document.hidden));
  addEventListener('pagehide', () => spiel.sichere());

  const code = new URLSearchParams(location.search).get('raum');
  if (code) {
    overlay.showMenu({ view: 'online', code });
    spiel.treteBei({ code, name: settings.playerName });
  } else if (!spiel.setzeFort()) {
    overlay.showMenu();
  }
  window.__app = {
    overlay, game: spiel,
    get board() { return brett.aktiv; },
    get stage() { return ansichten.geladen['3d'] ?? null; },
  };
  window.__ready = true;
  // Zuletzt, damit das Laden für später das Spiel nicht ausbremst. Gewechselt wird nur im Menü.
  richteOfflineEin(() => !spiel.modus && !spiel.raum && !spiel.lobby && !spiel.suche);
}

starte().catch((f) => {
  console.error(f);
  window.__fehler = String(f?.stack ?? f);
  zeigeFehler('Das Spiel wurde nicht geladen', 'Prüfe die Internetverbindung und lade die Seite neu.');
});
