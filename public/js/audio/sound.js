// Geräusche der Partie: Holz, Filz, Schachuhr, Schritte. Keine Musik, keine Signaltöne.
// Herkunft und Lizenzen der Dateien: /sounds/QUELLEN.md
//
// createSound() liefert die im Architekturvertrag festgelegte Schnittstelle. Alles hier ist nachrangig:
// Fehler beim Laden, Dekodieren oder Abspielen werden still geschluckt, das Spiel läuft ohne Ton weiter.

const ORDNER = new URL('../../sounds/', import.meta.url);

/** Klanggruppen: Anzahl der Varianten und Dateiendung. Reihenfolge = Ladereihenfolge. */
export const DATEIEN = {
  'place-leicht': [5, 'wav'],
  'place-schwer': [5, 'wav'],
  clack: [5, 'wav'],
  pick: [4, 'mp3'],
  ui: [3, 'wav'],
  clock: [3, 'wav'],
  tick: [4, 'wav'],
  slide: [3, 'mp3'],
  step: [6, 'mp3'],
  drop: [5, 'wav'],
  topple: [3, 'mp3'],
};

/** Gewicht je Figur: Samplegruppe, Tonhöhe, Lautstärke. König am tiefsten, Bauer am hellsten. */
const FIGUR = {
  p: { gruppe: 'place-leicht', hoehe: 1.13, pegel: 0.84 },
  n: { gruppe: 'place-leicht', hoehe: 1.02, pegel: 0.94 },
  b: { gruppe: 'place-leicht', hoehe: 0.96, pegel: 0.96 },
  r: { gruppe: 'place-schwer', hoehe: 1.08, pegel: 0.96 },
  q: { gruppe: 'place-schwer', hoehe: 0.99, pegel: 1.0 },
  k: { gruppe: 'place-schwer', hoehe: 0.92, pegel: 1.04 },
};
const OHNE_FIGUR = { gruppe: 'place-leicht', hoehe: 1, pegel: 0.94 };

const MAX_STIMMEN = 20;
const NEBENSACHE = new Set(['slide', 'step', 'tick']); // fallen zuerst weg, wenn es voll wird
/** Mindestabstand gleicher Geräusche in Sekunden, damit sich Kontakte der Physik nicht aufschaukeln. */
const SPERRE = { slide: 0.12, step: 0.09, drop: 0.028, place: 0.02, tick: 0.15, setup: 0.4, end: 0.8 };
const HALLANTEIL = 0.2;
// DynamicsCompressor hebt laut Spezifikation den Pegel an (Make-up). Gegenwert für die Einstellungen unten:
const AUSGLEICH = 0.68;

const begrenze = (x, a, b) => Math.min(b, Math.max(a, x));
const zahl = (x, ersatz) => (typeof x === 'number' && Number.isFinite(x) ? x : ersatz);
const streu = (weite) => (Math.random() + Math.random() - 1) * weite; // Dreiecksverteilung um 0

/** Schneidet Stille am Anfang ab (auch den Vorlauf, den manche Browser bei mp3 stehen lassen). */
function ohneVorlauf(kontext, puffer) {
  const d = puffer.getChannelData(0);
  let spitze = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > spitze) spitze = a; }
  if (!spitze) return puffer;
  let i = 0;
  while (i < d.length && Math.abs(d[i]) < spitze * 0.02) i++;
  const vor = Math.round(puffer.sampleRate * 0.0005);
  const start = Math.max(0, i - vor);
  if (start < vor * 2) return puffer;
  const neu = kontext.createBuffer(1, d.length - start, puffer.sampleRate);
  const z = neu.getChannelData(0);
  for (let j = 0; j < z.length; j++) z[j] = d[start + j] * Math.min(1, j / vor);
  return neu;
}

