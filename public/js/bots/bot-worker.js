// Modul-Worker: nimmt Auftraege entgegen und rechnet sie in Scheiben (eine Iteration je Scheibe).
// Nachrichten hinein: { type:'bot', id, botId, req, limits } | { type:'analyse', id, req } | { type:'stop' }
// Nachrichten heraus: { type:'bereit' } | { type:'info', id, data } | { type:'ergebnis', id, data }
//                     { type:'fehler', id, message } | { type:'gestoppt' }
import { thinkBot, thinkAnalyse } from './brain.js';

let current = 0;

// Pause ueber einen MessageChannel: laesst wartende Nachrichten durch, ohne die 4-ms-Bremse von setTimeout.
const channel = new MessageChannel();
let wake = null;
channel.port1.onmessage = () => { const w = wake; wake = null; if (w) w(); };
const pause = () => new Promise((resolve) => { wake = resolve; channel.port2.postMessage(0); });

async function run(id, gen) {
  current = id;
  try {
    let lastPause = Date.now();
    let step = gen.next();
    while (!step.done) {
      self.postMessage({ type: 'info', id, data: step.value });
      if (Date.now() - lastPause > 12) {
        await pause();
        lastPause = Date.now();
        if (current !== id) return;
      }
      step = gen.next();
    }
    self.postMessage({ type: 'ergebnis', id, data: step.value });
  } catch (err) {
    self.postMessage({ type: 'fehler', id, message: String((err && err.message) || err) });
  } finally {
    if (current === id) current = 0;
  }
}

self.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type === 'stop') { current = 0; self.postMessage({ type: 'gestoppt', id: msg.id }); }
  else if (msg.type === 'bot') run(msg.id, thinkBot(msg.botId, msg.req, msg.limits));
  else if (msg.type === 'analyse') run(msg.id, thinkAnalyse(msg.req));
};
self.postMessage({ type: 'bereit' });
