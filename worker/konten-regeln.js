// Regeln für Kontonamen und Passwörter.
import { PERSONAS } from '../public/js/bots/personas.js';

export const NAME_MIN = 3;
export const NAME_MAX = 20;
export const PASSWORT_MIN = 10;
export const PASSWORT_MAX = 256;

// Nur lateinische Buchstaben: kyrillische oder griechische Doppelgänger sind damit von vornherein ausgeschlossen.
const NAME = /^[A-Za-z0-9À-ÖØ-öø-ÿẞ][A-Za-z0-9À-ÖØ-öø-ÿẞ_-]*$/;

const UMLAUTE = new Set(['ä', 'ö', 'ü']);

/**
 * Vergleichsform eines Namens, auf ihr liegt der UNIQUE-Index. Zwei Namen, die man leicht verwechselt,
 * haben dieselbe Form: Groß/Klein, 0/O, 1/l/I, _/-, rn/m, vv/w, ß/ss und Akzente (Umlaute bleiben eigenständig).
 */
export function vergleichsform(name) {
  return Array.from(name.normalize('NFKC').toLowerCase().normalize('NFC'), (z) => (UMLAUTE.has(z) ? z : z.normalize('NFD').replace(/\p{M}/gu, '')))
    .join('')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/0/g, 'o')
    .replace(/[1i]/g, 'l')
    .replace(/-/g, '_')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w');
}

const AMTLICH = [
  'admin', 'administrator', 'gast', 'guest', 'system', 'root', 'moderator', 'mod', 'support', 'hilfe', 'help', 'service',
  'server', 'bot', 'computer', 'engine', 'stockfish', 'schach', 'chess', 'schachamkamin', 'terminal', 'cloudflare',
  'offiziell', 'official', 'team', 'betreiber', 'webmaster', 'hostmaster', 'postmaster', 'sicherheit', 'security', 'konto',
  'account', 'anonym', 'anonymous', 'unbekannt', 'unknown', 'gegner', 'spieler', 'zuschauer', 'weiss', 'schwarz', 'remis',
  'null', 'undefined', 'niemand',
];
const amtlich = new Set(AMTLICH.map(vergleichsform));
const botnamen = new Set(PERSONAS.flatMap((p) => [vergleichsform(p.name), vergleichsform(p.id)]));

/** "Admin", "admin_1" und "4dmin-" gesperrt; "Emil" gesperrt, "Emil_88" erlaubt. */
export function istReserviert(name) {
  const form = vergleichsform(name);
  const ohneBeiwerk = vergleichsform(name.normalize('NFKC').toLowerCase().replace(/[0-9_-]/g, ''));
  const gelesen = vergleichsform(name.toLowerCase().replace(/4/g, 'a').replace(/3/g, 'e').replace(/5/g, 's').replace(/7/g, 't').replace(/[_-]/g, ''));
  return botnamen.has(form) || amtlich.has(form) || amtlich.has(ohneBeiwerk) || amtlich.has(gelesen);
}

/** -> { name, form } oder { fehler: { code, text } } */
export function pruefeName(eingabe) {
  const name = eingabe.normalize('NFKC').trim();
  const laenge = Array.from(name).length;
  if (laenge < NAME_MIN) return { fehler: { code: 'name-kurz', text: `Mindestens ${NAME_MIN} Zeichen.` } };
  if (laenge > NAME_MAX) return { fehler: { code: 'name-lang', text: `Höchstens ${NAME_MAX} Zeichen.` } };
  if (!NAME.test(name)) return { fehler: { code: 'name-zeichen', text: 'Nur Buchstaben, Ziffern, _ und -. Am Anfang ein Buchstabe oder eine Ziffer.' } };
  if (istReserviert(name)) return { fehler: { code: 'name-gesperrt', text: 'Dieser Name ist reserviert.' } };
  return { name, form: vergleichsform(name) };
}