/** Impulsantwort eines möblierten Zimmers (ca. 6 x 7 x 3 m, Teppich, Vorhänge): kurz und nach hinten dumpfer. */
function raumantwort(kontext) {
  const rate = kontext.sampleRate, n = Math.floor(rate * 0.38);
  const puffer = kontext.createBuffer(2, n, rate);
  let saat = 0x2f6e2b1;
  const zufall = () => { // mulberry32: jedes Mal derselbe Raum
    saat = (saat + 0x6d2b79f5) | 0;
    let t = Math.imul(saat ^ (saat >>> 15), 1 | saat);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Frühe Reflexionen: Decke, Seitenwände, Fensterfront, Rückwand [Sekunden, Stärke]
  const frueh = [[0.0072, 0.5], [0.0113, 0.42], [0.0141, 0.36], [0.0187, 0.33], [0.0236, 0.25], [0.0312, 0.2]];
  for (let k = 0; k < 2; k++) {
    const d = puffer.getChannelData(k);
    let tief = 0, tief2 = 0, energie = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const dichte = begrenze((t - 0.006) / 0.03, 0, 1);
      const grenz = 5200 * Math.exp(-t * 7) + 700;
      const a = 1 - Math.exp((-2 * Math.PI * grenz) / rate);
      tief += a * ((zufall() * 2 - 1) * dichte - tief);
      tief2 += a * (tief - tief2);
      d[i] = tief2 * Math.exp((-6.9 * t) / 0.34) * 1.6;
    }
    for (const [zeit, staerke] of frueh) {
      const mitte = Math.floor((zeit * (k ? 1.07 : 0.95) + zufall() * 0.0008) * rate);
      const breite = Math.max(2, Math.round(rate * 0.00016));
      const vorzeichen = zufall() < 0.3 ? -1 : 1;
      for (let j = -breite; j <= breite; j++) {
        if (mitte + j >= 0 && mitte + j < n) d[mitte + j] += (vorzeichen * staerke * (1 - Math.abs(j) / (breite + 1))) / breite;
      }
    }
    const ende = Math.floor(rate * 0.05);
    for (let i = 0; i < ende; i++) d[n - 1 - i] *= i / ende;
    for (let i = 0; i < n; i++) energie += d[i] * d[i];
    const norm = 1 / Math.sqrt(energie || 1);
    for (let i = 0; i < n; i++) d[i] *= norm;
  }
  return puffer;
}

/** Kennlinie der letzten Sicherung: bis 0,7 unverändert, darüber weich auf höchstens 0,97. */
function weicheKennlinie() {
  const n = 2049, k = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
    k[i] = a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
  }
  return k;
}

/**
 * @param {{enabled?:boolean, volume?:number, context?:BaseAudioContext}} [optionen]
 *   context ist nur für Tests gedacht (OfflineAudioContext); im Spiel legt unlock() den AudioContext selbst an.
 */
