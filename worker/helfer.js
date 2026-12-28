// Eingabeprüfung, Zufall und Ratenbegrenzung für alle Teile des Workers.

// Ohne 0/O, 1/I/L, 2/Z, 5/S, 8/B: am Telefon diktierbar und nicht verwechselbar.
const ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';
export const CODE_LAENGE = 6;
const CODE = new RegExp(`^[${ALPHABET}]{${CODE_LAENGE}}$`);

export const istCode = (s) => typeof s === 'string' && CODE.test(s);

export function neuerCode() {
  let code = '';
  const grenze = 256 - (256 % ALPHABET.length); // Werte darüber verwerfen, sonst wären Zeichen ungleich häufig
  while (code.length < CODE_LAENGE) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < grenze && code.length < CODE_LAENGE) code += ALPHABET[b % ALPHABET.length];
    }
  }
  return code;
}

export function neuesToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const istToken = (s) => typeof s === 'string' && /^[0-9a-f]{48}$/.test(s);

/** Vergleich ohne frühen Abbruch, damit die Laufzeit nichts über das Token verrät. */
export function gleichesToken(a, b) {
  if (!istToken(a) || !istToken(b)) return false;
  let unterschied = 0;
  for (let i = 0; i < a.length; i++) unterschied |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return unterschied === 0;
}

export const muenzwurf = () => crypto.getRandomValues(new Uint8Array(1))[0] & 1;

/** Entfernt Steuer-, Format- und Richtungszeichen, stapelnde Akzente und kürzt nach Zeichen. */
export function saubererText(wert, max) {
  if (typeof wert !== 'string') return '';
  const text = wert
    .slice(0, max * 8)
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .trim();
  return Array.from(text).slice(0, max).join('').trim();
}

const GAST = ' (Gast)';

/** Gastname mit festem Zusatz: so kann niemand ohne Anmeldung einen Kontonamen vortäuschen. */
export function gastName(wert) {
  const name = saubererText(saubererText(wert, 64).replace(/(\s*\(gast\))+$/i, ''), 24 - GAST.length);
  return !name || name.toLowerCase() === 'gast' ? 'Gast' : name + GAST;
}

/** Anzeige eines Spielers: Für Angemeldete zählt allein der Kontoname vom Server. */
export const spielerAngabe = (konto, wunschname) =>
  konto ? { name: konto.name, konto: true } : { name: gastName(wunschname), konto: false };

// Kontodaten auf dem internen Weg vom Worker zu den Durable Objects.
const KONTO_KOPF = 'x-schach-konto';

/** Kopie der Anfrage mit geprüfter Identität. Ein vom Client mitgeschickter Kopf wird immer verworfen. */
export function mitKonto(request, konto) {
  const headers = new Headers(request.headers);
  headers.delete(KONTO_KOPF);
  headers.delete('cookie'); // die Sitzung geht den Raum nichts an
  if (konto) headers.set(KONTO_KOPF, encodeURIComponent(JSON.stringify({ id: konto.id, name: konto.name })));
  return new Request(request, { headers });
}

/** Nur in Durable Objects verwenden: Sie sind ausschließlich über den Worker erreichbar. */
export function kontoAus(request) {
  const kopf = request.headers.get(KONTO_KOPF);
  return kopf ? JSON.parse(decodeURIComponent(kopf)) : null;
}

const ganz = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

/** null = ohne Uhr, Objekt = gültige Zeitkontrolle, undefined = ungültig. */
export function pruefeZeit(zeit) {
  if (zeit === null || zeit === undefined) return null;
  if (typeof zeit !== 'object' || Array.isArray(zeit)) return undefined;
  const { baseMs, incMs = 0 } = zeit;
  if (!ganz(baseMs, 5_000, 10_800_000) || !ganz(incMs, 0, 180_000)) return undefined;
  if (baseMs % 1000 || incMs % 1000) return undefined;
  return { baseMs, incMs };
}

/** Nachricht -> geprüftes Objekt oder null. */
export function leseNachricht(roh, maxLaenge) {
  if (typeof roh !== 'string' || roh.length > maxLaenge) return null;
  try {
    const n = JSON.parse(roh);
    return n && typeof n === 'object' && !Array.isArray(n) && typeof n.t === 'string' && n.t.length <= 24 ? n : null;
  } catch {
    return null;
  }
}

/** Token-Bucket. */
export class Drossel {
  constructor(kapazitaet, proSekunde) {
    this.kapazitaet = kapazitaet;
    this.proMs = proSekunde / 1000;
    this.stand = kapazitaet;
    this.zuletzt = Date.now();
  }

  nimm() {
    const jetzt = Date.now();
    this.stand = Math.min(this.kapazitaet, this.stand + (jetzt - this.zuletzt) * this.proMs);
    this.zuletzt = jetzt;
    if (this.stand < 1) return false;
    this.stand -= 1;
    return true;
  }
}

export function sende(ws, nachricht) {
  try {
    ws.send(JSON.stringify(nachricht));
  } catch {
    // Verbindung ist bereits zu; webSocketClose räumt auf
  }
}

export function schliesse(ws, code, grund) {
  try {
    ws.close(code, grund);
  } catch {
    // schon geschlossen
  }
}
