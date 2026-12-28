// Eigene Schachengine: reine Rechenlogik ohne DOM, laeuft im Web Worker und in Node.
//
// Aufbau
//   Brett      0x88-Feld (Uint8Array 128) plus Figurenlisten, inkrementelle Zobrist-Schluessel
//   Zuege      32-Bit-Zahl: von(7) | nach(7)<<7 | Umwandlung(3)<<14 | geschlagen(4)<<17 | Sonderfall(2)<<21
//   Suche      iterative Vertiefung mit PVS, Transpositionstabelle, Null-Move, LMR, Futility, SEE, Ruhesuche
//   Bewertung  zwischen Mittel- und Endspiel ueberblendet, aus Sicht der Seite am Zug in Hundertstelbauern
//
// Herkunft: Die Verfahren (Alpha-Beta/PVS, Nullzug, spaete Reduktionen, Zobrist-Schluessel, 0x88, SEE, abgestufte
// Bewertung) sind allgemein bekannte Schachprogrammier-Methoden. Programmtext und Bewertungszahlen sind eigene; es
// steckt kein Quellcode einer anderen Engine darin. Der Zufallsgenerator ist das gemeinfreie Mulberry32, die
// Mischkonstanten der Hashfunktionen sind die allgemein gebraeuchlichen aus xxHash.
//
// Der Zustand liegt bewusst auf Modulebene (schneller Zugriff). Je Worker gibt es genau eine Engine.

// ---------------------------------------------------------------------------------------------
// Grundkonstanten
// ---------------------------------------------------------------------------------------------
const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const WP = 1, WN = 2, WB = 3, WR = 4, WQ = 5, WK = 6;
const BP = 9, BN = 10, BB = 11, BR = 12, BQ = 13, BK = 14;

const SP_EP = 1, SP_CASTLE = 2, SP_DOUBLE = 3;

export const MATE = 30000;
export const MATE_BOUND = 29000;
const INF = 31000;
const NO_EVAL = -32000;
const MAX_PLY = 100;
const HIST = 2048;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const KNIGHT_D = [31, 33, 14, 18, -31, -33, -14, -18];
const KING_D = [1, -1, 16, -16, 15, 17, -15, -17];
const BISHOP_D = [15, 17, -15, -17];
const ROOK_D = [1, -1, 16, -16];

const SQ64 = new Uint8Array(128);
for (let s = 0; s < 128; s++) SQ64[s] = ((s >> 4) << 3) | (s & 7);

// Tabellen ueber die Felddifferenz (nach - von + 128): wer koennte so ziehen, welche Schrittrichtung, Koenigsabstand.
const ATT = new Uint8Array(256);
const STEP = new Int8Array(256);
const DIST = new Uint8Array(256);
const A_KNIGHT = 1, A_DIAG = 2, A_LINE = 4, A_KING = 8;
for (const d of KNIGHT_D) ATT[d + 128] |= A_KNIGHT;
for (const d of KING_D) ATT[d + 128] |= A_KING;
for (const d of BISHOP_D) for (let i = 1; i < 8; i++) { ATT[d * i + 128] |= A_DIAG; STEP[d * i + 128] = d; }
for (const d of ROOK_D) for (let i = 1; i < 8; i++) { ATT[d * i + 128] |= A_LINE; STEP[d * i + 128] = d; }
for (let a = 0; a < 128; a++) if (!(a & 0x88)) for (let b = 0; b < 128; b++) if (!(b & 0x88)) {
  DIST[b - a + 128] = Math.max(Math.abs((a >> 4) - (b >> 4)), Math.abs((a & 7) - (b & 7)));
}

// ---------------------------------------------------------------------------------------------
// Zobrist-Zahlen (fester Startwert, damit Ergebnisse reproduzierbar sind)
// ---------------------------------------------------------------------------------------------
let rngState = 0x2F6E2B1;
function rnd32() {
  rngState = (rngState + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) | 0;
}
const Z_LO = new Int32Array(16 * 128), Z_HI = new Int32Array(16 * 128);
const ZC_LO = new Int32Array(16), ZC_HI = new Int32Array(16);
const ZE_LO = new Int32Array(128), ZE_HI = new Int32Array(128);
for (let i = 0; i < Z_LO.length; i++) { Z_LO[i] = rnd32(); Z_HI[i] = rnd32(); }
for (let i = 0; i < 16; i++) { ZC_LO[i] = rnd32(); ZC_HI[i] = rnd32(); }
for (let i = 1; i < 128; i++) { ZE_LO[i] = rnd32(); ZE_HI[i] = rnd32(); }
const ZS_LO = rnd32(), ZS_HI = rnd32();

// ---------------------------------------------------------------------------------------------
// Bewertungsparameter
//
// Es gibt keine uebernommenen Zahlentabellen. Feldtabellen, Beweglichkeit und Freibauernwerte entstehen aus
// den wenigen Parametern unten nach einfachen Schachregeln (siehe buildTables). Startpunkt war die Lehrbuchregel
// Bauer 1, Leichtfigur gut 3, Turm 5, Dame gut 9. Danach wurden die Parameter an 38034 Stellungen aus 1470
// Partien dieser Engine gegen sich selbst angepasst und zwischen Startwert und Anpassung gemittelt. Einheit: Hundertstelbauern. Endung M = Mittelspiel, E = Endspiel.
// ---------------------------------------------------------------------------------------------
const DEFAULT_PARAMS = {
  // Material
  pawnM: 82, pawnE: 110, knightM: 333, knightE: 310, bishopM: 344, bishopE: 319, rookM: 510, rookE: 544, queenM: 1020, queenE: 911,
  // Bauer: Vorruecken, Besetzen der Mitte, Strafe fuer stehen gebliebene Mittelbauern
  pAdvM: 3, pAdvE: 4, pCenterM: 3, pHomeM: 7,
  // Springer: Zentrumsnaehe, Randstrafe, unentwickelt, Vorposten in der gegnerischen Haelfte
  nCenterM: 7, nCenterE: 4, nRimM: 7, nRimE: 6, nHomeM: 10, nAdvM: 9,
  // Laeufer: Zentrumsnaehe, unentwickelt, lange Diagonalen
  bCenterM: 2, bCenterE: 4, bHomeM: 12, bLongM: 6,
  // Turm: mittlere Linien, siebte Reihe
  rFileM: 4, rSeventhM: 19, rSeventhE: 18,
  // Dame: Zentrumsnaehe, im Endspiel staerker
  qCenterM: 0, qCenterE: 5,
  // Koenig: Rochadestellung, Vorlaufen und Mittellinien im Mittelspiel meiden, im Endspiel in die Mitte
  kCastleM: 23, kRankM: 16, kMidM: 16, kCenterE: 10,
  // Beweglichkeit: Spanne zwischen eingesperrt und voll beweglich
  nMobM: 40, nMobE: 69, bMobM: 56, bMobE: 102, rMobM: 42, rMobE: 109, qMobM: 42, qMobE: 92,
  // Bauernstruktur
  doubledM: 11, doubledE: 12, isolatedM: 14, isolatedE: 11, backwardM: 13, backwardE: 12, openWeakM: 4,
  supportM: 6, supportE: 2, passedM: 5, passedE: 5, passedBaseE: 3, passedGuardE: 4, passedKingE: 6, passedFreeE: 10, passedBlockE: 9,
  // Figurenmerkmale
  bishopPairM: 42, bishopPairE: 73, rookOpenM: 26, rookOpenE: 7, rookHalfM: 16, rookHalfE: 10, rookBehindKingM: 12, rookBehindKingE: 26,
  outpostM: 26, outpostE: 8, attackedByPawnM: 32, attackedByPawnE: 26, threatM: 38, threatE: 25,
  // Koenigssicherheit
  shieldFar: 14, shieldGone: 14, shieldOpen: 10, kingAttack: 105, tempo: 10,
};

const MAX_MOBILITY = [0, 0, 8, 13, 14, 27];
const SEE_VAL = [0, 100, 300, 320, 500, 900, 10000, 0, 0, 100, 300, 320, 500, 900, 10000, 0];
const PHASE = [0, 0, 1, 1, 2, 4, 0];

const V_MG = new Int16Array(16 * 128), V_EG = new Int16Array(16 * 128);
const MOB_MG = [null, null, new Int16Array(9), new Int16Array(14), new Int16Array(15), new Int16Array(28)];
const MOB_EG = [null, null, new Int16Array(9), new Int16Array(14), new Int16Array(15), new Int16Array(28)];
const PASS_MG = new Int16Array(8), PASS_EG = new Int16Array(8), CONN_MG = new Int16Array(8), CONN_EG = new Int16Array(8);
let P = { ...DEFAULT_PARAMS };
/** Feldwert einer weissen Figur nach Schachregeln; r = Reihe 0..7, f = Linie 0..7. Ergebnis [Mittelspiel, Endspiel]. */
function squareValue(t, r, f) {
  const cf = Math.min(f, 7 - f), cr = Math.min(r, 7 - r);   // Abstand vom Rand: 0 = Rand, 3 = Mitte
  const center = cf + cr - 3;                               // -3 Eckfeld ... +3 Zentrumsfeld
  const rim = cf === 0 || cr === 0;
  if (t === PAWN) {
    const steps = r - 1;
    let m = P.pawnM + P.pAdvM * steps, e = P.pawnE + P.pAdvE * steps;
    if (r >= 2 && r <= 4) m += P.pCenterM * (cf - 1) * (r === 2 ? 0.5 : 1);
    if (r === 1 && cf === 3) m -= P.pHomeM;
    return [m, e];
  }
  if (t === KNIGHT) {
    let m = P.knightM + P.nCenterM * center, e = P.knightE + P.nCenterE * center;
    if (rim) { m -= P.nRimM; e -= P.nRimE; }
    if (r === 0) m -= P.nHomeM;
    if (r >= 3 && r <= 5) m += P.nAdvM * (r - 2);
    return [m, e];
  }
  if (t === BISHOP) {
    let m = P.bishopM + P.bCenterM * center, e = P.bishopE + P.bCenterE * center;
    if (r === 0) m -= P.bHomeM;
    if (r === f || r === 7 - f) m += P.bLongM;
    return [m, e];
  }
  if (t === ROOK) {
    let m = P.rookM + P.rFileM * (cf - 1.5), e = P.rookE;
    if (r === 6) { m += P.rSeventhM; e += P.rSeventhE; }
    return [m, e];
  }
  if (t === QUEEN) return [P.queenM + P.qCenterM * center, P.queenE + P.qCenterE * center];
  let m = -P.kRankM * Math.min(r, 4);
  if (r === 0 && (f === 6 || f === 1)) m += P.kCastleM;
  else if (r === 0 && (f === 7 || f === 0 || f === 2)) m += P.kCastleM / 2;
  if (cf >= 2 && f !== 2) m -= P.kMidM;
  return [m, P.kCenterE * center];
}

