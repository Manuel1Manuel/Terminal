// Oeffentliche Schnittstelle der Bots (siehe docs/ARCHITEKTUR.md, Abschnitt B).
// Rechnet in einem Modul-Worker; faellt der Worker aus, wird er neu gestartet, notfalls rechnet die Hauptseite kurz selbst.
import { PERSONAS, personaById } from './personas.js';
import { thinkBot, thinkAnalyse, drain, emergencyMove } from './brain.js';

/** Alle Gegner, aufsteigend nach Staerke. elo ist ein SCHAETZWERT, keine gemessene Wertung. */
export const BOTS = PERSONAS.map(({ id, name, elo, beschreibung, stil }) => Object.freeze({ id, name, elo, beschreibung, stil }));

const START_TIMEOUT = 10000;  // so lange darf das Laden des Workers dauern
const GRACE = 2500;           // Reserve ueber dem harten Zeitlimit, bevor der Worker als haengend gilt
const STOP_ACK = 80;          // reagiert der Worker so lange nicht auf den Abbruch, wird er beendet
const INLINE_MS = 250;        // Rechenzeit im Notbetrieb ohne Worker

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Verwaltet einen Worker mit hoechstens einem laufenden Auftrag. */
class EngineClient {
  constructor() {
    this.worker = null; this.ready = null; this.seq = 0; this.job = null; this.disposed = false; this.stopping = null;
  }

  static supported() { return typeof Worker !== 'undefined'; }

  _spawn() {
    const w = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' });
    this.worker = w;
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('Worker startet nicht')); this._kill(w); }, START_TIMEOUT);
      this._readyFail = (e) => { clearTimeout(timer); reject(e); };
      this._readyOk = () => { clearTimeout(timer); resolve(); };
    });
    this.ready.catch(() => {});
    w.onmessage = (event) => { if (this.worker === w) this._message(event.data || {}); };
    w.onerror = (event) => {
      if (event && event.preventDefault) event.preventDefault();
      if (this.worker === w) this._fail(new Error('Worker-Fehler: ' + ((event && event.message) || 'unbekannt')));
    };
    w.onmessageerror = () => { if (this.worker === w) this._fail(new Error('Worker-Nachricht unlesbar')); };
  }

  _kill(w = this.worker) {
    if (!w) return;
    try { w.terminate(); } catch { /* schon beendet */ }
    if (this.worker === w) { this.worker = null; this.ready = null; }
  }

  _fail(err) {
    if (this._readyFail) this._readyFail(err);
    this._kill();
    const job = this.job;
    this.job = null;
    if (job) { clearTimeout(job.timer); job.reject(err); }
  }

  _message(msg) {
    if (msg.type === 'bereit') { this._readyOk(); return; }
    if (msg.type === 'gestoppt') { if (this.stopping) this.stopping(); return; }
    const job = this.job;
    if (!job || msg.id !== job.id) return;
    if (msg.type === 'info') { job.last = msg.data; if (job.onInfo) job.onInfo(msg.data); return; }
    this.job = null;
    clearTimeout(job.timer);
    if (msg.type === 'ergebnis') job.resolve(msg.data); else job.reject(new Error(msg.message || 'Fehler in der Engine'));
  }

  /** Auftrag ausfuehren. Wirft bei Fehlern; token.cancelled bedeutet: Ergebnis nicht mehr gewuenscht. */
  async run(message, hardMs, token, onInfo) {
    if (this.stopWait) await this.stopWait;
    if (token.cancelled) throw new Error('abgebrochen');
    if (!this.worker) this._spawn();
    await this.ready;
    if (token.cancelled || !this.worker) throw new Error('abgebrochen');
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this._fail(new Error('Worker antwortet nicht')), hardMs + GRACE);
      this.job = { id, resolve, reject, timer, onInfo, last: null };
      this.worker.postMessage({ ...message, id });
    });
  }

  /** Laufenden Auftrag sofort aufgeben. Antwortet der Worker nicht rasch, wird er beendet und spaeter neu gestartet. */
  abort() {
    const job = this.job;
    if (!job) return;
    this.job = null;
    clearTimeout(job.timer);
    job.reject(new Error('abgebrochen'));
    const w = this.worker;
    if (!w) return;
    this.stopWait = new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.stopping = null; this.stopWait = null; resolve(); };
      const t = setTimeout(() => { this._kill(w); done(); }, STOP_ACK);
      this.stopping = done;
      try { w.postMessage({ type: 'stop' }); } catch { this._kill(w); done(); }
    });
  }

  dispose() {
    this.disposed = true;
    if (this.job) { clearTimeout(this.job.timer); const j = this.job; this.job = null; j.reject(new Error('abgebrochen')); }
    if (this._readyFail) this._readyFail(new Error('abgebrochen'));
    this._kill();
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : null);