export function createSound({ enabled = true, volume = 1, context = null } = {}) {
  const puffer = new Map();        // Dateiname -> AudioBuffer
  const letzteVariante = new Map();
  const letzteZeit = new Map();
  const stimmen = new Set();
  let an = Boolean(enabled);
  let laut = begrenze(zahl(volume, 1), 0, 1);
  let ctx = null;
  let netz = null;                 // { eingang, hall, meister }
  let ladevorgang = null;
  let entsperrt = false;
  let ruht = false;                // vom Spiel über suspend() angehalten
  let entsorgt = false;
  let weckzeit = -Infinity;        // letzter Versuch, den Kontext zu starten (ms)
  let pruefer = 0;
  let fuss = 1;

  // ---------------------------------------------------------------- Laden
  function dekodierer() {
    if (ctx) return ctx;
    const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
    return Offline ? new Offline(1, 1, 44100) : null; // braucht keine Nutzergeste
  }

  function dekodiere(kontext, daten) {
    // Rückruf-Form, weil ältere Safari-Versionen kein Promise liefern
    return new Promise((gut, schlecht) => {
      const p = kontext.decodeAudioData(daten, gut, schlecht);
      p?.then?.(gut, schlecht);
    });
  }

  async function ladeDatei(name, endung, kontext) {
    if (puffer.has(name)) return;
    for (let versuch = 0; versuch < 2; versuch++) {
      try {
        const antwort = await fetch(new URL(`${name}.${endung}`, ORDNER));
        if (!antwort.ok) throw new Error(String(antwort.status));
        const roh = await dekodiere(kontext, await antwort.arrayBuffer());
        if (!entsorgt) puffer.set(name, ohneVorlauf(kontext, roh));
        return;
      } catch { /* zweiter Versuch, danach bleibt diese Variante stumm */ }
    }
  }

  function preload() {
    if (entsorgt) return Promise.resolve();
    ladevorgang ??= (async () => {
      let kontext = null;
      try { kontext = dekodierer(); } catch { /* kein WebAudio */ }
      if (!kontext) return;
      const liste = Object.entries(DATEIEN).flatMap(([gruppe, [anzahl, endung]]) =>
        Array.from({ length: anzahl }, (_, i) => [`${gruppe}-${i + 1}`, endung]));
      const gesamt = liste.length;
      const arbeiter = async () => { while (liste.length && !entsorgt) { const [n, e] = liste.shift(); await ladeDatei(n, e, kontext); } };
      await Promise.all([arbeiter(), arbeiter(), arbeiter(), arbeiter()]);
      if (puffer.size < gesamt) ladevorgang = null; // beim nächsten Anlass Fehlendes nachholen
    })().catch(() => { ladevorgang = null; });
    return ladevorgang;
  }

  // ---------------------------------------------------------------- Kontext und Mischpult
  function baueNetz(c) {
    const eingang = c.createGain();
    const meister = c.createGain();
    meister.gain.value = an ? laut : 0;
    const begrenzer = c.createDynamicsCompressor();
    begrenzer.threshold.value = -9;
    begrenzer.knee.value = 8;
    begrenzer.ratio.value = 6;
    begrenzer.attack.value = 0.002;
    begrenzer.release.value = 0.12;
    const ausgleich = c.createGain();
    ausgleich.gain.value = AUSGLEICH;
    const sicherung = c.createWaveShaper();
    sicherung.curve = weicheKennlinie();
    eingang.connect(meister);
    let hall = null;
    try {
      const falter = c.createConvolver();
      falter.normalize = false;
      falter.buffer = raumantwort(c);
      hall = c.createGain();
      hall.gain.value = HALLANTEIL;
      hall.connect(falter);
      falter.connect(meister);
    } catch { hall = null; }
    meister.connect(begrenzer);
    begrenzer.connect(ausgleich);
    ausgleich.connect(sicherung);
    sicherung.connect(c.destination);
    return { eingang, hall, meister };
  }

  function erzeugeKontext() {
    const Klasse = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Klasse) return false;
    // "ambient": Stummschalter gilt, laufende Musik des Nutzers wird nicht unterbrochen
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* nur Safari */ }
    ctx = new Klasse({ latencyHint: 'interactive' });
    netz = baueNetz(ctx);
    return true;
  }

  function verwirfKontext() {
    const alt = ctx;
    for (const s of stimmen) { try { s.quelle.stop(); } catch { /* lief nicht mehr */ } }
    stimmen.clear();
    letzteZeit.clear();
    ctx = null; netz = null;
    try { alt?.close?.()?.catch?.(() => {}); } catch { /* schon geschlossen */ }
  }

  function wecke() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    weckzeit = performance.now();
    // 'suspended' und iOS-'interrupted' (Anruf, Siri, Tabwechsel) werden gleich behandelt
    try { ctx.resume?.()?.catch?.(() => {}); } catch { /* nächste Geste versucht es erneut */ }
  }

  function unlock() {
    if (entsorgt || context) return;
    try {
      preload();
      if (ctx?.state === 'running' && entsperrt) return;
      if (ctx?.state === 'closed') verwirfKontext();
      if (!ctx && !erzeugeKontext()) return;
      if (ruht && typeof document !== 'undefined' && document.hidden) return;
      ruht = false;
      wecke();
      // Ein stummes Sample innerhalb der Geste gibt die Ausgabe auf iOS endgültig frei
      const q = ctx.createBufferSource();
      q.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      q.connect(ctx.destination);
      q.start(0);
      entsperrt = true;
      // Nach manchen Unterbrechungen lässt sich ein iOS-Kontext nie wieder starten. Dann einen neuen
      // anlegen; die dekodierten Puffer bleiben gültig, die nächste Geste startet ihn.
      clearTimeout(pruefer);
      const dieser = ctx;
      pruefer = setTimeout(() => {
        if (entsorgt || ruht || ctx !== dieser || ctx.state === 'running' || document.hidden) return;
        try { verwirfKontext(); entsperrt = false; erzeugeKontext(); } catch { /* bleibt stumm */ }
      }, 1500);
    } catch { /* ohne Ton weiter */ }
  }

  function bereit() {
    if (entsorgt || !an || laut <= 0 || !ctx || !netz) return false;
    if (context) return true;
    if (!entsperrt || ruht) return false;
    if (ctx.state === 'running') return true;
    if (ctx.state === 'closed') return false;
    // Direkt nach der Geste läuft der Kontext noch an: dann einplanen. Sonst nichts aufstauen.
    if (performance.now() - weckzeit < 400) return true;
    wecke();
    return false;
  }

  // ---------------------------------------------------------------- Einzelne Stimme
  function waehle(gruppe) {
    const da = [];
    for (let i = 1; i <= DATEIEN[gruppe][0]; i++) if (puffer.has(`${gruppe}-${i}`)) da.push(i);
    if (!da.length) return null;
    const zuletzt = letzteVariante.get(gruppe);
    const auswahl = da.length > 1 ? da.filter((i) => i !== zuletzt) : da;
    const i = auswahl[Math.floor(Math.random() * auswahl.length)];
    letzteVariante.set(gruppe, i);
    return puffer.get(`${gruppe}-${i}`);
  }

  function schaffePlatz(nebensache) {
    if (nebensache && stimmen.size >= MAX_STIMMEN - 6) return false;
    while (stimmen.size >= MAX_STIMMEN) {
      const opfer = stimmen.values().next().value; // älteste zuerst
      stimmen.delete(opfer);
      try {
        const t = ctx.currentTime;
        opfer.regler.gain.cancelScheduledValues(t);
        opfer.regler.gain.setTargetAtTime(0, t, 0.006);
        opfer.quelle.stop(t + 0.04);
      } catch { /* schon zu Ende */ }
    }
    return true;
  }

  /**
   * Spielt eine Variante der Gruppe. staerke wirkt wie die Anschlagstärke: leiser UND dumpfer.
   * hell verschiebt die Grenzfrequenz zusätzlich (0..1 = dumpfer).
   */
  function schlag(gruppe, { t = 0, pegel = 1, hoehe = 1, staerke = 1, hell = 1, pan = 0, hall = 1, nebensache = false } = {}) {
    const daten = waehle(gruppe);
    if (!daten || !schaffePlatz(nebensache)) return;
    const wann = ctx.currentTime + Math.max(0, t);
    const quelle = ctx.createBufferSource();
    quelle.buffer = daten;
    quelle.playbackRate.value = begrenze(hoehe * (1 + streu(0.035)), 0.4, 2.5);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    filter.frequency.value = begrenze(1900 * 8.5 ** staerke * hell * (1 + streu(0.1)), 300, Math.min(18000, ctx.sampleRate * 0.45));
    const regler = ctx.createGain();
    regler.gain.value = pegel * (0.3 + 0.7 * staerke ** 1.2) * (1 + streu(0.13));
    quelle.connect(filter);
    filter.connect(regler);
    let ende = regler;
    if (ctx.createStereoPanner) {
      ende = ctx.createStereoPanner();
      ende.pan.value = begrenze(pan + streu(0.04), -1, 1);
      regler.connect(ende);
    }
    ende.connect(netz.eingang);
    if (netz.hall && hall > 0) {
      if (hall === 1) ende.connect(netz.hall);
      else { const h = ctx.createGain(); h.gain.value = hall; ende.connect(h); h.connect(netz.hall); }
    }
    const stimme = { quelle, regler };
    stimmen.add(stimme);
    quelle.onended = () => {
      stimmen.delete(stimme);
      try { quelle.disconnect(); filter.disconnect(); regler.disconnect(); if (ende !== regler) ende.disconnect(); } catch { /* schon gelöst */ }
    };
    quelle.start(wann);
  }

  // ---------------------------------------------------------------- Geräuscharten
  /** Eine Figur wird aufgesetzt. */
  function setzeAuf(o, extra = {}) {
    const f = FIGUR[extra.piece ?? o.piece] ?? OHNE_FIGUR;
    const schwarz = o.color === 'b';
    schlag(f.gruppe, {
      t: o.t + (extra.t ?? 0),
      pegel: f.pegel * (extra.pegel ?? 1),
      hoehe: f.hoehe * (schwarz ? 0.975 : 1) * (extra.hoehe ?? 1),
      staerke: begrenze(extra.staerke ?? o.staerke, 0.02, 1),
      hell: (schwarz ? 0.88 : 1) * (extra.hell ?? 1),
      pan: o.pan + (extra.pan ?? 0),
      hall: extra.hall ?? 1,
    });
  }
  const gewicht = (o) => (FIGUR[o.piece] ?? OHNE_FIGUR).hoehe * (FIGUR[o.piece]?.gruppe === 'place-schwer' ? 0.86 : 1) * (o.color === 'b' ? 0.98 : 1);

  const ARTEN = {
    pick(o) { schlag('pick', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: gewicht(o), pegel: 1.1, hall: 0.6 }); },

    place(o) { setzeAuf(o); },

    slide(o) { schlag('slide', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: gewicht(o) * (1 + streu(0.08)), pegel: 0.9, hall: 0.6, nebensache: true }); },

    // Holz an Holz, dann steht die schlagende Figur
    capture(o) {
      schlag('clack', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: gewicht(o) * 1.02, pegel: 0.8, hell: o.color === 'b' ? 0.9 : 1 });
      if (o.staerke > 0.5) schlag('clack', { t: o.t + 0.021 + Math.random() * 0.012, pan: o.pan, staerke: o.staerke * 0.45, hoehe: gewicht(o) * 1.12, pegel: 0.32 });
      setzeAuf(o, { t: 0.052 + Math.random() * 0.016 });
    },

    // König, dann Turm
    castle(o) {
      setzeAuf(o, { piece: 'k', pan: 0.03 });
      setzeAuf(o, { piece: 'r', t: 0.19 + Math.random() * 0.04, staerke: o.staerke * 0.92, pan: -0.05 });
    },

    // Bauer wird weggenommen, die schwere Figur gesetzt
    promote(o) {
      schlag('pick', { t: o.t, pan: o.pan + 0.06, staerke: Math.max(0.6, o.staerke), hoehe: 1.1, pegel: 1.2, hall: 0.6 });
      setzeAuf(o, { piece: o.piece && o.piece !== 'p' ? o.piece : 'q', t: 0.085, staerke: Math.min(1, o.staerke * 1.15), pegel: 1.06 });
    },

    // Fester, etwas härterer Aufsetzer
    check(o) {
      setzeAuf(o, { piece: o.piece ?? 'q', staerke: Math.max(0.8, o.staerke), hoehe: 1.05, pegel: 1.02 });
      schlag('clack', { t: o.t + 0.001, pan: o.pan, staerke: 0.7 * o.staerke, hoehe: 0.86, pegel: 0.42 });
    },

    topple(o) {
      const zuletzt = letzteZeit.get('sturz') ?? -Infinity;
      if (ctx.currentTime - zuletzt < 0.9) { ARTEN.drop({ ...o, staerke: o.staerke * 0.5 }); return; }
      letzteZeit.set('sturz', ctx.currentTime);
      schlag('topple', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: gewicht({ piece: 'k', ...o }) * 1.24, pegel: 1.05 });
    },

    drop(o) { schlag('drop', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: gewicht(o), pegel: 0.95 }); },

    // Figur wird zurückgestellt: zwei gedämpfte Berührungen, kein Fehlerton
    illegal(o) {
      setzeAuf(o, { staerke: o.staerke * 0.35, pegel: 0.75, hell: 0.55, hoehe: 0.94 });
      setzeAuf(o, { t: 0.085 + Math.random() * 0.02, staerke: o.staerke * 0.22, pegel: 0.6, hell: 0.5, hoehe: 0.9 });
    },

    clock(o) { schlag('clock', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: o.color === 'b' ? 0.97 : 1, pegel: 1 }); },

    tick(o) { schlag('tick', { t: o.t, pan: o.pan, staerke: o.staerke, pegel: 1, hall: 0.5, nebensache: true }); },

    step(o) {
      fuss = -fuss; // linker und rechter Fuß klingen nie ganz gleich
      schlag('step', { t: o.t, pan: o.pan, staerke: o.staerke, hoehe: 1 + fuss * 0.03, pegel: 1, nebensache: true });
    },

    // Mehrere Figuren werden zügig, aber ungleichmäßig hingestellt
    setup(o) {
      const wer = ['p', 'n', 'p', 'r', 'b', 'p', 'q', 'p', 'k'];
      let t = 0;
      for (const piece of wer) {
        setzeAuf(o, { piece, t, staerke: o.staerke * (0.4 + Math.random() * 0.45), pegel: 0.72, pan: streu(0.5) });
        t += 0.075 + Math.random() * 0.095;
      }
    },

    // Beide Uhrdrücker nacheinander: die Uhr wird angehalten
    end(o) {
      schlag('clock', { t: o.t, pan: o.pan - 0.07, staerke: o.staerke * 0.7, hoehe: 0.98, pegel: 0.9 });
      schlag('clock', { t: o.t + 0.27, pan: o.pan + 0.07, staerke: o.staerke * 0.55, hoehe: 0.93, pegel: 0.85 });
    },

    ui(o) { schlag('ui', { t: o.t, pan: o.pan, staerke: o.staerke, pegel: 0.8, hall: 0.4 }); },
  };

  function play(kind, optionen) {
    try {
      if (!Object.hasOwn(ARTEN, kind) || !bereit()) return;
      const { strength, pan, piece, color, delay } = optionen ?? {};
      const o = {
        staerke: begrenze(zahl(strength, 1), 0.02, 1),
        pan: begrenze(zahl(pan, 0), -1, 1),
        t: begrenze(zahl(delay, 0), 0, 30),
        piece: typeof piece === 'string' ? piece.toLowerCase() : undefined,
        color,
      };
      if (o.piece === undefined) delete o.piece;
      const jetzt = ctx.currentTime + o.t;
      const sperre = SPERRE[kind];
      if (sperre && Math.abs(jetzt - (letzteZeit.get(kind) ?? -Infinity)) < sperre) return;
      letzteZeit.set(kind, jetzt);
      ARTEN[kind](o);
    } catch { /* Ton darf nie stören */ }
  }

  // ---------------------------------------------------------------- Regler
  function stelleMeister() {
    if (!netz) return;
    try { netz.meister.gain.setTargetAtTime(an ? laut : 0, ctx.currentTime, 0.015); } catch { /* egal */ }
  }

  function setEnabled(wert) { an = Boolean(wert); stelleMeister(); }
  function setVolume(wert) { laut = begrenze(zahl(wert, laut), 0, 1); stelleMeister(); }

  function suspend() {
    ruht = true;
    clearTimeout(pruefer);
    try { if (!context && ctx?.state === 'running') ctx.suspend().catch(() => {}); } catch { /* egal */ }
  }

  function resume() {
    ruht = false;
    if (entsperrt && !context) wecke(); // reicht das auf iOS nicht, übernimmt unlock() bei der nächsten Geste
  }

  function dispose() {
    if (entsorgt) return;
    entsorgt = true;
    clearTimeout(pruefer);
    if (context) { ctx = null; netz = null; } else verwirfKontext();
    puffer.clear();
  }

  if (context) {
    ctx = context;
    netz = baueNetz(ctx);
    entsperrt = true;
  }

  return { unlock, preload, setEnabled, setVolume, play, suspend, resume, dispose };
}