function buildTables() {
  for (let t = PAWN; t <= KING; t++) for (let s = 0; s < 128; s++) if (!(s & 0x88)) {
    const [m, e] = squareValue(t, s >> 4, s & 7), mirrored = s ^ 0x70;
    V_MG[(t << 7) | s] = Math.round(m); V_EG[(t << 7) | s] = Math.round(e);
    V_MG[((t | 8) << 7) | mirrored] = -Math.round(m); V_EG[((t | 8) << 7) | mirrored] = -Math.round(e);
  }
  // Abnehmender Nutzen: die ersten Felder bringen am meisten. Nullpunkt bei einem Drittel der Hoechstzahl.
  const span = [null, null, [P.nMobM, P.nMobE], [P.bMobM, P.bMobE], [P.rMobM, P.rMobE], [P.qMobM, P.qMobE]];
  for (let t = KNIGHT; t <= QUEEN; t++) for (let n = 0; n <= MAX_MOBILITY[t]; n++) {
    const x = Math.sqrt(n / MAX_MOBILITY[t]) - Math.sqrt(1 / 3);
    MOB_MG[t][n] = Math.round(span[t][0] * x); MOB_EG[t][n] = Math.round(span[t][1] * x);
  }
  // Freibauern werden quadratisch, unterstuetzte Bauern linear mit jeder Reihe wertvoller
  for (let r = 1; r < 7; r++) {
    PASS_MG[r] = Math.round(P.passedM * (r - 1) * (r - 1)); PASS_EG[r] = Math.round(P.passedBaseE + P.passedE * (r - 1) * (r - 1));
    CONN_MG[r] = Math.round(P.supportM * r); CONN_EG[r] = Math.round(P.supportE * r);
  }
}
buildTables();

// ---------------------------------------------------------------------------------------------
// Stellungszustand
// ---------------------------------------------------------------------------------------------
const board = new Uint8Array(128);
const plist = new Uint8Array(16 * 16);
const pcount = new Uint8Array(16);
const pidx = new Uint8Array(128);
const kingSq = new Uint8Array(2);
let side = 0, castle = 0, ep = 0, half = 0, fullmove = 1;
let hlo = 0, hhi = 0, plo = 0, phi = 0;
let mgScore = 0, egScore = 0, phase = 0;
let sp = 0;

const S_CASTLE = new Uint8Array(HIST), S_EP = new Uint8Array(HIST), S_HALF = new Int32Array(HIST);
const S_LO = new Int32Array(HIST), S_HI = new Int32Array(HIST);
const S_PLO = new Int32Array(HIST), S_PHI = new Int32Array(HIST);
const S_MG = new Int32Array(HIST), S_EG = new Int32Array(HIST), S_PH = new Int32Array(HIST);

const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0x04] = 12; CASTLE_MASK[0x07] = 14; CASTLE_MASK[0x00] = 13;
CASTLE_MASK[0x74] = 3; CASTLE_MASK[0x77] = 11; CASTLE_MASK[0x70] = 7;

function put(pc, s) {
  board[s] = pc;
  const i = pcount[pc]++;
  plist[(pc << 4) | i] = s;
  pidx[s] = i;
}
function take(pc, s) {
  board[s] = 0;
  const n = --pcount[pc], i = pidx[s], last = plist[(pc << 4) | n];
  plist[(pc << 4) | i] = last;
  pidx[last] = i;
}
function shift(pc, from, to) {
  board[from] = 0;
  board[to] = pc;
  const i = pidx[from];
  plist[(pc << 4) | i] = to;
  pidx[to] = i;
}
function keyPiece(pc, s) {
  const k = (pc << 7) | s;
  hlo ^= Z_LO[k]; hhi ^= Z_HI[k];
  if ((pc & 7) === PAWN) { plo ^= Z_LO[k]; phi ^= Z_HI[k]; }
}

// ---------------------------------------------------------------------------------------------
// Angriffserkennung
// ---------------------------------------------------------------------------------------------
function attacked(s, by) {
  if (by === 0) {
    if (!((s - 15) & 0x88) && board[s - 15] === WP) return true;
    if (!((s - 17) & 0x88) && board[s - 17] === WP) return true;
  } else {
    if (!((s + 15) & 0x88) && board[s + 15] === BP) return true;
    if (!((s + 17) & 0x88) && board[s + 17] === BP) return true;
  }
  if (DIST[s - kingSq[by] + 128] === 1) return true;
  const c = by << 3;
  let b = (c | KNIGHT) << 4;
  for (let i = b, e = b + pcount[c | KNIGHT]; i < e; i++) if (ATT[s - plist[i] + 128] & A_KNIGHT) return true;
  for (let t = BISHOP; t <= QUEEN; t++) {
    const need = t === BISHOP ? A_DIAG : t === ROOK ? A_LINE : A_DIAG | A_LINE;
    b = (c | t) << 4;
    for (let i = b, e = b + pcount[c | t]; i < e; i++) {
      const f = plist[i], d = s - f + 128;
      if (ATT[d] & need) {
        const st = STEP[d];
        let q = f + st;
        while (q !== s && board[q] === 0) q += st;
        if (q === s) return true;
      }
    }
  }
  return false;
}

// Wie attacked(), aber nur anhand des Bretts: fuer Proben, bei denen die Figurenlisten nicht mitgefuehrt werden.
function attackedByScan(s, by) {
  const c = by << 3, pd = by === 0 ? -16 : 16;
  if (!((s + pd - 1) & 0x88) && board[s + pd - 1] === (c | PAWN)) return true;
  if (!((s + pd + 1) & 0x88) && board[s + pd + 1] === (c | PAWN)) return true;
  for (let i = 0; i < 8; i++) {
    let q = s + KNIGHT_D[i];
    if (!(q & 0x88) && board[q] === (c | KNIGHT)) return true;
    q = s + KING_D[i];
    if (!(q & 0x88) && board[q] === (c | KING)) return true;
  }
  for (let i = 0; i < 4; i++) {
    let q = s + BISHOP_D[i];
    while (!(q & 0x88) && board[q] === 0) q += BISHOP_D[i];
    if (!(q & 0x88) && (board[q] === (c | BISHOP) || board[q] === (c | QUEEN))) return true;
    q = s + ROOK_D[i];
    while (!(q & 0x88) && board[q] === 0) q += ROOK_D[i];
    if (!(q & 0x88) && (board[q] === (c | ROOK) || board[q] === (c | QUEEN))) return true;
  }
  return false;
}