function cleanRequest(r = {}) {
  return { fen: r.fen || null, startFen: r.startFen || null, moves: Array.isArray(r.moves) ? r.moves.map(String) : [] };
}

/** Bedenkzeit planen: softMs/hardMs fuer die Engine, showMs = Dauer, nach der der Zug erscheinen soll. */
export function planTime(persona, req) {
  const black = /\sb\s/.test(req.fen || '') || (!req.fen && (req.moves || []).length % 2 === 1);
  const left = num(black ? req.btime : req.wtime), inc = num(black ? req.binc : req.winc) || 0;
  const plies = (req.moves || []).length;
  let show = (650 + 1500 * Math.random() * Math.random() + 450 * Math.random()) * persona.tempo;
  if (plies < 10) show *= 0.6;
  let soft = persona.full ? 2300 : 1400, hard = persona.full ? 3000 : 2000;
  if (left !== null) {
    const budget = left / 34 + inc * 0.7;                       // vertraegliche Zeit je Zug
    show = Math.min(show, budget);
    soft = Math.min(soft, budget * 1.1);
    hard = Math.min(hard, budget * 2.2, Math.max(20, left * 0.12));
    if (left < 10000 && inc < 1000) { show = Math.min(show, left / 60); soft = Math.min(soft, left / 45); hard = Math.min(hard, left / 25); }
    show = Math.max(show, Math.min(400, budget));
  } else show = Math.max(400, show);
  soft = Math.max(15, soft); hard = Math.max(25, hard, soft);
  return { softMs: Math.round(soft), hardMs: Math.round(hard), showMs: Math.round(clamp(show, 0, 3000)), tight: left !== null && left < 20000 };
}

/**
 * Bot erzeugen.
 * getMove(...) -> Promise<{ uci, evalCp, mate, depth, pv, aborted? }>; evalCp und mate aus Sicht von Weiss.
 * Liefert immer einen legalen Zug, solange einer existiert; ist die Partie zu Ende, wird die Zusage abgelehnt.
 * Nach stop() wird die laufende Zusage sofort mit dem bisher besten Zug und aborted:true erfuellt.
 */
