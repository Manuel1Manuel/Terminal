import { h, s } from './dom.js';

const KNAPP_MS = 20000;
const FAHNE_MS = 60000;

export function uhrText(ms) {
  const t = Math.max(0, ms);
  const sek = Math.floor(t / 1000);
  const zwei = (x) => String(x).padStart(2, '0');
  if (t < KNAPP_MS) return `0:${zwei(sek)},${Math.floor((t % 1000) / 100)}`;
  if (sek >= 3600) return `${Math.floor(sek / 3600)}:${zwei(Math.floor(sek / 60) % 60)}:${zwei(sek % 60)}`;
  return `${Math.floor(sek / 60)}:${zwei(sek % 60)}`;
}

/**
 * Uhr mit Fallblättchen: In der letzten Minute hebt sich das rote Plättchen wie bei einer
 * mechanischen Schachuhr an, bei null fällt es. Jede Ziffer hat eine feste Zelle, nichts springt.
 */
export class Uhr {
  constructor() {
    this.ziffern = h('span', { class: 'uhr-ziffern' });
    this.blatt = s('path', { d: 'M3 1L7.4 1L6.4 15L4 15Z', class: 'fahne-blatt' });
    this.fahne = s('svg', { viewBox: '0 0 18 18', class: 'fahne', 'aria-hidden': 'true' }, this.blatt, s('circle', { cx: 5.2, cy: 2.4, r: 1.5, class: 'fahne-stift' }));
    this.el = h('div', { class: 'uhr', role: 'timer', hidden: true }, this.fahne, this.ziffern);
    this.text = null; this.winkel = null; this.zustand = null;
  }

  setze(ms, aktiv) {
    const da = typeof ms === 'number' && Number.isFinite(ms);
    if (this.el.hidden === da) this.el.hidden = !da;
    if (!da) return;
    const text = uhrText(ms);
    if (text !== this.text) {
      while (this.ziffern.childNodes.length > text.length) this.ziffern.lastChild.remove();
      while (this.ziffern.childNodes.length < text.length) this.ziffern.append(h('span', null, ''));
      for (let i = 0; i < text.length; i++) {
        if (this.text !== null && this.text.length === text.length && this.text[i] === text[i]) continue;
        const z = this.ziffern.childNodes[i];
        z.textContent = text[i];
        z.className = text[i] >= '0' && text[i] <= '9' ? 'z' : 'z z-trenner';
      }
      this.text = text;
    }
    const winkel = ms <= 0 || ms >= FAHNE_MS ? 0 : Math.round((1 - ms / FAHNE_MS) * 84);
    if (winkel !== this.winkel) {
      this.winkel = winkel;
      this.blatt.style.transform = `rotate(${-winkel}deg)`;
      this.fahne.classList.toggle('fahne-da', ms < FAHNE_MS);
    }
    const zustand = `${aktiv ? 'laeuft' : ''} ${ms < KNAPP_MS ? 'knapp' : ''}`.trim();
    if (zustand !== this.zustand) { this.zustand = zustand; this.el.className = `uhr ${zustand}`.trim(); }
  }
}