// Ist das En-passant-Feld fuer die Seite "us" wirklich legal nutzbar? (wichtig fuer korrekte Wiederholungszaehlung)
function epUsable(target, us) {
  const own = (us << 3) | PAWN, back = us === 0 ? -16 : 16, victim = target ^ 16;
  const saved = board[victim];
  for (let k = -1; k <= 1; k += 2) {
    const f = target + back + k;
    if ((f & 0x88) || board[f] !== own) continue;
    board[f] = 0; board[victim] = 0; board[target] = own;
    const bad = attackedByScan(kingSq[us], us ^ 1);
    board[f] = own; board[victim] = saved; board[target] = 0;
    if (!bad) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Zug ausfuehren und zuruecknehmen
// ---------------------------------------------------------------------------------------------
function make(m) {
  const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, cap = (m >> 17) & 15, spec = (m >> 21) & 3;
  const pc = board[from], us = side, c = us << 3;
  S_CASTLE[sp] = castle; S_EP[sp] = ep; S_HALF[sp] = half;
  S_LO[sp] = hlo; S_HI[sp] = hhi; S_PLO[sp] = plo; S_PHI[sp] = phi;
  S_MG[sp] = mgScore; S_EG[sp] = egScore; S_PH[sp] = phase;
  sp++;
  half++;
  if (ep) { hlo ^= ZE_LO[ep]; hhi ^= ZE_HI[ep]; ep = 0; }
  if (cap) {
    const cs = spec === SP_EP ? to ^ 16 : to;
    take(cap, cs);
    keyPiece(cap, cs);
    mgScore -= V_MG[(cap << 7) | cs]; egScore -= V_EG[(cap << 7) | cs];
    phase -= PHASE[cap & 7];
    half = 0;
  }
  const kf = (pc << 7) | from;
  mgScore -= V_MG[kf]; egScore -= V_EG[kf];
  hlo ^= Z_LO[kf]; hhi ^= Z_HI[kf];
  if ((pc & 7) === PAWN) {
    half = 0;
    plo ^= Z_LO[kf]; phi ^= Z_HI[kf];
    if (promo) {
      take(pc, from);
      const np = c | promo, kn = (np << 7) | to;
      put(np, to);
      hlo ^= Z_LO[kn]; hhi ^= Z_HI[kn];
      mgScore += V_MG[kn]; egScore += V_EG[kn];
      phase += PHASE[promo];
    } else {
      shift(pc, from, to);
      const kt = (pc << 7) | to;
      hlo ^= Z_LO[kt]; hhi ^= Z_HI[kt]; plo ^= Z_LO[kt]; phi ^= Z_HI[kt];
      mgScore += V_MG[kt]; egScore += V_EG[kt];
      if (spec === SP_DOUBLE) {
        const them = c ^ 8 | PAWN;
        if ((!((to + 1) & 0x88) && board[to + 1] === them) || (!((to - 1) & 0x88) && board[to - 1] === them)) {
          const e = (from + to) >> 1;
          if (epUsable(e, us ^ 1)) { ep = e; hlo ^= ZE_LO[e]; hhi ^= ZE_HI[e]; }
        }
      }
    }
  } else {
    shift(pc, from, to);
    const kt = (pc << 7) | to;
    hlo ^= Z_LO[kt]; hhi ^= Z_HI[kt];
    mgScore += V_MG[kt]; egScore += V_EG[kt];
    if ((pc & 7) === KING) {
      kingSq[us] = to;
      if (spec === SP_CASTLE) {
        const rf = to > from ? to + 1 : to - 2, rt = to > from ? to - 1 : to + 1, rk = c | ROOK;
        shift(rk, rf, rt);
        const a = (rk << 7) | rf, b = (rk << 7) | rt;
        hlo ^= Z_LO[a] ^ Z_LO[b]; hhi ^= Z_HI[a] ^ Z_HI[b];
        mgScore += V_MG[b] - V_MG[a]; egScore += V_EG[b] - V_EG[a];
      }
    }
  }
  if (castle) {
    const nc = castle & CASTLE_MASK[from] & CASTLE_MASK[to];
    if (nc !== castle) {
      hlo ^= ZC_LO[castle] ^ ZC_LO[nc]; hhi ^= ZC_HI[castle] ^ ZC_HI[nc];
      castle = nc;
    }
  }
  side = us ^ 1;
  hlo ^= ZS_LO; hhi ^= ZS_HI;
}

function unmake(m) {
  const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, cap = (m >> 17) & 15, spec = (m >> 21) & 3;
  sp--;
  side ^= 1;
  const c = side << 3;
  castle = S_CASTLE[sp]; ep = S_EP[sp]; half = S_HALF[sp];
  hlo = S_LO[sp]; hhi = S_HI[sp]; plo = S_PLO[sp]; phi = S_PHI[sp];
  mgScore = S_MG[sp]; egScore = S_EG[sp]; phase = S_PH[sp];
  if (promo) {
    take(c | promo, to);
    put(c | PAWN, from);
  } else {
    const pc = board[to];
    shift(pc, to, from);
    if ((pc & 7) === KING) {
      kingSq[side] = from;
      if (spec === SP_CASTLE) {
        if (to > from) shift(c | ROOK, to - 1, to + 1); else shift(c | ROOK, to + 1, to - 2);
      }
    }
  }
  if (cap) put(cap, spec === SP_EP ? to ^ 16 : to);
}

function makeNull() {
  S_CASTLE[sp] = castle; S_EP[sp] = ep; S_HALF[sp] = half;
  S_LO[sp] = hlo; S_HI[sp] = hhi; S_PLO[sp] = plo; S_PHI[sp] = phi;
  S_MG[sp] = mgScore; S_EG[sp] = egScore; S_PH[sp] = phase;
  sp++;
  half = 0; // verhindert, dass ueber den Nullzug hinweg Wiederholungen gefunden werden
  if (ep) { hlo ^= ZE_LO[ep]; hhi ^= ZE_HI[ep]; ep = 0; }
  side ^= 1;
  hlo ^= ZS_LO; hhi ^= ZS_HI;
}
function unmakeNull() {
  sp--;
  side ^= 1;
  ep = S_EP[sp]; half = S_HALF[sp]; hlo = S_LO[sp]; hhi = S_HI[sp];
}

// ---------------------------------------------------------------------------------------------
// Zuggenerator (pseudolegal)
// ---------------------------------------------------------------------------------------------
const moveBuf = new Int32Array((MAX_PLY + 8) * 256);
const scoreBuf = new Int32Array((MAX_PLY + 8) * 256);

function genMoves(n, capsOnly) {
  const us = side, c = us << 3, them = us ^ 1;
  const fwd = us === 0 ? 16 : -16, startRank = us === 0 ? 1 : 6, promoRank = us === 0 ? 6 : 1;
  let b = (c | PAWN) << 4;
  for (let i = b, e = b + pcount[c | PAWN]; i < e; i++) {
    const f = plist[i], r = f >> 4, promo = r === promoRank;
    for (let k = -1; k <= 1; k += 2) {
      const t = f + fwd + k;
      if (t & 0x88) continue;
      const v = board[t];
      if (v !== 0) {
        if (v >> 3 === them) {
          const base = f | (t << 7) | (v << 17);
          if (promo) {
            moveBuf[n++] = base | (QUEEN << 14); moveBuf[n++] = base | (KNIGHT << 14);
            if (!capsOnly) { moveBuf[n++] = base | (ROOK << 14); moveBuf[n++] = base | (BISHOP << 14); }
          } else moveBuf[n++] = base;
        }
      } else if (t === ep && ep !== 0) {
        moveBuf[n++] = f | (t << 7) | ((c ^ 8 | PAWN) << 17) | (SP_EP << 21);
      }
    }
    const t = f + fwd;
    if (board[t] === 0) {
      if (promo) {
        const base = f | (t << 7);
        moveBuf[n++] = base | (QUEEN << 14);
        if (!capsOnly) {
          moveBuf[n++] = base | (KNIGHT << 14); moveBuf[n++] = base | (ROOK << 14); moveBuf[n++] = base | (BISHOP << 14);
        }
      } else if (!capsOnly) {
        moveBuf[n++] = f | (t << 7);
        if (r === startRank && board[t + fwd] === 0) moveBuf[n++] = f | ((t + fwd) << 7) | (SP_DOUBLE << 21);
      }
    }
  }
  b = (c | KNIGHT) << 4;
  for (let i = b, e = b + pcount[c | KNIGHT]; i < e; i++) {
    const f = plist[i];
    for (let k = 0; k < 8; k++) {
      const t = f + KNIGHT_D[k];
      if (t & 0x88) continue;
      const v = board[t];
      if (v === 0) { if (!capsOnly) moveBuf[n++] = f | (t << 7); }
      else if (v >> 3 === them) moveBuf[n++] = f | (t << 7) | (v << 17);
    }
  }
  for (let pt = BISHOP; pt <= QUEEN; pt++) {
    const first = pt === ROOK ? 0 : 4, last = pt === BISHOP ? 8 : pt === ROOK ? 4 : 8, start = pt === QUEEN ? 0 : first;
    b = (c | pt) << 4;
    for (let i = b, e = b + pcount[c | pt]; i < e; i++) {
      const f = plist[i];
      for (let k = start; k < last; k++) {
        const d = KING_D[k];
        let t = f + d;
        while (!(t & 0x88)) {
          const v = board[t];
          if (v === 0) { if (!capsOnly) moveBuf[n++] = f | (t << 7); }
          else { if (v >> 3 === them) moveBuf[n++] = f | (t << 7) | (v << 17); break; }
          t += d;
        }
      }
    }
  }
  const f = kingSq[us];
  for (let k = 0; k < 8; k++) {
    const t = f + KING_D[k];
    if (t & 0x88) continue;
    const v = board[t];
    if (v === 0) { if (!capsOnly) moveBuf[n++] = f | (t << 7); }
    else if (v >> 3 === them) moveBuf[n++] = f | (t << 7) | (v << 17);
  }
  if (!capsOnly && castle) {
    const ks = us === 0 ? 1 : 4, qs = us === 0 ? 2 : 8;
    if ((castle & (ks | qs)) && !attacked(f, them)) {
      if ((castle & ks) && board[f + 1] === 0 && board[f + 2] === 0 && !attacked(f + 1, them)) {
        moveBuf[n++] = f | ((f + 2) << 7) | (SP_CASTLE << 21);
      }
      if ((castle & qs) && board[f - 1] === 0 && board[f - 2] === 0 && board[f - 3] === 0 && !attacked(f - 1, them)) {
        moveBuf[n++] = f | ((f - 2) << 7) | (SP_CASTLE << 21);
      }
    }
  }
  return n;
}

// Kann der Zug den eigenen Koenig ueberhaupt freilegen? Falls nicht, entfaellt die teure Pruefung nach make().
function needsLegalCheck(m, inChk) {
  const from = m & 127, k = kingSq[side];
  return inChk || from === k || ((m >> 21) & 3) === SP_EP || (ATT[from - k + 128] & (A_DIAG | A_LINE)) !== 0;
}

function perftRec(depth, ply) {
  const base = ply << 8, end = genMoves(base, false), us = side;
  const inChk = attacked(kingSq[us], us ^ 1);
  let n = 0;
  for (let i = base; i < end; i++) {
    const m = moveBuf[i], chk = needsLegalCheck(m, inChk);
    make(m);
    if (!chk || !attacked(kingSq[us], us ^ 1)) n += depth > 1 ? perftRec(depth - 1, ply + 1) : 1;
    unmake(m);
  }
  return n;
}
export function perft(depth) { return depth < 1 ? 1 : perftRec(depth, 0); }

function legalList() {
  const end = genMoves(0, false), us = side, out = [];
  const all = moveBuf.slice(0, end);
  for (const m of all) {
    make(m);
    if (!attacked(kingSq[us], us ^ 1)) out.push(m);
    unmake(m);
  }
  return out;
}
function hasLegalMove(ply) {
  const base = ply << 8, end = genMoves(base, false), us = side;
  for (let i = base; i < end; i++) {
    const m = moveBuf[i];
    make(m);
    const ok = !attacked(kingSq[us], us ^ 1);
    unmake(m);
    if (ok) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Schlagabtausch auf einem Feld (SEE)
// ---------------------------------------------------------------------------------------------
const seeGain = new Int32Array(40);
const seeSq = new Uint8Array(40), seePc = new Uint8Array(40);

function leastAttacker(s, by) {
  const c = by << 3, pd = by === 0 ? -16 : 16;
  let q = s + pd - 1;
  if (!(q & 0x88) && board[q] === (c | PAWN)) return q;
  q = s + pd + 1;
  if (!(q & 0x88) && board[q] === (c | PAWN)) return q;
  if (pcount[c | KNIGHT]) for (let i = 0; i < 8; i++) {
    q = s + KNIGHT_D[i];
    if (!(q & 0x88) && board[q] === (c | KNIGHT)) return q;
  }
  let rook = -1, queen = -1;
  for (let i = 0; i < 4; i++) {
    const d = BISHOP_D[i];
    q = s + d;
    while (!(q & 0x88) && board[q] === 0) q += d;
    if (!(q & 0x88)) { if (board[q] === (c | BISHOP)) return q; if (board[q] === (c | QUEEN)) queen = q; }
  }
  for (let i = 0; i < 4; i++) {
    const d = ROOK_D[i];
    q = s + d;
    while (!(q & 0x88) && board[q] === 0) q += d;
    if (!(q & 0x88)) { if (board[q] === (c | ROOK)) rook = q; else if (board[q] === (c | QUEEN)) queen = q; }
  }
  if (rook >= 0) return rook;
  if (queen >= 0) return queen;
  return DIST[s - kingSq[by] + 128] === 1 && board[kingSq[by]] === (c | KING) ? kingSq[by] : -1;
}

function see(m) {
  const from = m & 127, to = (m >> 7) & 127, cap = (m >> 17) & 15, spec = (m >> 21) & 3, promo = (m >> 14) & 7;
  if (spec === SP_CASTLE) return 0;
  const origTo = board[to];
  let n = 0, by = side, f = from, d = 0;
  let onSq = promo ? promo : board[from] & 7;
  seeGain[0] = SEE_VAL[cap] + (promo ? SEE_VAL[promo] - 100 : 0);
  let epSq = -1;
  if (spec === SP_EP) { epSq = to ^ 16; board[epSq] = 0; }
  board[to] = 0;
  for (;;) {
    seeSq[n] = f; seePc[n++] = board[f];
    board[f] = 0;
    by ^= 1;
    f = leastAttacker(to, by);
    if (f < 0) break;
    if ((board[f] & 7) === KING && leastAttacker2(to, by ^ 1)) break;
    d++;
    seeGain[d] = SEE_VAL[onSq] - seeGain[d - 1];
    onSq = board[f] & 7;
  }
  // rueckwaerts aufloesen: jede Seite darf vor einem Verlustschlag aufhoeren
  while (d > 0) { d--; seeGain[d] = -Math.max(-seeGain[d], seeGain[d + 1]); }
  while (n > 0) { n--; board[seeSq[n]] = seePc[n]; }
  board[to] = origTo;
  if (epSq >= 0) board[epSq] = (side ^ 1) << 3 | PAWN;
  return seeGain[0];
}
function leastAttacker2(s, by) { return leastAttacker(s, by) >= 0; }

// ---------------------------------------------------------------------------------------------
// Bewertung
// ---------------------------------------------------------------------------------------------
// Stilgewichte in Prozent; attack[farbe] = Gewicht des Angriffs, den diese Farbe fuehrt.
const style = { attack: [100, 100], mobility: 100, structure: 100, noise: 0, seed: 1 };
let wAttW = 100, wAttB = 100, wMob = 100, wPawn = 100, wNoise = 0, wSeed = 1;

const PH_BITS = 13, PH_SIZE = 1 << PH_BITS;
const phLo = new Int32Array(PH_SIZE), phHi = new Int32Array(PH_SIZE);
const phMg = new Int16Array(PH_SIZE), phEg = new Int16Array(PH_SIZE);
const phPassW = new Int32Array(PH_SIZE), phPassB = new Int32Array(PH_SIZE); // je Linie 4 Bit: Reihe des Freibauern, 0 = keiner
const phFiles = new Int32Array(PH_SIZE);
const phUsed = new Uint8Array(PH_SIZE);

const wBack = new Int8Array(10), wFront = new Int8Array(10), bBack = new Int8Array(10), bFront = new Int8Array(10);

function evalPawns(slot) {
  let mg = 0, eg = 0, passW = 0, passB = 0, files = 0;
  wBack.fill(9); wFront.fill(-1); bBack.fill(-1); bFront.fill(9);
  const nw = pcount[WP], nb = pcount[BP];
  for (let i = 0; i < nw; i++) {
    const s = plist[(WP << 4) | i], f = (s & 7) + 1, r = s >> 4;
    if (r < wBack[f]) wBack[f] = r;
    if (r > wFront[f]) wFront[f] = r;
    files |= 1 << (f - 1);
  }
  for (let i = 0; i < nb; i++) {
    const s = plist[(BP << 4) | i], f = (s & 7) + 1, r = s >> 4;
    if (r > bBack[f]) bBack[f] = r;
    if (r < bFront[f]) bFront[f] = r;
    files |= 256 << (f - 1);
  }
  for (let i = 0; i < nw; i++) {
    const s = plist[(WP << 4) | i], f = (s & 7) + 1, r = s >> 4;
    const left = wBack[f - 1] < 9, right = wBack[f + 1] < 9;
    const open = bBack[f] < r;
    if (wFront[f] > r) { mg -= P.doubledM; eg -= P.doubledE; }
    const prot = (!((s - 15) & 0x88) && board[s - 15] === WP) || (!((s - 17) & 0x88) && board[s - 17] === WP);
    const phal = (!((s + 1) & 0x88) && board[s + 1] === WP) || (!((s - 1) & 0x88) && board[s - 1] === WP);
    if (prot || phal) { mg += CONN_MG[r]; eg += CONN_EG[r]; }
    else if (!left && !right) { mg -= open ? P.isolatedM + P.openWeakM : P.isolatedM; eg -= P.isolatedE; }
    else if (wBack[f - 1] > r && wBack[f + 1] > r) {
      const a = s + 32;
      if (!(a & 0x88) && ((!((a - 1) & 0x88) && board[a - 1] === BP) || (!((a + 1) & 0x88) && board[a + 1] === BP))) { mg -= open ? P.backwardM + P.openWeakM : P.backwardM; eg -= P.backwardE; }
    }
    if (open && wFront[f] === r && bBack[f - 1] <= r && bBack[f + 1] <= r) {
      passW |= r << ((f - 1) * 4);
      mg += PASS_MG[r]; eg += PASS_EG[r];
      if (prot) eg += P.passedGuardE * r;
    }
  }
  for (let i = 0; i < nb; i++) {
    const s = plist[(BP << 4) | i], f = (s & 7) + 1, r = s >> 4, rr = 7 - r;
    const left = bBack[f - 1] >= 0, right = bBack[f + 1] >= 0;
    const open = wBack[f] > r;
    if (bFront[f] < r) { mg += P.doubledM; eg += P.doubledE; }
    const prot = (!((s + 15) & 0x88) && board[s + 15] === BP) || (!((s + 17) & 0x88) && board[s + 17] === BP);
    const phal = (!((s + 1) & 0x88) && board[s + 1] === BP) || (!((s - 1) & 0x88) && board[s - 1] === BP);
    if (prot || phal) { mg -= CONN_MG[rr]; eg -= CONN_EG[rr]; }
    else if (!left && !right) { mg += open ? P.isolatedM + P.openWeakM : P.isolatedM; eg += P.isolatedE; }
    else if (bBack[f - 1] < r && bBack[f + 1] < r) {
      const a = s - 32;
      if (!(a & 0x88) && ((!((a - 1) & 0x88) && board[a - 1] === WP) || (!((a + 1) & 0x88) && board[a + 1] === WP))) { mg += open ? P.backwardM + P.openWeakM : P.backwardM; eg += P.backwardE; }
    }
    if (open && bFront[f] === r && wBack[f - 1] >= r && wBack[f + 1] >= r) {
      passB |= rr << ((f - 1) * 4);
      mg -= PASS_MG[rr]; eg -= PASS_EG[rr];
      if (prot) eg -= P.passedGuardE * rr;
    }
  }
  phUsed[slot] = 1; phLo[slot] = plo; phHi[slot] = phi;
  phMg[slot] = mg; phEg[slot] = eg; phPassW[slot] = passW; phPassB[slot] = passB; phFiles[slot] = files;
}

// Koenigsangriff: Kraft je Angreifer etwa im Verhaeltnis der Figurenwerte (3:3:5:9, gestaucht), dazu je Feld am Koenig
const ATTACK_FORCE = [0, 0, 3, 3, 4, 6, 0];
const pAtt = new Int32Array(256); // [farbe<<7 | feld] = Stempel, falls von einem Bauern dieser Farbe angegriffen
let pAttStamp = 1, pAttLo = 0, pAttHi = 0, pAttValid = false;
function buildPawnAttacks() {
  pAttStamp++;
  for (let i = 0, n = pcount[WP]; i < n; i++) { const s = plist[(WP << 4) | i]; pAtt[s + 15 & 127] = pAttStamp; pAtt[s + 17 & 127] = pAttStamp; }
  for (let i = 0, n = pcount[BP]; i < n; i++) { const s = plist[(BP << 4) | i]; pAtt[128 | (s - 15 & 127)] = pAttStamp; pAtt[128 | (s - 17 & 127)] = pAttStamp; }
  pAttLo = plo; pAttHi = phi; pAttValid = true;
}

function insufficient() {
  if (pcount[WP] | pcount[BP] | pcount[WR] | pcount[BR] | pcount[WQ] | pcount[BQ]) return false;
  const nn = pcount[WN] + pcount[BN], bb = pcount[WB] + pcount[BB];
  if (nn + bb <= 1) return true;
  if (nn > 0) return false;
  // nur Laeufer: remis, wenn alle auf derselben Feldfarbe stehen
  let col = -1;
  for (let c = 0; c <= 8; c += 8) for (let i = 0; i < pcount[c | BISHOP]; i++) {
    const s = plist[((c | BISHOP) << 4) | i], k = ((s >> 4) + s) & 1;
    if (col >= 0 && k !== col) return false;
    col = k;
  }
  return true;
}

let eMg = 0, eEg = 0; // Ausgaberegister von evalSide

function evalSide(us, files) {
  const c = us << 3, them = us ^ 1, tk = kingSq[them], stamp = pAttStamp;
  const ownPawn = c | PAWN, enemyAtt = them << 7, ownAtt = us << 7;
  const ownFiles = us === 0 ? files & 255 : files >> 8, oppFiles = us === 0 ? files >> 8 : files & 255;
  let mg = 0, eg = 0, attackers = 0, units = 0, mobMg = 0, mobEg = 0;

  let b = (c | KNIGHT) << 4;
  for (let i = b, e = b + pcount[c | KNIGHT]; i < e; i++) {
    const s = plist[i];
    let mob = 0, zone = 0;
    for (let k = 0; k < 8; k++) {
      const t = s + KNIGHT_D[k];
      if (t & 0x88) continue;
      if (DIST[t - tk + 128] <= 1) zone++;
      const v = board[t];
      if (v !== 0) {
        if (v >> 3 === us) { if (v !== ownPawn && (v & 7) !== KING) mob++; continue; }
        if ((v & 7) === ROOK || (v & 7) === QUEEN) { mg += P.threatM; eg += P.threatE; }
      }
      if (pAtt[enemyAtt | t] !== stamp) mob++;
    }
    mobMg += MOB_MG[KNIGHT][mob]; mobEg += MOB_EG[KNIGHT][mob];
    if (zone) { attackers++; units += ATTACK_FORCE[KNIGHT] * (2 + zone); }
    if (pAtt[enemyAtt | s] === stamp) { mg -= P.attackedByPawnM; eg -= P.attackedByPawnE; }
    else if (pAtt[ownAtt | s] === stamp) {
      const r = us === 0 ? s >> 4 : 7 - (s >> 4);
      if (r >= 3 && r <= 5) { mg += P.outpostM; eg += P.outpostE; }
    }
  }
  for (let pt = BISHOP; pt <= QUEEN; pt++) {
    const start = pt === BISHOP ? 4 : 0, last = pt === ROOK ? 4 : 8;
    b = (c | pt) << 4;
    for (let i = b, e = b + pcount[c | pt]; i < e; i++) {
      const s = plist[i];
      let mob = 0, zone = 0;
      for (let k = start; k < last; k++) {
        const d = KING_D[k];
        let t = s + d;
        while (!(t & 0x88)) {
          if (DIST[t - tk + 128] <= 1) zone++;
          const v = board[t];
          if (v === 0) { if (pAtt[enemyAtt | t] !== stamp) mob++; t += d; continue; }
          if (v >> 3 === us) {
            const vt = v & 7;
            if (vt !== PAWN && vt !== KING) {
              mob++;
              // Durchblick durch eigene Schwerfiguren auf derselben Linie zaehlt fuer den Koenigsangriff
              if (pt !== BISHOP && k < 4 && (vt === ROOK || vt === QUEEN) && (s & 7) === (tk & 7)) zone++;
            }
          } else {
            mob++;
            if (pt === BISHOP) { if ((v & 7) === ROOK || (v & 7) === QUEEN) { mg += P.threatM; eg += P.threatE; } }
            else if (pt === ROOK && (v & 7) === QUEEN) { mg += P.threatM; eg += P.threatE; }
          }
          break;
        }
      }
      mobMg += MOB_MG[pt][mob]; mobEg += MOB_EG[pt][mob];
      if (zone) { attackers++; units += ATTACK_FORCE[pt] * (2 + (zone > 4 ? 4 : zone)); }
      if (pAtt[enemyAtt | s] === stamp) { mg -= P.attackedByPawnM; eg -= P.attackedByPawnE; }
      if (pt === ROOK) {
        const f = 1 << (s & 7), r = us === 0 ? s >> 4 : 7 - (s >> 4);
        if (!(ownFiles & f)) { if (!(oppFiles & f)) { mg += P.rookOpenM; eg += P.rookOpenE; } else { mg += P.rookHalfM; eg += P.rookHalfE; } }
        if (r === 6 && (us === 0 ? tk >> 4 === 7 : tk >> 4 === 0)) { mg += P.rookBehindKingM; eg += P.rookBehindKingE; }
      } else if (pt === BISHOP && pAtt[ownAtt | s] === stamp) {
        const r = us === 0 ? s >> 4 : 7 - (s >> 4);
        if (r >= 3 && r <= 5) { mg += P.outpostM >> 1; eg += P.outpostE >> 1; }
      }
    }
  }
  if (pcount[c | BISHOP] >= 2) { mg += P.bishopPairM; eg += P.bishopPairE; }
  mg += (mobMg * wMob / 100) | 0; eg += (mobEg * wMob / 100) | 0;

  // Schutz des gegnerischen Koenigs: Bauernschild und offene Linien, danach Angriffsgewicht
  const kf = tk & 7, up = them === 0 ? 16 : -16, tp = them << 3 | PAWN;
  let weak = 0;
  for (let f = kf === 0 ? 0 : kf - 1, l = kf === 7 ? 7 : kf + 1; f <= l; f++) {
    const s1 = tk - kf + f + up, s2 = s1 + up;
    if (!(s1 & 0x88) && board[s1] === tp) continue;
    if (!(s2 & 0x88) && board[s2] === tp) { weak += P.shieldFar; continue; }
    weak += (us === 0 ? files >> 8 : files & 255) & (1 << f) ? P.shieldGone : P.shieldGone + P.shieldOpen;
    if (!(ownFiles & (1 << f))) weak += P.shieldOpen;
  }
  let danger = weak;
  if (attackers > 0) {
    // Ein einzelner Angreifer ist harmlos; die Gefahr waechst quadratisch mit der versammelten Kraft
    let u = units * (attackers - 0.5) / attackers + weak / 6;
    if (pcount[c | QUEEN] === 0) u *= 0.5;
    danger += Math.min(400, (u * u * P.kingAttack / 1600) | 0);
  }
  const w = us === 0 ? wAttW : wAttB;
  if (w !== 100) danger = (danger * w / 100) | 0;
  mg += danger;
  eg += (danger / 10) | 0;
  eMg = mg; eEg = eg;
}

function passedExtra(us, info) {
  // Freibauern: Koenigsnaehe, Blockade und freie Bahn im Endspiel
  let eg = 0;
  const own = kingSq[us], opp = kingSq[us ^ 1], up = us === 0 ? 16 : -16;
  for (let f = 0; f < 8; f++) {
    const r = (info >>> (f * 4)) & 7;
    if (r < 3) continue;
    const s = us === 0 ? (r << 4) | f : ((7 - r) << 4) | f, front = s + up, w = r - 2;
    eg += (DIST[front - opp + 128] - DIST[front - own + 128]) * P.passedKingE * w;
    if (board[front] !== 0) eg -= (board[front] >> 3) === us ? 0 : P.passedBlockE * w;
    else {
      let q = front, free = true;
      while (!(q & 0x88)) { if (board[q] !== 0) { free = false; break; } q += up; }
      if (free) eg += P.passedFreeE * w;
    }
    if (pcount[WN] + pcount[WB] + pcount[WR] + pcount[WQ] + pcount[BN] + pcount[BB] + pcount[BR] + pcount[BQ] === 0) {
      // Quadratregel im reinen Bauernendspiel
      const promoSq = us === 0 ? 0x70 | f : f, steps = 7 - r, tempo = side === us ? 0 : 1;
      if (DIST[promoSq - opp + 128] - tempo > steps) eg += 400;
    }
  }
  return eg;
}

const CENTER_DIST = new Uint8Array(128);
for (let s = 0; s < 128; s++) if (!(s & 0x88)) {
  const r = s >> 4, f = s & 7;
  CENTER_DIST[s] = Math.max(3 - f, f - 4) + Math.max(3 - r, r - 4);
}

function evaluate() {
  const slot = (plo ^ (plo >>> 15)) & (PH_SIZE - 1);
  if (!phUsed[slot] || phLo[slot] !== plo || phHi[slot] !== phi) evalPawns(slot);
  if (!pAttValid || pAttLo !== plo || pAttHi !== phi) buildPawnAttacks();
  const files = phFiles[slot];
  let mg = mgScore, eg = egScore;
  if (wPawn === 100) { mg += phMg[slot]; eg += phEg[slot]; }
  else { mg += (phMg[slot] * wPawn / 100) | 0; eg += (phEg[slot] * wPawn / 100) | 0; }
  evalSide(0, files); mg += eMg; eg += eEg;
  evalSide(1, files); mg -= eMg; eg -= eEg;
  if (phPassW[slot]) eg += passedExtra(0, phPassW[slot]);
  if (phPassB[slot]) eg -= passedExtra(1, phPassB[slot]);

  // Matt gegen den nackten Koenig: an den Rand treiben, Koenige annaehern
  const strong = eg > 0 ? 0 : 1, weakC = (strong ^ 1) << 3, sc = strong << 3;
  if (pcount[weakC | PAWN] + pcount[weakC | KNIGHT] + pcount[weakC | BISHOP] + pcount[weakC | ROOK] + pcount[weakC | QUEEN] === 0) {
    const nBig = pcount[sc | ROOK] + pcount[sc | QUEEN], nb = pcount[sc | BISHOP], nn = pcount[sc | KNIGHT];
    if (nBig > 0 || nb >= 2 || (nb && nn)) {
      const wk = kingSq[strong ^ 1], ok = kingSq[strong];
      let drive = CENTER_DIST[wk] * 14 + (7 - DIST[wk - ok + 128]) * 10;
      if (!nBig && nb === 1 && nn && pcount[sc | PAWN] === 0) {
        // Laeufer und Springer: nur die Ecke in Laeuferfarbe hilft
        const bs = plist[(sc | BISHOP) << 4], dark = (((bs >> 4) + bs) & 1) === 0, r = wk >> 4, f = wk & 7;
        const cd = dark ? Math.min(r + f, 14 - r - f) : Math.min(7 - r + f, r + 7 - f);
        drive += (7 - cd) * 24;
      }
      eg += strong === 0 ? drive : -drive;
    }
  }

  const ph = phase > 24 ? 24 : phase;
  // Remistendenzen im Endspiel
  if (pcount[sc | PAWN] === 0 && pieceSum(sc) - pieceSum(weakC) < 400) {
    // Ohne Bauern reicht ein Vorsprung von hoechstens einer Leichtfigur in der Regel nicht zum Gewinn
    eg = (eg / 6) | 0;
  } else if (ph <= 6 && pcount[WB] === 1 && pcount[BB] === 1) {
    // Ungleichfarbige Laeufer: je weniger sonst auf dem Brett, desto remisverdaechtiger
    const w = plist[WB << 4], bl = plist[BB << 4];
    if ((((w >> 4) + w) & 1) !== (((bl >> 4) + bl) & 1)) eg = (eg * (ph === 2 ? 0.5 : 0.75)) | 0;
  }

  let v = ((mg * ph + eg * (24 - ph)) / 24) | 0;
  if (half > 40) v = (v * (140 - half) / 100) | 0;
  if (wNoise) {
    // reproduzierbare Fehleinschaetzung je Stellung (schwaechere Bots)
    let h = Math.imul(hlo ^ wSeed, 0x9E3779B1); h ^= h >>> 15; h = Math.imul(h, 0x85EBCA77); h ^= h >>> 13;
    v += ((((h & 1023) + ((h >>> 10) & 1023)) / 1023 - 1) * wNoise) | 0;
  }
  v = side === 0 ? v : -v;
  return v + P.tempo;
}
function pieceSum(c) {
  let v = 0;
  for (let t = KNIGHT; t <= QUEEN; t++) v += pcount[c | t] * SEE_VAL[t];
  return v;
}

/** Bewertungsparameter ersetzen (nur fuer Abstimmungslaeufe und Tests); ohne Argument gelten die Standardwerte. */
export function setEvalParams(p) {
  P = { ...DEFAULT_PARAMS, ...(p || {}) };
  buildTables();
  phUsed.fill(0);
}
export function getEvalParams() { return { ...P }; }

// ---------------------------------------------------------------------------------------------
// Transpositionstabelle: je Eintrag 4 Int32 (Schluessel, Zug|Schranke|Alter, Wert|Bewertung, Tiefe)
// ---------------------------------------------------------------------------------------------
const B_EXACT = 1, B_LOWER = 2, B_UPPER = 3;
let ttBits = 19, tt = null, ttMask = 0, ttAge = 0;
function ensureTables() {
  if (!tt) { tt = new Int32Array((1 << ttBits) * 4); ttMask = (1 << (ttBits - 1)) - 1; }
  if (!contHist) contHist = new Int16Array(1024 * 1024);
}
/** Tabellengroesse als Zweierpotenz der Eintraege (16 Byte je Eintrag). */
export function setHashBits(bits) { ttBits = Math.max(12, Math.min(22, bits | 0)); tt = null; }

function ttFind() {
  const i = (hlo & ttMask) << 3;
  if (tt[i] === hhi && tt[i + 1] !== 0) return i;
  if (tt[i + 4] === hhi && tt[i + 5] !== 0) return i + 4;
  return -1;
}
function ttStore(move, bound, score, ev, depth, ply) {
  if (score >= MATE_BOUND) score += ply; else if (score <= -MATE_BOUND) score -= ply;
  const b = (hlo & ttMask) << 3;
  let i = b;
  if (tt[b] !== hhi) {
    if (tt[b + 4] === hhi) i = b + 4;
    else {
      const qa = tt[b + 3] - ((tt[b + 1] >>> 26) !== ttAge ? 64 : 0);
      const qb = tt[b + 7] - ((tt[b + 5] >>> 26) !== ttAge ? 64 : 0);
      i = qa <= qb ? b : b + 4;
    }
  }
  if (tt[i] === hhi) {
    if (move === 0) move = tt[i + 1] & 0xFFFFFF;
    if (bound !== B_EXACT && depth + 3 < tt[i + 3] && (tt[i + 1] >>> 26) === ttAge) return;
  }
  tt[i] = hhi;
  tt[i + 1] = move | (bound << 24) | (ttAge << 26);
  tt[i + 2] = (score << 16) | (ev & 0xFFFF);
  tt[i + 3] = depth;
}

// ---------------------------------------------------------------------------------------------
// Suche
// ---------------------------------------------------------------------------------------------
const killers = new Int32Array((MAX_PLY + 8) * 2);
const counterMove = new Int32Array(16 * 128);
const history = new Int32Array(16 * 128);
let contHist = null;                              // [vorheriger Zug (Figur,Feld)][Zug (Figur,Feld)]
const evalStack = new Int32Array(MAX_PLY + 8);
const moveKey = new Int32Array(MAX_PLY + 8);      // (Figur<<6 | Feld) des Zuges, der zu ply fuehrte; 0 = keiner
const lastMove = new Int32Array(MAX_PLY + 8);
const excluded = new Int32Array(MAX_PLY + 8);
const pvTab = new Int32Array((MAX_PLY + 8) * (MAX_PLY + 8));
const pvLen = new Int32Array(MAX_PLY + 8);
const quietsTried = new Int32Array((MAX_PLY + 8) * 64);

// Spaete Zuege werden umso flacher geprueft, je weiter hinten sie in der Sortierung und je hoeher sie im Baum stehen
const LMR = new Uint8Array(64 * 64);
for (let d = 1; d < 64; d++) for (let n = 1; n < 64; n++) LMR[(d << 6) | n] = Math.floor(Math.sqrt(d - 1) * Math.log2(n) * 0.31 + 0.35);

const now = typeof performance !== 'undefined' && performance.now ? () => performance.now() : () => Date.now();

let nodes = 0, stopped = false, deadline = Infinity, nodeLimit = Infinity, selDepth = 0, rootDepth = 0, rootSp = 0, nullMinPly = 0;
// Menschliche Grenzen: Wahrscheinlichkeit, einen Zug im Voraus zu uebersehen, und maximale Laenge der Schlagfolgen
let blind = 0, blindSeed = 1, qMax = 64;

function checkTime() {
  if (nodes >= nodeLimit || now() >= deadline) stopped = true;
}

function isRepetition() {
  const stopAt = Math.max(0, sp - half);
  let seen = 0;
  for (let i = sp - 4; i >= stopAt; i -= 2) {
    if (S_LO[i] === hlo && S_HI[i] === hhi) {
      if (i >= rootSp) return true;       // Wiederholung innerhalb des Suchbaums
      if (++seen >= 2) return true;       // dritte Wiederholung seit Partiebeginn
    }
  }
  return false;
}

// Simuliert menschliches Uebersehen. Je Zug und Startwert fest, damit der Bot in einem Gedankengang konsequent bleibt.
function overlooks(m, ply) {
  const from = m & 127, to = (m >> 7) & 127, cap = m >> 17 & 15, t = board[from] & 7;
  const d = DIST[to - from + 128];
  let p = blind;
  if (t === PAWN) p *= cap ? 0.35 : 0.8;
  else if (t === KNIGHT) p *= 1.1;
  else if (t === KING) p *= 0.6;
  else if (ATT[to - from + 128] & A_DIAG) p *= d >= 4 ? 1.7 : d >= 3 ? 1.1 : 0.6;
  else p *= d >= 4 ? 1.2 : 0.6;
  const forward = side === 0 ? (to >> 4) - (from >> 4) : (from >> 4) - (to >> 4);
  if (forward < 0 && t !== PAWN && d > 1) p *= 1.4;                                      // Rueckwaertszuege
  if (cap && ply > 0 && to === ((lastMove[ply] >> 7) & 127) && lastMove[ply]) p *= 0.3;  // Zurueckschlagen faellt auf
  if (cap && (cap & 7) === QUEEN) p *= 0.5;                                              // die eigene Dame behaelt man im Blick
  if (ply > 2) p *= 1.3;
  if (p > 0.9) p = 0.9;
  let h = Math.imul((m & 0x1FFFFF) ^ blindSeed, 0x9E3779B1);
  h ^= h >>> 15; h = Math.imul(h, 0x85EBCA77); h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE3D); h ^= h >>> 16;
  return (h >>> 0) / 4294967296 < p;
}

function qsearch(alpha, beta, ply, qd, inChk) {
  nodes++;
  if ((nodes & 1023) === 0) checkTime();
  if (stopped) return 0;
  pvLen[ply] = ply;
  if (ply > selDepth) selDepth = ply;
  if (insufficient() || isRepetition()) return 0;
  if (half >= 100 && (!inChk || hasLegalMove(ply))) return 0;
  if (ply >= MAX_PLY - 2) return inChk ? 0 : evaluate();
  const pvNode = beta - alpha > 1;

  let ttMove = 0, best = -INF, ev = NO_EVAL;
  const ti = ttFind();
  if (ti >= 0) {
    const a = tt[ti + 1], sv = tt[ti + 2];
    let s = sv >> 16; const bd = (a >>> 24) & 3;
    if (s >= MATE_BOUND) s -= ply; else if (s <= -MATE_BOUND) s += ply;
    if (!pvNode && (bd === B_EXACT || (bd === B_LOWER && s >= beta) || (bd === B_UPPER && s <= alpha))) return s;
    ttMove = a & 0xFFFFFF;
    ev = (sv << 16) >> 16;
  }
  const alpha0 = alpha;
  if (!inChk) {
    if (ev === NO_EVAL) ev = evaluate();
    best = ev;
    if (best >= beta) { if (ti < 0) ttStore(0, B_LOWER, best, ev, 0, ply); return best; }
    if (best > alpha) alpha = best;
    if (qd >= qMax) return best;
  }
  const base = ply << 8, end = genMoves(base, !inChk), us = side;
  for (let i = base; i < end; i++) {
    const m = moveBuf[i];
    scoreBuf[i] = m === ttMove ? 1 << 30 : ((m >> 17) & 15) ? 1000000 + SEE_VAL[(m >> 17) & 15] * 16 - (board[m & 127] & 7) + ((m >> 14) & 7) * 1000
      : history[(board[m & 127] << 7) | ((m >> 7) & 127)];
  }
  let bestMove = 0, legal = 0;
  for (let i = base; i < end; i++) {
    let bi = i;
    for (let j = i + 1; j < end; j++) if (scoreBuf[j] > scoreBuf[bi]) bi = j;
    const m = moveBuf[bi];
    if (bi !== i) { moveBuf[bi] = moveBuf[i]; scoreBuf[bi] = scoreBuf[i]; moveBuf[i] = m; }
    const cap = (m >> 17) & 15;
    if (!inChk) {
      if (!((m >> 14) & 7) && ev + SEE_VAL[cap] + 180 <= alpha && phase > 3) {
        if (ev + SEE_VAL[cap] + 180 > best) best = ev + SEE_VAL[cap] + 180;
        continue;
      }
      if (SEE_VAL[board[m & 127]] > SEE_VAL[cap] && see(m) < 0) continue;
    } else if (legal > 0 && best > -MATE_BOUND && !cap && see(m) < 0) continue;
    if (blind > 0 && overlooks(m, ply)) { if (inChk) legal++; continue; }
    const chk = needsLegalCheck(m, inChk);
    make(m);
    if (chk && attacked(kingSq[us], us ^ 1)) { unmake(m); continue; }
    legal++;
    lastMove[ply + 1] = m;
    const v = -qsearch(-beta, -alpha, ply + 1, qd + 1, attacked(kingSq[side], us));
    unmake(m);
    if (stopped) return 0;
    if (v > best) {
      best = v;
      if (v > alpha) {
        bestMove = m; alpha = v;
        const w = ply * (MAX_PLY + 8);
        pvTab[w + ply] = m;
        const l = pvLen[ply + 1];
        for (let j = ply + 1; j < l; j++) pvTab[w + j] = pvTab[w + MAX_PLY + 8 + j];
        pvLen[ply] = l > ply + 1 ? l : ply + 1;
        if (v >= beta) break;
      }
    }
  }
  if (inChk && best === -INF) {
    if (legal === 0) return -MATE + ply;
    return evaluate();
  }
  ttStore(bestMove, best >= beta ? B_LOWER : best > alpha0 ? B_EXACT : B_UPPER, best, ev, 0, ply);
  return best;
}

function bumpHistory(tab, i, bonus) {
  const h = tab[i];
  tab[i] = h + bonus - ((h * Math.abs(bonus)) >> 14);
}

function scoreMoves(base, end, ply, ttMove) {
  const k1 = killers[ply * 2], k2 = killers[ply * 2 + 1], pk = moveKey[ply], pk2 = ply > 1 ? moveKey[ply - 1] : 0;
  const lm = lastMove[ply], cm = lm ? counterMove[(board[(lm >> 7) & 127] << 7) | ((lm >> 7) & 127)] : 0;
  for (let i = base; i < end; i++) {
    const m = moveBuf[i];
    if (m === ttMove) { scoreBuf[i] = 1 << 30; continue; }
    const cap = (m >> 17) & 15, promo = (m >> 14) & 7, pc = board[m & 127], to = (m >> 7) & 127;
    if (cap || promo) {
      const good = promo === QUEEN || (!promo && (SEE_VAL[cap] >= SEE_VAL[pc] || see(m) >= 0));
      scoreBuf[i] = (good ? 1 << 28 : -(1 << 28)) + SEE_VAL[cap] * 16 - (pc & 7) * 4 + promo * 64;
    } else if (m === k1) scoreBuf[i] = (1 << 27) + 2;
    else if (m === k2) scoreBuf[i] = (1 << 27) + 1;
    else if (m === cm) scoreBuf[i] = 1 << 27;
    else {
      const ix = (pc << 6) | SQ64[to];
      scoreBuf[i] = history[(pc << 7) | to] + (pk ? contHist[(pk << 10) | ix] : 0) + (pk2 ? contHist[(pk2 << 10) | ix] : 0);
    }
  }
}

function search(alpha, beta, depth, ply, inChk, cut) {
  if (inChk && ply < rootDepth * 2) depth++;
  if (depth <= 0) return qsearch(alpha, beta, ply, 0, inChk);
  nodes++;
  if ((nodes & 1023) === 0) checkTime();
  if (stopped) return 0;
  pvLen[ply] = ply;
  if (ply > selDepth) selDepth = ply;
  if (insufficient() || isRepetition()) return 0;
  if (half >= 100 && (!inChk || hasLegalMove(ply))) return 0;
  if (ply >= MAX_PLY - 2) return inChk ? 0 : evaluate();
  if (alpha < -MATE + ply) alpha = -MATE + ply;
  if (beta > MATE - ply - 1) beta = MATE - ply - 1;
  if (alpha >= beta) return alpha;

  const pvNode = beta - alpha > 1, excl = excluded[ply];
  let ttMove = 0, ev = NO_EVAL, ttScore = 0, ttBound = 0, ttDepth = -1;
  const ti = excl ? -1 : ttFind();
  if (ti >= 0) {
    const a = tt[ti + 1], sv = tt[ti + 2];
    ttScore = sv >> 16; ttBound = (a >>> 24) & 3; ttDepth = tt[ti + 3];
    if (ttScore >= MATE_BOUND) ttScore -= ply; else if (ttScore <= -MATE_BOUND) ttScore += ply;
    ttMove = a & 0xFFFFFF;
    ev = (sv << 16) >> 16;
    if (!pvNode && ttDepth >= depth && half < 90 &&
      (ttBound === B_EXACT || (ttBound === B_LOWER && ttScore >= beta) || (ttBound === B_UPPER && ttScore <= alpha))) return ttScore;
  }
  if (inChk) ev = NO_EVAL;
  else if (excl) ev = evalStack[ply];
  else if (ev === NO_EVAL) ev = evaluate();
  evalStack[ply] = ev;
  const improving = !inChk && ply >= 2 && evalStack[ply - 2] !== NO_EVAL && ev > evalStack[ply - 2];
  let est = ev;
  if (ti >= 0 && !inChk && ((ttBound === B_LOWER && ttScore > ev) || (ttBound === B_UPPER && ttScore < ev) || ttBound === B_EXACT) &&
    Math.abs(ttScore) < MATE_BOUND) est = ttScore;

  killers[(ply + 1) * 2] = 0; killers[(ply + 1) * 2 + 1] = 0;
  const us = side, usc = us << 3;

  if (!pvNode && !inChk && !excl && Math.abs(beta) < MATE_BOUND) {
    // Stellung ist so gut, dass ein flacher Sicherheitsabstand genuegt
    if (depth <= 7 && est - (improving ? 60 : 85) * depth >= beta) return est;
    if (depth <= 3 && est + 260 * depth + 80 <= alpha) {
      const v = qsearch(alpha, beta, ply, 0, false);
      if (stopped) return 0;
      if (v <= alpha) return v;
    }
    if (depth >= 3 && est >= beta && ev >= beta - 20 && moveKey[ply] !== 0 && ply >= nullMinPly &&
      pcount[usc | KNIGHT] + pcount[usc | BISHOP] + pcount[usc | ROOK] + pcount[usc | QUEEN] > 0) {
      const R = 3 + ((depth / 5) | 0) + (est - beta > 150 ? 1 : 0) + (est - beta > 400 ? 1 : 0);
      makeNull();
      moveKey[ply + 1] = 0; lastMove[ply + 1] = 0;
      let v = -search(-beta, -beta + 1, depth - R, ply + 1, false, !cut);
      unmakeNull();
      if (stopped) return 0;
      if (v >= beta) {
        if (v >= MATE_BOUND) v = beta;
        if (depth < 11) return v;
        // Gegenprobe ohne Nullzug, um Zugzwang nicht zu uebersehen
        const old = nullMinPly;
        nullMinPly = ply + ((depth - R) >> 1);
        const c = search(beta - 1, beta, depth - R, ply, false, false);
        nullMinPly = old;
        if (stopped) return 0;
        if (c >= beta) return v;
      }
    }
  }
  if (depth >= 5 && !ttMove && !excl && (pvNode || cut)) depth--;

  const base = ply << 8, end = genMoves(base, false), qBase = ply << 6;
  scoreMoves(base, end, ply, ttMove);
  let best = -INF, bestMove = 0, legal = 0, quiets = 0, searched = 0;
  const alpha0 = alpha;
  const pk = moveKey[ply], pk2 = ply > 1 ? moveKey[ply - 1] : 0;

  for (let i = base; i < end; i++) {
    let bi = i;
    for (let j = i + 1; j < end; j++) if (scoreBuf[j] > scoreBuf[bi]) bi = j;
    const m = moveBuf[bi], ms = scoreBuf[bi];
    if (bi !== i) { moveBuf[bi] = moveBuf[i]; scoreBuf[bi] = scoreBuf[i]; moveBuf[i] = m; scoreBuf[i] = ms; }
    if (m === excl) continue;
    const from = m & 127, to = (m >> 7) & 127, pc = board[from];
    const quiet = !((m >> 14) & 127);
    const legalChk = needsLegalCheck(m, inChk);

    // Aussichtslose Zuege in geringer Tiefe ueberspringen
    if (best > -MATE_BOUND && !pvNode && !inChk) {
      if (quiet) {
        if (depth <= 7 && searched >= (improving ? 6 : 3) + depth * (improving ? 5 : 3)) continue;
        if (depth <= 6 && ev + 100 + depth * 95 <= alpha && ms < (1 << 27)) continue;
        if (depth <= 6 && ms < (1 << 27) && see(m) < -45 * depth) continue;
      } else if (depth <= 5 && ms < 0 && see(m) < -95 * depth) continue;
    }

    let ext = 0;
    // Ist der Tabellenzug mit Abstand der einzige gute? Dann eine Stufe tiefer rechnen.
    if (depth >= 7 && m === ttMove && !excl && ttDepth >= depth - 3 && ttBound !== B_UPPER && Math.abs(ttScore) < MATE_BOUND && blind === 0 && ply < rootDepth * 2) {
      const target = ttScore - 12 - depth;
      excluded[ply] = m;
      const v = search(target - 1, target, depth >> 1, ply, inChk, cut);
      excluded[ply] = 0;
      if (stopped) return 0;
      // die Teilsuche hat denselben Pufferbereich benutzt: Zugliste wiederherstellen
      genMoves(base, false);
      scoreMoves(base, end, ply, ttMove);
      for (let j = i; j < end; j++) if (moveBuf[j] === m) { moveBuf[j] = moveBuf[base]; scoreBuf[j] = scoreBuf[base]; moveBuf[base] = m; scoreBuf[base] = 1 << 30; break; }
      if (v < target) ext = 1;
      else if (target >= beta) return target;
    }

    if (blind > 0 && overlooks(m, ply)) {
      make(m);
      if (!legalChk || !attacked(kingSq[us], us ^ 1)) legal++;
      unmake(m);
      continue;
    }

    make(m);
    if (legalChk && attacked(kingSq[us], us ^ 1)) { unmake(m); continue; }
    legal++; searched++;
    const gives = attacked(kingSq[side], us);
    const mk = (pc << 6) | SQ64[to];
    moveKey[ply + 1] = mk; lastMove[ply + 1] = m;
    let v;
    const nd = depth - 1 + ext;
    if (searched === 1) v = -search(-beta, -alpha, nd, ply + 1, gives, !pvNode && !cut);
    else {
      let r = 0;
      if (depth >= 3 && searched > (pvNode ? 3 : 2) && (quiet || ms < 0)) {
        r = LMR[((depth > 63 ? 63 : depth) << 6) | (searched > 63 ? 63 : searched)];
        if (pvNode) r--;
        if (cut) r++;
        if (!improving) r++;
        if (inChk || gives) r--;
        if (quiet) {
          if (ms >= 1 << 27) r--;
          else r -= Math.max(-2, Math.min(2, (ms / 9000) | 0));
        }
        if (r < 0) r = 0;
        if (r > nd - 1) r = nd - 1 > 0 ? nd - 1 : 0;
      }
      v = -search(-alpha - 1, -alpha, nd - r, ply + 1, gives, true);
      if (v > alpha && r > 0) v = -search(-alpha - 1, -alpha, nd, ply + 1, gives, !cut);
      if (v > alpha && v < beta) v = -search(-beta, -alpha, nd, ply + 1, gives, false);
    }
    unmake(m);
    if (stopped) return 0;
    if (v > best) {
      best = v;
      if (v > alpha) {
        bestMove = m; alpha = v;
        const w = ply * (MAX_PLY + 8);
        pvTab[w + ply] = m;
        const l = pvLen[ply + 1];
        for (let j = ply + 1; j < l; j++) pvTab[w + j] = pvTab[w + MAX_PLY + 8 + j];
        pvLen[ply] = l > ply + 1 ? l : ply + 1;
        if (v >= beta) {
          if (quiet) {
            if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
            const bonus = Math.min(2000, 180 * depth);
            bumpHistory(history, (pc << 7) | to, bonus);
            if (pk) bumpHistory(contHist, (pk << 10) | mk, bonus);
            if (pk2) bumpHistory(contHist, (pk2 << 10) | mk, bonus);
            for (let j = 0; j < quiets; j++) {
              const q = quietsTried[qBase + j], qp = board[q & 127], qt = (q >> 7) & 127, qk = (qp << 6) | SQ64[qt];
              bumpHistory(history, (qp << 7) | qt, -bonus);
              if (pk) bumpHistory(contHist, (pk << 10) | qk, -bonus);
              if (pk2) bumpHistory(contHist, (pk2 << 10) | qk, -bonus);
            }
            const lm = lastMove[ply];
            if (lm) counterMove[(board[(lm >> 7) & 127] << 7) | ((lm >> 7) & 127)] = m;
          }
          break;
        }
      }
    }
    if (quiet && quiets < 64) quietsTried[qBase + quiets++] = m;
  }
  if (best === -INF) {
    if (excl) return alpha;
    if (legal === 0) return inChk ? -MATE + ply : 0;
    return inChk ? evaluate() : ev;   // alle Antworten uebersehen: Stellung wirkt ruhig
  }
  if (!excl) ttStore(bestMove, best >= beta ? B_LOWER : best > alpha0 ? B_EXACT : B_UPPER, best, ev, depth, ply);
  return best;
}

// ---------------------------------------------------------------------------------------------
// Texteingabe und -ausgabe
// ---------------------------------------------------------------------------------------------
const PCHARS = ' PNBRQK  pnbrqk';
export function sqName(s) { return 'abcdefgh'[s & 7] + ((s >> 4) + 1); }
function parseSq(t) { return ((t.charCodeAt(1) - 49) << 4) | (t.charCodeAt(0) - 97); }
export function moveToUci(m) { return sqName(m & 127) + sqName((m >> 7) & 127) + ((m >> 14) & 7 ? ' nbrq'[((m >> 14) & 7) - 1] : ''); }

/** Stellung aus FEN setzen; wirft bei unbrauchbarer Stellung. Die Partiegeschichte wird geloescht. */
export function setFen(fen) {
  const parts = String(fen).trim().split(/\s+/), rows = parts[0].split('/');
  if (rows.length !== 8) throw new Error('Ungueltige FEN: ' + fen);
  board.fill(0); pcount.fill(0);
  sp = 0; hlo = hhi = plo = phi = 0; mgScore = egScore = phase = 0;
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') { f += +ch; continue; }
      const pc = PCHARS.indexOf(ch);
      if (pc < 1 || f > 7 || pcount[pc] >= 16) throw new Error('Ungueltige FEN: ' + fen);
      const s = ((7 - r) << 4) | f;
      if ((pc & 7) === PAWN && (r === 0 || r === 7)) throw new Error('Ungueltige FEN (Bauer auf Grundreihe): ' + fen);
      put(pc, s); keyPiece(pc, s);
      mgScore += V_MG[(pc << 7) | s]; egScore += V_EG[(pc << 7) | s]; phase += PHASE[pc & 7];
      f++;
    }
    if (f !== 8) throw new Error('Ungueltige FEN: ' + fen);
  }
  if (pcount[WK] !== 1 || pcount[BK] !== 1) throw new Error('Ungueltige FEN (Koenige): ' + fen);
  kingSq[0] = plist[WK << 4]; kingSq[1] = plist[BK << 4];
  side = parts[1] === 'b' ? 1 : 0;
  castle = 0;
  const cr = parts[2] || '-';
  if (cr.includes('K') && board[0x04] === WK && board[0x07] === WR) castle |= 1;
  if (cr.includes('Q') && board[0x04] === WK && board[0x00] === WR) castle |= 2;
  if (cr.includes('k') && board[0x74] === BK && board[0x77] === BR) castle |= 4;
  if (cr.includes('q') && board[0x74] === BK && board[0x70] === BR) castle |= 8;
  ep = 0;
  if (parts[3] && /^[a-h][36]$/.test(parts[3])) {
    const e = parseSq(parts[3]);
    if (e >> 4 === (side === 0 ? 5 : 2) && board[e] === 0 && board[e ^ 16] === ((side ^ 1) << 3 | PAWN) && epUsable(e, side)) ep = e;
  }
  half = Math.max(0, parseInt(parts[4], 10) || 0);
  fullmove = Math.max(1, parseInt(parts[5], 10) || 1);
  hlo ^= ZC_LO[castle]; hhi ^= ZC_HI[castle];
  if (ep) { hlo ^= ZE_LO[ep]; hhi ^= ZE_HI[ep]; }
  if (side) { hlo ^= ZS_LO; hhi ^= ZS_HI; }
  rootSp = 0;
  if (attacked(kingSq[side ^ 1], side)) throw new Error('Ungueltige FEN (Gegner steht im Schach): ' + fen);
}

/** Legalen Zug zu einer UCI-Angabe suchen; 0, wenn es ihn nicht gibt. */
function findMove(uci) {
  for (const m of legalList()) if (moveToUci(m) === uci) return m;
  return 0;
}

/** Einen Partiezug dauerhaft ausfuehren (die Geschichte bleibt fuer die Wiederholungsregel erhalten). */
export function playUci(uci) {
  const m = findMove(uci);
  if (!m) return false;
  if (side === 1) fullmove++;
  make(m);
  if (half === 0 || sp > HIST - MAX_PLY - 60) sp = 0;
  rootSp = sp;
  return true;
}

/** Zug nur ausprobieren: liefert die Stellung danach und nimmt ihn mit undo() zurueck. */
export function tryUci(uci) {
  const m = findMove(uci);
  if (!m) return null;
  make(m);
  return () => unmake(m);
}

/**
 * Stellung mit Partiegeschichte setzen. Fehlt die Geschichte oder passt sie nicht zur FEN, gilt nur die FEN.
 * Rueckgabe: true, wenn die Geschichte verwendet wurde.
 */
export function setGame({ fen, startFen, moves } = {}) {
  if (Array.isArray(moves) && moves.length) {
    let ok = true;
    try {
      setFen(startFen && startFen !== 'startpos' ? startFen : START_FEN);
      for (const u of moves) if (!playUci(u)) { ok = false; break; }
      if (ok && fen) ok = getFen().split(' ').slice(0, 2).join(' ') === String(fen).trim().split(/\s+/).slice(0, 2).join(' ');
    } catch { ok = false; }
    if (ok) return true;
  }
  setFen(fen || (startFen && startFen !== 'startpos' ? startFen : START_FEN));
  return false;
}

export function getFen() {
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let gap = 0;
    for (let f = 0; f < 8; f++) {
      const pc = board[(r << 4) | f];
      if (!pc) { gap++; continue; }
      if (gap) { out += gap; gap = 0; }
      out += PCHARS[pc];
    }
    if (gap) out += gap;
    if (r) out += '/';
  }
  const cr = (castle & 1 ? 'K' : '') + (castle & 2 ? 'Q' : '') + (castle & 4 ? 'k' : '') + (castle & 8 ? 'q' : '');
  return `${out} ${side ? 'b' : 'w'} ${cr || '-'} ${ep ? sqName(ep) : '-'} ${half} ${fullmove}`;
}