export function createBot(id) {
  const persona = personaById(id);
  if (!persona) throw new Error('Unbekannter Bot: ' + id);
  const info = BOTS.find((b) => b.id === id);
  const client = new EngineClient();
  let active = null, disposed = false;

  function fallback(req) {
    let uci = null;
    try { uci = emergencyMove(req); } catch { uci = null; }
    if (!uci) throw new Error('Kein legaler Zug vorhanden');
    return { uci, evalCp: 0, mate: null, depth: 0, pv: [uci], close: 1 };
  }

  async function compute(req, plan, token) {
    if (EngineClient.supported()) {
      for (let attempt = 0; attempt < 2 && !token.cancelled; attempt++) {
        try {
          return await client.run({ type: 'bot', botId: id, req, limits: { softMs: plan.softMs, hardMs: plan.hardMs } }, plan.hardMs, token, (d) => { token.best = d.uci; });
        } catch (err) {
          if (token.cancelled) throw err;
          // naechster Versuch mit frischem Worker, danach Notbetrieb
        }
      }
      if (token.cancelled) throw new Error('abgebrochen');
    }
    const ms = Math.min(plan.hardMs, INLINE_MS);
    try { return drain(thinkBot(id, req, { softMs: ms * 0.7, hardMs: ms })); } catch { return fallback(req); }
  }

  function stop() {
    const a = active;
    if (!a) return;
    active = null;
    a.token.cancelled = true;
    client.abort();
    try {
      const f = fallback(a.req);
      if (a.token.result) a.finish({ ...a.token.result, aborted: true });
      else a.finish(a.token.best ? { ...f, uci: a.token.best, pv: [a.token.best], aborted: true } : { ...f, aborted: true });
    } catch (err) { a.fail(err); }
  }

  function getMove(input) {
    if (disposed) return Promise.reject(new Error('Bot wurde beendet'));
    stop();
    const req = cleanRequest(input), t0 = Date.now(), plan = planTime(persona, { ...input, ...req });
    const token = { cancelled: false, best: null, result: null };
    return new Promise((resolve, reject) => {
      const entry = { token, req, finish: resolve, fail: reject };
      active = entry;
      (async () => {
        let r = await compute(req, plan, token);
        if (token.cancelled) return;
        if (!r || !r.uci) r = fallback(req);
        const out = { uci: r.uci, evalCp: r.evalCp, mate: r.mate === undefined ? null : r.mate, depth: r.depth, pv: r.pv };
        token.result = out;
        // Selbstverstaendliche Zuege kommen schneller, Entscheidungen zwischen gleich guten Zuegen langsamer
        const factor = r.close === 0 ? 0.35 : clamp(0.6 + (r.close || 1) * 0.13, 0.7, 1.35);
        let show = plan.showMs * factor;
        if (!plan.tight) show = clamp(show, Math.min(400, plan.showMs), 3000);
        const rest = show - (Date.now() - t0);
        if (rest > 0) await sleep(rest);
        if (token.cancelled) return;
        if (active === entry) active = null;
        resolve(out);
      })().catch((err) => { if (!token.cancelled) { if (active === entry) active = null; reject(err); } });
    });
  }

  return {
    info, getMove, stop,
    dispose() { stop(); disposed = true; client.dispose(); },
  };
}

/**
 * Analyse mit voller Staerke (Bewertungsbalken, Tipp, Partieanalyse).
 * analyse({ fen, depth, movetimeMs, moves?, startFen? }) -> Promise<{ bestUci, evalCp, mate, depth, pv, aborted? }>
 * evalCp und mate aus Sicht von Weiss (mate > 0: Weiss setzt matt; 0: matt steht auf dem Brett).
 * bestUci ist null, wenn die Partie beendet ist oder vor dem ersten Ergebnis abgebrochen wurde.
 */
export function createAnalyzer() {
  const client = new EngineClient();
  let active = null, disposed = false;
  const empty = { bestUci: null, evalCp: 0, mate: null, depth: 0, pv: [] };

  function stop() {
    const a = active;
    if (!a) return;
    active = null;
    a.token.cancelled = true;
    client.abort();
    a.resolve({ ...empty, ...(a.token.last || {}), aborted: true });
  }

  async function compute(req, token) {
    const hard = req.movetimeMs > 0 ? req.movetimeMs : req.depth > 0 ? 20000 : 800;
    if (EngineClient.supported()) {
      for (let attempt = 0; attempt < 2 && !token.cancelled; attempt++) {
        try { return await client.run({ type: 'analyse', req }, hard, token, (d) => { token.last = d; }); } catch (err) { if (token.cancelled) throw err; }
      }
      if (token.cancelled) throw new Error('abgebrochen');
    }
    return drain(thinkAnalyse({ ...req, movetimeMs: Math.min(hard, INLINE_MS) }));
  }

  function analyse(input = {}) {
    if (disposed) return Promise.reject(new Error('Analyse wurde beendet'));
    stop();
    const req = { ...cleanRequest(input), depth: num(input.depth) || 0, movetimeMs: num(input.movetimeMs) || 0 };
    const token = { cancelled: false, last: null };
    return new Promise((resolve, reject) => {
      const entry = { token, resolve };
      active = entry;
      compute(req, token).then((r) => {
        if (token.cancelled) return;
        if (active === entry) active = null;
        resolve({ bestUci: r.bestUci, evalCp: r.evalCp, mate: r.mate, depth: r.depth, pv: r.pv });
      }, (err) => { if (!token.cancelled) { if (active === entry) active = null; reject(err); } });
    });
  }

  return { analyse, stop, dispose() { stop(); disposed = true; client.dispose(); } };
}
