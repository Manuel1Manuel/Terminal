// Schachuhr mit monotoner Zeitquelle: Umstellen der Systemzeit ändert nichts an der Bedenkzeit.
export class Uhr {
  constructor(zeit, jetzt = () => performance.now()) {
    this.jetzt = jetzt;
    this.zeit = zeit; // { baseMs, incMs } oder null
    this.stand = { w: zeit?.baseMs ?? 0, b: zeit?.baseMs ?? 0 };
    this.laeuft = null;
    this.seit = 0;
  }

  rest(farbe) {
    return Math.max(0, this.stand[farbe] - (this.laeuft === farbe ? this.jetzt() - this.seit : 0));
  }

  zeiten() { return { w: this.rest('w'), b: this.rest('b') }; }

  /** Setzt Restzeiten; `alter` = wie viele ms die Angabe für die laufende Uhr schon alt ist. */
  setze({ w, b, laeuft = null }, alter = 0) {
    this.stand = { w, b };
    this.laeuft = this.zeit ? laeuft : null;
    this.seit = this.jetzt() - alter;
  }

  halte() {
    this.stand = this.zeiten();
    this.laeuft = null;
  }

  /** `farbe` hat gezogen. Die Uhr startet erst nach dem ersten Zug der Partie (ohne Zuschlag). */
  druecke(farbe, ersterZug) {
    if (!this.zeit) return;
    this.halte();
    if (!ersterZug) this.stand[farbe] += this.zeit.incMs;
    this.laeuft = farbe === 'w' ? 'b' : 'w';
    this.seit = this.jetzt();
  }

  /** Farbe, deren Zeit abgelaufen ist, oder null. */
  abgelaufen() { return this.laeuft && this.rest(this.laeuft) <= 0 ? this.laeuft : null; }
}