/** Figur auf einem Feld als FEN-Buchstabe oder '' */
export function pieceAt(sq) { const pc = board[parseSq(sq)]; return pc ? PCHARS[pc] : ''; }
export function legalMoves() { return legalList().map(moveToUci); }
export function turn() { return side ? 'b' : 'w'; }
export function inCheck() { return attacked(kingSq[side], side ^ 1); }
export function positionKey() { return (hlo >>> 0).toString(16) + ':' + (hhi >>> 0).toString(16); }
export function staticEval() { return evaluate(); }
export function gamePhase() { return Math.min(24, phase); }
export function halfmoveClock() { return half; }
export function seeUci(uci) { const m = findMove(uci); return m ? see(m) : null; }
/** Wie oft kam die aktuelle Stellung bereits vor (inklusive jetzt)? */
export function repetitionCount() {
  let n = 1;
  for (let i = sp - 2, e = Math.max(0, sp - half); i >= e; i -= 2) if (S_LO[i] === hlo && S_HI[i] === hhi) n++;
  return n;
}
/** 'matt' | 'patt' | 'material' | '50zuege' | 'wiederholung' | null */
export function gameStatus() {
  if (legalList().length === 0) return inCheck() ? 'matt' : 'patt';
  if (insufficient()) return 'material';
  if (half >= 100) return '50zuege';
  if (repetitionCount() >= 3) return 'wiederholung';
  return null;
}
/** Inkrementell gefuehrte Werte gegen eine Neuberechnung pruefen (fuer Tests). */
export function selfCheck() {
  const a = [hlo, hhi, plo, phi, mgScore, egScore, phase].join();
  const st = [sp, half, rootSp, fullmove], stacks = [S_LO.slice(0, sp), S_HI.slice(0, sp)], fen = getFen();
  setFen(fen);
  const same = a === [hlo, hhi, plo, phi, mgScore, egScore, phase].join() && fen === getFen();
  sp = st[0]; half = st[1]; rootSp = st[2]; fullmove = st[3];
  S_LO.set(stacks[0]); S_HI.set(stacks[1]);
  return same;
}