// Häufige Passwörter ab zehn Zeichen (kürzere scheitern schon an der Mindestlänge), klein geschrieben.
const HAEUFIG = new Set(`
1234567890 12345678910 123456789a 1234567891 0123456789 0987654321 9876543210 1q2w3e4r5t 1q2w3e4r5t6y 1qaz2wsx3edc
1qazxsw23edc q1w2e3r4t5 q1w2e3r4t5y6 qwertyuiop qwertzuiop qwertzuiopü qwerty1234 qwerty12345 qwerty123456 qwertz1234
qwertz12345 qwertz123456 asdfghjkl1 asdfghjklö asdfasdfasdf zxcvbnm123 yxcvbnm123 abcdefghij abcdefghijk abcdef1234
abcd123456 abc1234567 abc123456789 a123456789 a1234567890 aa12345678 aa123456789 password12 password123 password1234
password12345 password123456 password01 password2024 password2025 password2026 passwordpassword p@ssw0rd123 passw0rd123
passwort12 passwort123 passwort1234 passwort12345 passwort123456 passwort01 passwort2024 passwort2025 passwort2026
passwortpasswort meinpasswort meinpasswort1 meinpasswort123 geheim1234 geheim12345 geheim123456 geheimgeheim
hallo12345 hallo123456 hallohallo hallo1234567 hallowelt1 hallowelt123 iloveyou12 iloveyou123 iloveyou1234 ichliebedich
ichliebedich1 ichliebedich123 ichhassedich schatz1234 schatz12345 schatzi123 sommer2024 sommer2025 sommer2026 winter2024
winter2025 winter2026 fruehling2026 herbst2025 herbst2026 deutschland deutschland1 deutschland123 oesterreich schweiz123
fussball12 fussball123 fussball1234 borussia09 borussia1909 bayernmuenchen fcbayern123 schalke1904 dortmund09
dortmund1909 hamburg123 berlin1234 berlin12345 muenchen123 football123 baseball123 basketball basketball1 superman123
batman1234 pokemon123 minecraft1 minecraft123 fortnite123 starwars123 startrek123 princess123 sunshine123 schmetterling
schokolade schokolade1 sonnenschein sonnenschein1 sternenhimmel lieblingsmensch computer123 computer1234 internet123
internet1234 administrator administrator1 admin12345 admin123456 adminadmin root123456 changeme123 changeme1234 welcome123
welcome1234 welcome2026 willkommen willkommen1 willkommen123 letmein123 letmein1234 test123456 test1234567 testtest12
testtest123 testpasswort test123test master1234 master12345 dragon1234 dragon12345 monkey1234 monkey12345 shadow1234
michael123 michael1234 thomas1234 alexander1 alexander123 christian1 christian123 stefan1234 andreas123 daniel1234
sebastian1 sebastian123 maximilian maximilian1 schachmatt schachmatt1 schachmatt123 schach1234 schach12345 schachspieler
chess12345 checkmate1 checkmate123 schachspiel schachbrett kaminzimmer trustno1234 whatever123 blink182182 liverpool123
liverpool1 manchester chocolate1 chocolate123 butterfly1 butterfly123 correcthorsebatterystaple 1111111111 0000000000
1212121212 1231231231 123123123123 1122334455 11223344556 112233445566 5555555555 6666666666 7777777777 8888888888
9999999999 1029384756 147258369a 1472583690 7894561230 7418529630 159357159357 3141592653 31415926535 2718281828
`.trim().split(/\s+/));

const FOLGEN = ['01234567890123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertzuiopüasdfghjklöäyxcvbnm', 'qwertyuiopasdfghjklzxcvbnm'];
const FOLGEN_ALLE = FOLGEN.flatMap((f) => [f, Array.from(f).reverse().join('')]);

/** Dieselbe Unicode-Form auf jedem Gerät: ein ü vom iPad und eines vom PC sollen gleich hashen. */
export const normalisierePasswort = (p) => p.normalize('NFKC');

/** Fehler für ein NEUES Passwort oder null. Erwartet die normalisierte Form. */
export function pruefePasswort(passwort, name) {
  const zeichen = Array.from(passwort);
  if (zeichen.length < PASSWORT_MIN) return { code: 'passwort-kurz', text: `Mindestens ${PASSWORT_MIN} Zeichen.` };
  if (zeichen.length > PASSWORT_MAX) return { code: 'passwort-lang', text: `Höchstens ${PASSWORT_MAX} Zeichen.` };
  const klein = passwort.toLowerCase();
  if (HAEUFIG.has(klein) || HAEUFIG.has(klein.replace(/[!?.*#$]+$/, '')) || new Set(Array.from(klein)).size < 4 || FOLGEN_ALLE.some((f) => f.includes(klein))) {
    return { code: 'passwort-haeufig', text: 'Dieses Passwort wird zu oft verwendet. Nimm ein anderes.' };
  }
  const rest = klein.split(name.normalize('NFKC').toLowerCase()).join('');
  if (rest.length < klein.length && Array.from(rest).length < 6) {
    return { code: 'passwort-name', text: 'Das Passwort ist deinem Namen zu ähnlich.' };
  }
  return null;
}
