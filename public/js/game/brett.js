// "Das aktive Brett": gleiche Schnittstelle wie Stage und Board2D, leitet an das gerade sichtbare weiter.
// Merkt sich, was zu sehen sein soll, damit ein Wechsel der Ansicht mitten in der Partie nichts verliert.
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export class Brett extends EventTarget {
  constructor() {
    super();
    this.aktiv = null;
    this.bekannt = new WeakSet();
    this.wechsel = this.neuerWechsel();
    this.fen = START_FEN; // im Menü steht das Brett aufgebaut da
    this.ausrichtung = 'w';
    this.bedienung = { colors: [], legalMoves: () => [] };
    this.marken = { lastMove: null, check: null, hint: null, premove: null };
    this.uhr = null;
    this.pause = false;
  }

  neuerWechsel() {
    const w = {};
    w.zusage = new Promise((r) => { w.fertig = r; });
    return w;
  }

  /** Macht `neu` sichtbar und bringt es auf den gemerkten Stand; das bisherige Brett wird angehalten. */
  aktiviere(neu) {
    if (neu === this.aktiv) return;
    const alt = this.aktiv;
    this.aktiv = neu;
    if (alt) {
      alt.setInteractive({ colors: [], legalMoves: () => [] });
      alt.setPaused(true);
    }
    if (!this.bekannt.has(neu)) {
      this.bekannt.add(neu);
      for (const name of ['move', 'select', 'sound', 'camera']) {
        neu.addEventListener(name, (e) => {
          if (neu === this.aktiv) this.dispatchEvent(new CustomEvent(name, { detail: e.detail }));
        });
      }
    }
    neu.setPaused(this.pause);
    neu.setOrientation(this.ausrichtung, { animate: false });
    neu.setPosition(this.fen, { animate: false });
    neu.setHighlights(this.marken);
    neu.setInteractive(this.bedienung);
    if (this.uhr) neu.setClock(...this.uhr);
    // Eine Animation des angehaltenen Bretts endet nie; wer darauf wartet, darf weitermachen.
    this.wechsel.fertig();
    this.wechsel = this.neuerWechsel();
  }

  spiele(fen, fn) {
    this.fen = fen;
    return this.aktiv ? Promise.race([fn(this.aktiv), this.wechsel.zusage]) : Promise.resolve();
  }

  playMove(zug) { return this.spiele(zug.after, (b) => b.playMove(zug)); }
  undoMove(zug, fen) { return this.spiele(fen, (b) => b.undoMove(zug, fen)); }
  toppleKing(farbe) { return this.spiele(this.fen, (b) => b.toppleKing?.(farbe)); }
  setPosition(fen, optionen) { this.fen = fen; return this.aktiv?.setPosition(fen, optionen); }
  rejectMove() { return this.aktiv?.rejectMove(); }
  setOrientation(farbe, optionen) { this.ausrichtung = farbe; this.aktiv?.setOrientation(farbe, optionen); }
  setInteractive(bedienung) { this.bedienung = bedienung; this.aktiv?.setInteractive(bedienung); }
  setHighlights(marken) { this.marken = marken; this.aktiv?.setHighlights(marken); }
  setClock(...uhr) { this.uhr = uhr; this.aktiv?.setClock(...uhr); }
  setPaused(pause) { this.pause = pause; this.aktiv?.setPaused(pause); }
}

/**
 * Lädt Ansichten bei Bedarf und schaltet um. `lader` = { '2d': async () => Brett, '3d': ... }.
 * Schnelles Hin- und Herschalten: nur der letzte Wunsch zählt, begonnenes Laden wird weiterverwendet.
 */
export class Ansichten {
  constructor(brett, lader, vorWechsel = () => {}) {
    Object.assign(this, { brett, lader, vorWechsel });
    this.geladen = {}; // Ansicht -> fertiges Brett
    this.laden = {}; // Ansicht -> laufende Zusage
    this.nr = 0;
    this.aktuelle = null;
  }

  /** true = sichtbar, false = inzwischen überholt. Wirft, wenn die Ansicht nicht geladen werden kann. */
  async zeige(ansicht) {
    const nr = ++this.nr;
    this.laden[ansicht] ??= this.lader[ansicht]().then(
      (b) => (this.geladen[ansicht] = b),
      (f) => { this.laden[ansicht] = null; throw f; }, // später erneut versuchen dürfen
    );
    let ziel;
    try {
      ziel = await this.laden[ansicht];
    } catch (f) {
      if (nr !== this.nr) return false;
      throw f;
    }
    if (nr !== this.nr) {
      if (ziel !== this.brett.aktiv) ziel.setPaused(true);
      return false;
    }
    this.vorWechsel(ansicht, ziel);
    this.brett.aktiviere(ziel);
    this.aktuelle = ansicht;
    return true;
  }
}