// ---------------------------------------------------------------------------------------------
// Steuerung der Suche
// ---------------------------------------------------------------------------------------------
/** Alles Gelernte vergessen (neue Partie, anderer Bot). */
export function clearTables() {
  if (tt) tt.fill(0);
  if (contHist) contHist.fill(0);
  history.fill(0); counterMove.fill(0); killers.fill(0);
  phUsed.fill(0);
}

/** Bewertungsstil setzen; ohne Argument gilt die neutrale Bewertung. */
export function setStyle(s = {}) {
  Object.assign(style, { attack: [100, 100], mobility: 100, structure: 100, noise: 0, seed: 1 }, s);
  wAttW = style.attack[0]; wAttB = style.attack[1]; wMob = style.mobility; wPawn = style.structure;
  wNoise = style.noise; wSeed = style.seed | 0;
}

export function scoreToMate(score) {
  if (score >= MATE_BOUND) return (MATE - score + 1) >> 1;
  if (score <= -MATE_BOUND) return -((MATE + score + 1) >> 1);
  return null;
}

function beginSearch(limits) {
  ensureTables();
  nodes = 0; stopped = false; selDepth = 0; nullMinPly = 0;
  const t0 = now();
  deadline = limits.hardMs != null ? t0 + limits.hardMs : Infinity;
  nodeLimit = limits.nodes != null ? limits.nodes : Infinity;
  blind = limits.blind || 0; blindSeed = (limits.seed || 1) | 0; qMax = limits.qMax != null ? limits.qMax : 64;
  ttAge = (ttAge + 1) & 63;
  killers.fill(0); excluded.fill(0); moveKey.fill(0); lastMove.fill(0);
  for (let i = 0; i < history.length; i++) history[i] >>= 1;
  rootSp = sp;
  return t0;
}

