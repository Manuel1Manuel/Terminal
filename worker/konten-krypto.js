// Kryptografische Bausteine des Kontensystems. Nichts hier schreibt je etwas ins Protokoll.

const kodierer = new TextEncoder();

// workerd lehnt mehr als 100.000 Iterationen je PBKDF2-Aufruf auf Cloudflare ab. OWASP empfiehlt für
// PBKDF2-SHA-256 mindestens 600.000, deshalb werden sechs Aufrufe verkettet.
// Beide Werte stehen bei jedem Konto. Wer sie hier erhöht, hebt Bestandskonten beim nächsten Anmelden an.
export const VERFAHREN = 'pbkdf2-sha256-kette';
export const ITERATIONEN = 100_000;
export const RUNDEN = 6;

export const zufall = (bytes) => crypto.getRandomValues(new Uint8Array(bytes));

export function base64url(bytes) {
  let roh = '';
  for (const b of bytes) roh += String.fromCharCode(b);
  return btoa(roh).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 256 Bit Zufall als 43 Zeichen. */
export const neuesGeheimnis = () => base64url(zufall(32));
export const istGeheimnis = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s);

export async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', kodierer.encode(text)));
}

export async function hmac(schluessel, text) {
  const k = await crypto.subtle.importKey('raw', schluessel, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, kodierer.encode(text)));
}

/** Vergleich in konstanter Zeit. Die Längen sind hier immer öffentlich bekannt. */
export function gleich(a, b) {
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

/**
 * Verkettetes PBKDF2: Runde 1 nutzt das Salz des Kontos, jede weitere Salz + Ergebnis der vorigen Runde.
 * Dadurch lassen sich die Runden nicht parallel rechnen, und das Passwort geht in jede Runde voll ein.
 */
export async function leiteAb(passwort, salz, iterationen, runden) {
  const s = new Uint8Array(salz);
  const schluessel = await crypto.subtle.importKey('raw', kodierer.encode(passwort), 'PBKDF2', false, ['deriveBits']);
  let ergebnis = new Uint8Array(0);
  for (let i = 0; i < runden; i++) {
    const rundenSalz = new Uint8Array(s.length + ergebnis.length);
    rundenSalz.set(s);
    rundenSalz.set(ergebnis, s.length);
    ergebnis = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: rundenSalz, iterations: iterationen }, schluessel, 256));
  }
  return ergebnis;
}

// Crockford-Alphabet: ohne I, L, O und U. 24 Zeichen zu je 5 Bit ergeben 120 Bit.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_ZEICHEN = 24;

export function neuerWiederherstellungscode() {
  const zeichen = Array.from(zufall(CODE_ZEICHEN), (b) => CODE_ALPHABET[b & 31]).join('');
  return zeichen.match(/.{4}/g).join('-');
}

/** Verzeiht Kleinschreibung, Leerzeichen, Striche und die üblichen Abschreibfehler. null = kann kein Code sein. */
export function normalisiereCode(eingabe) {
  const code = eingabe.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return /^[0-9A-HJKMNP-TV-Z]{24}$/.test(code) ? code : null;
}

// Der Code hat 120 Bit echten Zufall, Durchprobieren ist aussichtslos: ein einfacher Hash genügt.
export const codeHash = (kontoId, code) => sha256(`wiederherstellung:${kontoId}:${code}`);
export const sitzungsHash = (token) => sha256(`sitzung:${token}`);
