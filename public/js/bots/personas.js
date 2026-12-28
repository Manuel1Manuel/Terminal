// Die Gegner. WICHTIG: Alle Elo-Zahlen sind grobe SCHAETZWERTE, keine gemessenen Wertungen.
// Abgesichert ist nur die Reihenfolge der Stufen (Bot-gegen-Bot-Serien), nicht der Zahlenwert.
//
// Stellschrauben je Bot (nur fuer die Engine, die Oberflaeche braucht sie nicht):
//   depth      [kleinste, groesste] Rechentiefe in Halbzuegen, je Zug zufaellig dazwischen
//   qMax       so viele Schlagzuege verfolgt der Bot am Ende einer Variante weiter
//   blind      Wahrscheinlichkeit, eine Antwort im Voraus zu uebersehen (lange Diagonalen, Rueckzuege oefter)
//   miss       Wahrscheinlichkeit, einen eigenen guten Zug gar nicht erst zu sehen
//   mate1      Wahrscheinlichkeit, ein einzuegiges Matt zu finden
//   temp       Streuung der Zugwahl in Hundertstelbauern
//   window     so viel schlechter als der beste Kandidat darf der gewaehlte Zug hoechstens sein
//   noise      Fehleinschaetzung von Stellungen in Hundertstelbauern
//   book       [Halbzuege, Wahrscheinlichkeit] der Buchkenntnis; taste = Vorliebe fuer Variantenarten
//   eval       Bewertungsstil: eigener/gegnerischer Koenigsangriff, Figurenspiel, Bauernstruktur (Prozent)
//   bonus      Zuschlaege in Hundertstelbauern je Zugmerkmal
//   tempo      Faktor auf die natuerliche Bedenkzeit

// Die ids sind interne Kennungen (gespeicherte Partien, Tests) und bleiben auch bei neuen Namen gleich.
export const PERSONAS = [
  {
    id: 'emil', name: 'Julian', elo: 400, stil: 'verspielt',
    beschreibung: 'Kennt die Regeln erst seit Kurzem und zieht nach Gefühl. Was offen herumsteht, nimmt er gern mit, lange Diagonalen übersieht er oft.',
    depth: [1, 1], qMax: 1, blind: 0.42, miss: 0.3, mate1: 0.6, temp: 75, window: 230, noise: 95,
    book: [2, 0.7], taste: {}, eval: { own: 60, opp: 30, mobility: 50, structure: 30 },
    bonus: { check: 22, capture: 14, toward: 5, pawnPush: 8 }, tempo: 0.75,
  },
  {
    id: 'lotte', name: 'Sädock', elo: 700, stil: 'mutig',
    beschreibung: 'Ein Hund. Stürmt drauflos, liebt Schachgebote und jagt gern mit der Dame. Passt auf seine Figuren auf, aber nicht immer auf deine Drohungen.',
    depth: [1, 2], qMax: 2, blind: 0.26, miss: 0.17, mate1: 0.82, temp: 52, window: 170, noise: 65,
    book: [4, 0.8], taste: { a: 2 }, eval: { own: 120, opp: 50, mobility: 70, structure: 50 },
    bonus: { check: 18, capture: 6, toward: 6, queen: 8 }, tempo: 0.8,
  },
  {
    id: 'jonas', name: 'Voter', elo: 1000, stil: 'ausgeglichen',
    beschreibung: 'Solider Vereinsneuling: entwickelt seine Figuren, rochiert früh und sieht einfache Taktik. Zweizügige Drohungen entgehen ihm manchmal.',
    depth: [2, 2], qMax: 3, blind: 0.15, miss: 0.09, mate1: 0.95, temp: 36, window: 120, noise: 42,
    book: [6, 0.9], taste: { s: 2 }, eval: { own: 100, opp: 80, mobility: 90, structure: 80 },
    bonus: { castle: 25 }, tempo: 0.95,
  },
  {
    id: 'frieda', name: 'Kriezus', elo: 1250, stil: 'Gambit-Fan',
    beschreibung: 'Opfert in der Eröffnung gern einen Bauern für schnelle Entwicklung. Wer die Gabe annimmt, sollte seinen König im Auge behalten.',
    depth: [2, 3], qMax: 5, blind: 0.085, miss: 0.045, mate1: 1, temp: 27, window: 85, noise: 28,
    book: [12, 0.95], taste: { g: 7, a: 2, s: 0.3, p: 0.3 }, eval: { own: 150, opp: 80, mobility: 135, structure: 70 },
    bonus: { check: 8, toward: 4, sacrifice: 28 }, tempo: 0.9,
  },
  {
    id: 'anton', name: 'Adam Riese', elo: 1500, stil: 'defensiv',
    beschreibung: 'Rechnet alles ganz genau nach. Baut eine Festung, wartet auf deinen Fehler und lässt kaum etwas hängen.',
    depth: [3, 4], qMax: 8, blind: 0.04, miss: 0.02, mate1: 1, temp: 18, window: 55, noise: 18,
    book: [10, 0.95], taste: { s: 4, a: 0.3, g: 0.1 }, eval: { own: 60, opp: 150, mobility: 85, structure: 120 },
    bonus: { castle: 20, trade: 10, toward: -2 }, tempo: 1.1,
  },
  {
    id: 'clara', name: 'Simon Keller', elo: 1750, stil: 'positionell',
    beschreibung: 'Sammelt kleine Vorteile: gute Felder, gesunde Bauern, offene Linien. Du merkst oft erst im Endspiel, dass du schlechter stehst.',
    depth: [5, 5], qMax: 16, blind: 0.012, miss: 0.006, mate1: 1, temp: 11, window: 32, noise: 9,
    book: [14, 1], taste: { p: 4, s: 1.5, g: 0.1 }, eval: { own: 80, opp: 110, mobility: 110, structure: 140 },
    bonus: { center: 1 }, tempo: 1.1,
  },
  {
    id: 'viktor', name: 'Manuel', elo: 2000, stil: 'angriffslustig',
    beschreibung: 'Rechnet schnell und tief und zielt immer auf deinen König. Gib ihm keine offenen Linien.',
    depth: [7, 8], qMax: 64, blind: 0, miss: 0, mate1: 1, temp: 6, window: 18, noise: 0,
    book: [16, 1], taste: { a: 4, g: 1.5 }, eval: { own: 150, opp: 90, mobility: 115, structure: 90 },
    bonus: { check: 2, toward: 1 }, tempo: 1.05,
  },
  {
    id: 'theodora', name: 'Hager Max', elo: 2300, stil: 'universell',
    beschreibung: 'Der Stärkste im Haus. Keine absichtlichen Fehler: Er nutzt die volle Rechenkraft deines Geräts.',
    full: true, book: [18, 1], taste: { p: 1.3 }, tempo: 1.2,
  },
];

export const personaById = (id) => PERSONAS.find((p) => p.id === id) || null;