/**
 * Schrittweise Suche: jeder Aufruf von next() rechnet eine Iteration fertig (oder bricht am Zeitlimit ab).
 * limits: { depth, softMs, hardMs, nodes, blind, seed, qMax }
 * next() liefert { move, uci, score, depth, pv, nodes, ms } der bisher besten Iteration oder null am Ende.
 * Zwischen den Aufrufen darf die Stellung nicht veraendert werden.
 */
export function startSearch(limits = {}) {
  const t0 = beginSearch(limits);
  const maxDepth = Math.min(limits.depth || 64, 64);
  const root = legalList().map((m) => ({ m, score: -INF, nodes: 0 }));
  let depth = 0, best = null, stable = 0, done = root.length === 0, drop = 0;
  const inChk = inCheck();
  const ti = ttFind();
  const hashMove = ti >= 0 ? tt[ti + 1] & 0xFFFFFF : 0;
  // grobe Vorsortierung, damit schon die erste Iteration vernuenftig beginnt
  for (const r of root) {
    const cap = (r.m >> 17) & 15;
    r.score = r.m === hashMove ? 1e6 : cap || (r.m >> 14) & 7 ? see(r.m) : 0;
  }
  root.sort((a, b) => b.score - a.score);

  function rootSearch(alpha, beta, d) {
    let bestV = -INF;
    const a0 = alpha, us = side;
    for (let i = 0; i < root.length; i++) {
      const r = root[i], m = r.m, pc = board[m & 127], to = (m >> 7) & 127, quiet = !((m >> 14) & 127), n0 = nodes;
      make(m);
      const gives = attacked(kingSq[side], us);
      moveKey[1] = (pc << 6) | SQ64[to]; lastMove[1] = m;
      let v;
      if (i === 0) v = -search(-beta, -alpha, d - 1, 1, gives, false);
      else {
        const red = d >= 3 && i > 3 && quiet && !gives && !inChk ? Math.min(d - 2, Math.max(0, LMR[(d << 6) | Math.min(i, 63)] - 1)) : 0;
        v = -search(-alpha - 1, -alpha, d - 1 - red, 1, gives, true);
        if (v > alpha && red) v = -search(-alpha - 1, -alpha, d - 1, 1, gives, true);
        if (v > alpha && v < beta) v = -search(-beta, -alpha, d - 1, 1, gives, false);
      }
      unmake(m);
      if (stopped) return bestV;
      r.nodes += nodes - n0;
      if (v > bestV) {
        bestV = v;
        if (v > alpha) {
          alpha = v;
          const pv = [m];
          const w = MAX_PLY + 8;
          for (let j = 1; j < pvLen[1]; j++) pv.push(pvTab[w + j]);
          if (v < beta || !best) best = { ...(best || {}), move: m, score: v, pv, depth: d };
          else best = { ...best, move: m, pv, score: v };
          // bester Zug nach vorn, Reihenfolge der uebrigen bleibt
          root.splice(i, 1); root.unshift(r);
          if (v >= beta) break;
        }
      }
    }
    if (bestV > a0 && bestV < beta) {
      evalStack[0] = NO_EVAL;
      ttStore(root[0].m, B_EXACT, bestV, inChk ? NO_EVAL : evaluate(), d, 0);
    }
    return bestV;
  }

  function info() {
    return { move: best.move, uci: moveToUci(best.move), score: best.score || 0, depth: best.depth, selDepth, pv: best.pv.map(moveToUci), nodes, ms: now() - t0 };
  }

  return {
    legalCount: root.length,
    next() {
      if (done) return null;
      depth++;
      rootDepth = depth;
      evalStack[0] = inChk ? NO_EVAL : evaluate();
      const prevMove = best ? best.move : 0, prevScore = best ? best.score : 0;
      let delta = 18, alpha = depth >= 5 ? Math.max(-INF, prevScore - delta) : -INF, beta = depth >= 5 ? Math.min(INF, prevScore + delta) : INF;
      if (Math.abs(prevScore) >= MATE_BOUND) { alpha = -INF; beta = INF; }
      for (;;) {
        const v = rootSearch(alpha, beta, depth);
        if (stopped) break;
        if (v <= alpha && alpha > -INF) { beta = Math.min(INF, (alpha + beta) >> 1); alpha = delta > 400 ? -INF : Math.max(-INF, v - delta); best.score = v; }
        else if (v >= beta && beta < INF) beta = delta > 400 ? INF : Math.min(INF, v + delta);
        else { best.score = v; best.depth = depth; break; }
        delta += delta;
      }
      if (!best) {
        // selbst Tiefe 1 wurde abgebrochen: ersten legalen Zug melden
        best = { move: root[0].m, score: 0, pv: [root[0].m], depth: 0 };
      }
      const out = info();
      if (stopped || depth >= maxDepth) done = true;
      if (Math.abs(best.score) >= MATE_BOUND && depth >= (MATE - Math.abs(best.score)) + 2) done = true;
      if (limits.softMs != null && !done) {
        stable = best.move === prevMove ? stable + 1 : 0;
        drop = depth > 5 ? Math.max(0, prevScore - best.score) : 0;
        const share = root[0].nodes / Math.max(1, nodes);
        let f = stable >= 6 ? 0.6 : stable >= 3 ? 0.8 : stable === 0 ? 1.25 : 1;
        f *= share > 0.9 ? 0.6 : share < 0.5 ? 1.2 : 1;
        if (drop > 30) f *= 1.5;
        if (out.ms >= limits.softMs * f * 0.55 || root.length === 1) done = true;
      }
      return out;
    },
    result() { return best ? info() : null; },
    get finished() { return done; },
  };
}

/** Synchrone Suche bis zu den Grenzen. */
export function searchBest(limits = {}, onInfo) {
  const s = startSearch(limits);
  let r;
  while ((r = s.next())) if (onInfo) onInfo(r);
  return s.result();
}

/** Laufende Suche abbrechen (nur aus Rueckrufen sinnvoll, da synchron gerechnet wird). */
export function abortSearch() { stopped = true; }

/**
 * Kandidatenzuege mit vergleichbaren Werten: alle Zuege, die hoechstens windowCp hinter dem besten liegen.
 * Liefert Eintraege { uci, score, features }, absteigend sortiert. Schrittweise wie startSearch.
 */
export function startCandidates(limits = {}) {
  const t0 = beginSearch(limits);
  const us = side, opp = us ^ 1, win = limits.windowCp || 100, maxDepth = limits.depth || 1;
  let root = legalList().map((m) => ({ m, score: 0, pv: [m] }));
  for (const r of root) r.score = (r.m >> 17) & 15 ? see(r.m) : 0;
  root.sort((a, b) => b.score - a.score);
  let depth = 0, finishedDepth = 0, result = null;

  function features(m) {
    const from = m & 127, to = (m >> 7) & 127, pc = board[from] & 7, cap = (m >> 17) & 7, ek = kingSq[opp];
    make(m);
    const check = attacked(kingSq[opp], us);
    unmake(m);
    return {
      piece: pc, capture: cap, check, castle: ((m >> 21) & 3) === SP_CASTLE, promo: (m >> 14) & 7,
      towardsKing: DIST[from - ek + 128] - DIST[to - ek + 128],
      forward: us === 0 ? (to >> 4) - (from >> 4) : (from >> 4) - (to >> 4),
      toRank: us === 0 ? to >> 4 : 7 - (to >> 4),
      fromRank: us === 0 ? from >> 4 : 7 - (from >> 4),
      center: CENTER_DIST[from] - CENTER_DIST[to],
      see: see(m),
    };
  }
  return {
    legalCount: root.length,
    next() {
      if (!root.length || depth >= maxDepth || stopped) return null;
      depth++;
      rootDepth = depth;
      evalStack[0] = inCheck() ? NO_EVAL : evaluate();
      let bestV = -INF;
      const fresh = [];
      for (const r of root) {
        const m = r.m, pc = board[m & 127];
        make(m);
        const gives = attacked(kingSq[side], us);
        moveKey[1] = (pc << 6) | SQ64[(m >> 7) & 127]; lastMove[1] = m;
        const low = bestV === -INF ? -INF : Math.max(-INF, bestV - win - 1);
        const v = -search(-INF, -low, depth - 1, 1, gives, false);
        unmake(m);
        if (stopped) break;
        const pv = [m];
        for (let j = 1; j < pvLen[1]; j++) pv.push(pvTab[MAX_PLY + 8 + j]);
        fresh.push({ m, score: v, pv });
        if (v > bestV) bestV = v;
      }
      if (stopped && result) return null;
      const rest = root.filter((r) => !fresh.some((x) => x.m === r.m));
      fresh.sort((a, b) => b.score - a.score);
      root = fresh.concat(rest);
      if (!stopped) finishedDepth = depth;
      if (fresh.length || !result) result = (fresh.length ? fresh : root).slice();
      return { depth, nodes, ms: now() - t0 };
    },
    result() {
      const list = (result || root).map((r) => ({ uci: moveToUci(r.m), score: r.score, pv: r.pv.map(moveToUci), features: features(r.m) }));
      return { list, depth: finishedDepth, nodes, ms: now() - t0 };
    },
  };
}

/** Knoten und Zeit eines festen Laufs messen. */
export function bench(ms = 1000) {
  setFen(START_FEN); clearTables();
  const r = searchBest({ hardMs: ms });
  return { depth: r.depth, nodes: r.nodes, nps: Math.round(r.nodes / (r.ms / 1000)) };
}
