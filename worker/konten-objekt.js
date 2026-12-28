// Durable Object des Kontensystems. Ein Objekt ("alle") hält sämtliche Konten, dadurch sind Namen ohne
// verteilte Sperren eindeutig. Weitere Exemplare derselben Klasse ("rechner-N") speichern nichts und
// berechnen nur Passwort-Hashes, damit eine Anmeldung nicht alle anderen Anfragen aufhält.
import { DurableObject } from 'cloudflare:workers';
import {
  ITERATIONEN, RUNDEN, VERFAHREN, base64url, codeHash, gleich, hmac, istGeheimnis, leiteAb, neuerWiederherstellungscode,
  neuesGeheimnis, normalisiereCode, sitzungsHash, zufall,
} from './konten-krypto.js';
import { PASSWORT_MAX, normalisierePasswort, pruefeName, pruefePasswort, vergleichsform } from './konten-regeln.js';

const SEKUNDE = 1000;
const MINUTE = 60 * SEKUNDE;
const STUNDE = 60 * MINUTE;
const TAG = 24 * STUNDE;

export const SITZUNG_MS = 30 * TAG;
export const GERAET_MS = 180 * TAG;
const SITZUNGEN_JE_KONTO = 20;
const RECHNER = 4;
const RECHNUNGEN_ZUGLEICH = 16;

// [höchstens, Zeitfenster]
const GRENZEN = {
  namen: [120, MINUTE],
  rechnen: [120, STUNDE],
  registrieren: [30, STUNDE],
  neueKonten: [10, TAG],
  anmeldenIpKonto: [8, 15 * MINUTE],
  anmeldenIp: [40, 15 * MINUTE],
  anmeldenKonto: [100, STUNDE],
  anmeldenGeraet: [10, 15 * MINUTE],
  bestaetigen: [10, 15 * MINUTE],
  codeIpKonto: [8, 15 * MINUTE],
  codeIp: [20, STUNDE],
};

const ok = (daten = {}, extra = {}) => ({ status: 200, daten, ...extra });
const nein = (status, code, text, extra = {}) => ({ status, daten: { fehler: code, text, ...extra.daten }, ...(extra.warte ? { warte: extra.warte } : {}) });

const FALSCH = () => nein(401, 'falsch', 'Name oder Passwort stimmt nicht.');
const FALSCHER_CODE = () => nein(401, 'code-falsch', 'Name oder Wiederherstellungscode stimmt nicht.');
const ABGEMELDET = () => ({ ...nein(401, 'nicht-angemeldet', 'Du bist nicht mehr angemeldet.'), sitzungWeg: true });
const VERGEBEN = () => nein(409, 'name-vergeben', 'Dieser Name ist schon vergeben.', { daten: { feld: 'name' } });
const UEBERLASTET = () => nein(503, 'ueberlastet', 'Gerade ist viel los. Bitte gleich noch einmal versuchen.', { warte: 5 * SEKUNDE });

function zuViele(ms) {
  const minuten = Math.max(1, Math.ceil(ms / MINUTE));
  return nein(429, 'zu-viele', `Zu viele Versuche. Bitte in ${minuten === 1 ? 'einer Minute' : `${minuten} Minuten`} wieder probieren.`, { warte: ms });
}

class Ueberlastet extends Error {}

export class Konten extends DurableObject {
  #bereit = false;
  #rechnungen = 0;

  /** Nur die Exemplare "rechner-N" werden hiermit angesprochen; sie legen keine Tabellen an. */
  async rechne(passwort, salz, iterationen, runden) {
    return leiteAb(passwort, salz, iterationen, runden);
  }

  /** Einziger Eingang für alles andere. umstand = { ip, sitzung, geraet } */
  async aufruf(aktion, daten, umstand) {
    const methode = AKTIONEN[aktion];
    if (!methode) return nein(404, 'unbekannt', 'Nicht gefunden.');
    this.#tabellen();
    try {
      return await methode.call(this, daten, umstand);
    } catch (e) {
      if (e instanceof Ueberlastet) return UEBERLASTET();
      // Bewusst nur die Fehlerart: Meldungen könnten Eingaben enthalten.
      console.error('Konten: Fehler bei', aktion, e?.name);
      return nein(500, 'intern', 'Das hat nicht geklappt. Bitte noch einmal versuchen.');
    }
  }

  async alarm() {
    this.#tabellen();
    const jetzt = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.#sql('DELETE FROM zaehler WHERE ablauf <= ?', jetzt);
      this.#sql('DELETE FROM sitzungen WHERE ablauf <= ?', jetzt);
      // Ohne den alten Schlüssel lässt sich aus einem Zähler nie mehr auf eine IP schließen.
      if (!this.#eine('SELECT 1 AS da FROM zaehler LIMIT 1')) this.#sql("DELETE FROM geheimnisse WHERE name = 'zaehler'");
    });
    await this.#planeAufraeumen();
  }

  // ---- Speicher

  #sql(befehl, ...werte) {
    return this.ctx.storage.sql.exec(befehl, ...werte);
  }

  #eine(befehl, ...werte) {
    return this.#sql(befehl, ...werte).toArray()[0] ?? null;
  }

  #tabellen() {
    if (this.#bereit) return;
    this.#sql(`
      CREATE TABLE IF NOT EXISTS konten (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        form TEXT NOT NULL UNIQUE,
        verfahren TEXT NOT NULL,
        iterationen INTEGER NOT NULL,
        runden INTEGER NOT NULL,
        salz BLOB NOT NULL,
        hash BLOB NOT NULL,
        code_hash BLOB NOT NULL,
        geraete_stand TEXT NOT NULL,
        erstellt INTEGER NOT NULL,
        passwort_seit INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS sitzungen (
        hash BLOB PRIMARY KEY,
        konto TEXT NOT NULL,
        erstellt INTEGER NOT NULL,
        zuletzt INTEGER NOT NULL,
        ablauf INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS sitzungen_konto ON sitzungen (konto);
      CREATE TABLE IF NOT EXISTS zaehler (
        schluessel TEXT PRIMARY KEY,
        anzahl INTEGER NOT NULL,
        ablauf INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS geheimnisse (
        name TEXT PRIMARY KEY,
        wert BLOB NOT NULL,
        erstellt INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);
    this.#bereit = true;
  }

  #geheimnis(name) {
    const da = this.#eine('SELECT wert, erstellt FROM geheimnisse WHERE name = ?', name);
    // Der Schlüssel der Zähler wechselt täglich; dabei beginnen die Zähler von vorn.
    if (da && !(name === 'zaehler' && Date.now() - da.erstellt > TAG)) return new Uint8Array(da.wert);
    const wert = zufall(32);
    this.ctx.storage.transactionSync(() => {
      if (da) this.#sql('DELETE FROM zaehler');
      this.#sql('INSERT OR REPLACE INTO geheimnisse (name, wert, erstellt) VALUES (?, ?, ?)', name, wert, Date.now());
    });
    return wert;
  }

  async #planeAufraeumen() {
    const naechster = this.#eine('SELECT MIN(ablauf) AS wann FROM (SELECT ablauf FROM zaehler UNION ALL SELECT ablauf FROM sitzungen)')?.wann;
    if (!naechster) return;
    const wann = Math.max(naechster, Date.now() + 10 * MINUTE);
    const geplant = await this.ctx.storage.getAlarm();
    if (geplant === null || geplant > wann) await this.ctx.storage.setAlarm(wann);
  }

  // ---- Ratenbegrenzung

  /** Paare [Grenze, Merkmal] -> Schlüssel ohne Klartext-IP und ohne Klartext-Namen. */
  async #zaehler(...paare) {
    const geheim = this.#geheimnis('zaehler');
    return Promise.all(paare.map(async ([art, merkmal]) => {
      const [hoechstens, fenster] = GRENZEN[art];
      return { schluessel: `${art}:${base64url((await hmac(geheim, `${art}\n${merkmal}`)).slice(0, 18))}`, hoechstens, fenster };
    }));
  }

  /**
   * Zählt VOR der eigentlichen Prüfung, sonst kämen gleichzeitige Versuche an der Grenze vorbei.
   * -> 0 = erlaubt, sonst Wartezeit in ms (dann wird nichts geschrieben).
   */
  async #belaste(zaehler) {
    const jetzt = Date.now();
    const staende = zaehler.map((z) => this.#eine('SELECT anzahl, ablauf FROM zaehler WHERE schluessel = ? AND ablauf > ?', z.schluessel, jetzt));
    const warte = Math.max(0, ...zaehler.map((z, i) => (staende[i] && staende[i].anzahl >= z.hoechstens ? staende[i].ablauf - jetzt : 0)));
    if (warte) return warte;
    zaehler.forEach((z, i) => this.#sql('INSERT OR REPLACE INTO zaehler (schluessel, anzahl, ablauf) VALUES (?, ?, ?)',
      z.schluessel, (staende[i]?.anzahl ?? 0) + 1, staende[i]?.ablauf ?? jetzt + z.fenster));
    await this.#planeAufraeumen();
    return 0;
  }

  #entlaste(zaehler) {
    for (const z of zaehler) this.#sql('UPDATE zaehler SET anzahl = anzahl - 1 WHERE schluessel = ? AND anzahl > 0', z.schluessel);
  }

  // ---- Passwörter

  async #hashe(passwort, salz, iterationen, runden) {
    if (this.#rechnungen >= RECHNUNGEN_ZUGLEICH) throw new Ueberlastet();
    this.#rechnungen += 1;
    try {
      const rechner = this.env.KONTEN.get(this.env.KONTEN.idFromName(`rechner-${zufall(1)[0] % RECHNER}`));
      return new Uint8Array(await rechner.rechne(passwort, salz, iterationen, runden));
    } finally {
      this.#rechnungen -= 1;
    }
  }

  async #neuerHash(passwort) {
    const salz = zufall(16);
    return { salz, hash: await this.#hashe(passwort, salz, ITERATIONEN, RUNDEN) };
  }

  /** Rechnet auch ohne Konto gleich lang, damit die Dauer nicht verrät, ob es den Namen gibt. */
  async #passwortStimmt(konto, passwort) {
    if (Array.from(passwort).length > PASSWORT_MAX) passwort = '';
    const hash = await this.#hashe(passwort, konto?.salz ?? new Uint8Array(16), konto?.iterationen ?? ITERATIONEN, konto?.runden ?? RUNDEN);
    const stimmt = gleich(hash, konto?.hash ?? new Uint8Array(32));
    return Boolean(konto) && konto.verfahren === VERFAHREN && stimmt;
  }

  /** Während des Hashens laufen andere Anfragen weiter: Gilt der geprüfte Stand noch? */
  #unveraendert(konto) {
    const jetzt = this.#eine('SELECT hash FROM konten WHERE id = ?', konto.id);
    return Boolean(jetzt) && gleich(jetzt.hash, konto.hash);
  }

  // ---- Sitzungen und bekannte Geräte

  /** Muss der letzte Schritt sein: danach darf sich am Konto nichts mehr ändern. */
  async #meldeAn(kontoId) {
    const token = neuesGeheimnis();
    const nonce = base64url(zufall(16));
    const hash = await sitzungsHash(token);
    const geheim = this.#geheimnis('geraet');
    const konto = this.#eine('SELECT id, name, geraete_stand FROM konten WHERE id = ?', kontoId);
    if (!konto) return null;
    const beglaubigung = base64url(await hmac(geheim, `${konto.id}.${nonce}.${konto.geraete_stand}`));
    // Zwischen Lesen und Schreiben lag ein await: Bei Passwortwechsel oder Löschung keine neue Sitzung mehr.
    const stand = this.#eine('SELECT geraete_stand FROM konten WHERE id = ?', kontoId);
    if (stand?.geraete_stand !== konto.geraete_stand) return null;
    const jetzt = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.#sql('INSERT INTO sitzungen (hash, konto, erstellt, zuletzt, ablauf) VALUES (?, ?, ?, ?, ?)', hash, konto.id, jetzt, jetzt, jetzt + SITZUNG_MS);
      this.#sql('DELETE FROM sitzungen WHERE konto = ?1 AND hash NOT IN (SELECT hash FROM sitzungen WHERE konto = ?1 ORDER BY zuletzt DESC LIMIT ?2)', konto.id, SITZUNGEN_JE_KONTO);
    });
    await this.#planeAufraeumen();
    return { nutzer: { name: konto.name }, cookies: { sitzungNeu: token, geraetNeu: `${konto.id}.${nonce}.${beglaubigung}` } };
  }

  /** Ein Gerät, auf dem dieses Konto schon einmal angemeldet war, hat seinen eigenen Zähler. */
  async #bekanntesGeraet(konto, cookie) {
    if (!konto || typeof cookie !== 'string') return null;
    const teile = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(cookie);
    if (!teile || teile[1] !== konto.id) return null;
    const soll = base64url(await hmac(this.#geheimnis('geraet'), `${konto.id}.${teile[2]}.${konto.geraete_stand}`));
    const k = new TextEncoder();
    return gleich(k.encode(soll), k.encode(teile[3])) ? teile[2] : null;
  }

  async #sitzung(token) {
    if (!istGeheimnis(token)) return null;
    const hash = await sitzungsHash(token);
    const jetzt = Date.now();
    const s = this.#eine(`SELECT s.hash AS sitzung, s.zuletzt, k.* FROM sitzungen s JOIN konten k ON k.id = s.konto
      WHERE s.hash = ? AND s.ablauf > ?`, hash, jetzt);
    if (!s) return null;
    // Höchstens einmal am Tag verlängern, das spart Schreibzugriffe.
    const verlaengert = jetzt - s.zuletzt > TAG;
    if (verlaengert) this.#sql('UPDATE sitzungen SET zuletzt = ?, ablauf = ? WHERE hash = ?', jetzt, jetzt + SITZUNG_MS, hash);
    return { konto: s, hash, verlaengert };
  }

  /** Setzt ein neues Passwort und entwertet alle Sitzungen und bekannten Geräte. In einer Transaktion aufrufen. */
  #setzePasswort(kontoId, { salz, hash }) {
    this.#sql('UPDATE konten SET verfahren = ?, iterationen = ?, runden = ?, salz = ?, hash = ?, geraete_stand = ?, passwort_seit = ? WHERE id = ?',
      VERFAHREN, ITERATIONEN, RUNDEN, salz, hash, base64url(zufall(16)), Date.now(), kontoId);
    this.#sql('DELETE FROM sitzungen WHERE konto = ?', kontoId);
  }

  /** Angemeldet UND Passwort richtig: Vorbedingung für alles Heikle. */
  async #bestaetige(passwort, umstand) {
    const s = await this.#sitzung(umstand.sitzung);
    if (!s) return { antwort: ABGEMELDET() };
    const zaehler = await this.#zaehler(['bestaetigen', s.konto.id], ['rechnen', umstand.ip]);
    const warte = await this.#belaste(zaehler);
    if (warte) return { antwort: zuViele(warte) };
    if (!(await this.#passwortStimmt(s.konto, normalisierePasswort(passwort))) || !this.#unveraendert(s.konto)) {
      return { antwort: nein(403, 'passwort-falsch', 'Das Passwort stimmt nicht.', { daten: { feld: 'passwort' } }) };
    }
    this.#entlaste(zaehler.slice(0, 1));
    return s;
  }

  // ---- Aktionen

  async status(_daten, umstand) {
    const s = await this.#sitzung(umstand.sitzung);
    if (!s) return ok({ nutzer: null }, umstand.sitzung ? { sitzungWeg: true } : {});
    return ok({ nutzer: { name: s.konto.name } }, s.verlaengert ? { sitzungNeu: umstand.sitzung } : {});
  }

  async wer(_daten, umstand) {
    const s = await this.#sitzung(umstand.sitzung);
    return s ? { id: s.konto.id, name: s.konto.name } : null;
  }

  async vergeben({ name }) {
    return Boolean(this.#eine('SELECT 1 AS da FROM konten WHERE form = ?', vergleichsform(name)));
  }

  async nameFrei({ name }, umstand) {
    const warte = await this.#belaste(await this.#zaehler(['namen', umstand.ip]));
    if (warte) return zuViele(warte);
    const geprueft = pruefeName(name);
    if (geprueft.fehler) return ok({ frei: false, grund: geprueft.fehler.code, text: geprueft.fehler.text });
    if (await this.vergeben({ name })) return ok({ frei: false, grund: 'name-vergeben', text: VERGEBEN().daten.text });
    return ok({ frei: true });
  }

  async registrieren(daten, umstand) {
    const { name, form, fehler } = pruefeName(daten.name);
    if (fehler) return nein(400, fehler.code, fehler.text, { daten: { feld: 'name' } });
    const passwort = normalisierePasswort(daten.passwort);
    const schlecht = pruefePasswort(passwort, name);
    if (schlecht) return nein(400, schlecht.code, schlecht.text, { daten: { feld: 'passwort' } });

    const zaehler = await this.#zaehler(['neueKonten', umstand.ip], ['registrieren', umstand.ip], ['rechnen', umstand.ip]);
    const warte = await this.#belaste(zaehler);
    if (warte) return zuViele(warte);
    const neueKonten = zaehler.slice(0, 1);
    if (await this.vergeben({ name })) {
      this.#entlaste(neueKonten);
      return VERGEBEN();
    }

    const id = crypto.randomUUID();
    const code = neuerWiederherstellungscode();
    const { salz, hash } = await this.#neuerHash(passwort);
    const cHash = await codeHash(id, normalisiereCode(code));
    const jetzt = Date.now();
    // Der UNIQUE-Index entscheidet, wer bei gleichzeitigen Anfragen den Namen bekommt.
    const angelegt = this.#sql(`INSERT INTO konten (id, name, form, verfahren, iterationen, runden, salz, hash, code_hash, geraete_stand, erstellt, passwort_seit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (form) DO NOTHING RETURNING id`,
    id, name, form, VERFAHREN, ITERATIONEN, RUNDEN, salz, hash, cHash, base64url(zufall(16)), jetzt, jetzt).toArray();
    if (!angelegt.length) {
      this.#entlaste(neueKonten);
      return VERGEBEN();
    }
    const { nutzer, cookies } = await this.#meldeAn(id);
    return { status: 201, daten: { nutzer, code }, ...cookies };
  }

  async anmelden(daten, umstand) {
    const form = vergleichsform(daten.name.trim());
    const konto = this.#eine('SELECT * FROM konten WHERE form = ?', form);
    const geraet = await this.#bekanntesGeraet(konto, umstand.geraet);
    // Auf bekannten Geräten zählt nur deren eigener Zähler: Fremde können den Besitzer dort nicht aussperren.
    const versuche = await this.#zaehler(...(geraet
      ? [['anmeldenGeraet', geraet]]
      : [['anmeldenIpKonto', `${umstand.ip}\n${form}`], ['anmeldenIp', umstand.ip], ['anmeldenKonto', form]]));
    const warte = await this.#belaste([...versuche, ...await this.#zaehler(['rechnen', umstand.ip])]);
    if (warte) return zuViele(warte);

    const passwort = normalisierePasswort(daten.passwort);
    if (!(await this.#passwortStimmt(konto, passwort))) return FALSCH();

    if (konto.iterationen * konto.runden < ITERATIONEN * RUNDEN) {
      const { salz, hash } = await this.#neuerHash(passwort);
      this.#sql('UPDATE konten SET iterationen = ?, runden = ?, salz = ?, hash = ? WHERE id = ? AND hash = ?', ITERATIONEN, RUNDEN, salz, hash, konto.id, konto.hash);
    }
    // geraete_stand wechselt mit jedem Passwort: so fällt ein Wechsel während des Hashens auf.
    if (this.#eine('SELECT geraete_stand FROM konten WHERE id = ?', konto.id)?.geraete_stand !== konto.geraete_stand) return FALSCH();
    const angemeldet = await this.#meldeAn(konto.id);
    if (!angemeldet) return FALSCH();
    this.#entlaste(versuche);
    return ok({ nutzer: angemeldet.nutzer }, angemeldet.cookies);
  }

  async abmelden(_daten, umstand) {
    if (istGeheimnis(umstand.sitzung)) this.#sql('DELETE FROM sitzungen WHERE hash = ?', await sitzungsHash(umstand.sitzung));
    return ok({ nutzer: null }, { sitzungWeg: true });
  }

  async ueberallAbmelden(_daten, umstand) {
    const s = await this.#sitzung(umstand.sitzung);
    if (!s) return ABGEMELDET();
    this.ctx.storage.transactionSync(() => {
      this.#sql('DELETE FROM sitzungen WHERE konto = ?', s.konto.id);
      this.#sql('UPDATE konten SET geraete_stand = ? WHERE id = ?', base64url(zufall(16)), s.konto.id);
    });
    return ok({ nutzer: null }, { sitzungWeg: true, geraetWeg: true });
  }

  async passwortAendern(daten, umstand) {
    const s = await this.#bestaetige(daten.passwort, umstand);
    if (s.antwort) return s.antwort;
    const neu = normalisierePasswort(daten.neu);
    const schlecht = pruefePasswort(neu, s.konto.name);
    if (schlecht) return nein(400, schlecht.code, schlecht.text, { daten: { feld: 'neu' } });
    const hash = await this.#neuerHash(neu);
    const gesetzt = this.ctx.storage.transactionSync(() => {
      if (!this.#unveraendert(s.konto)) return false;
      this.#setzePasswort(s.konto.id, hash);
      return true;
    });
    const angemeldet = gesetzt && await this.#meldeAn(s.konto.id);
    return angemeldet ? ok({ nutzer: angemeldet.nutzer }, angemeldet.cookies) : ABGEMELDET();
  }

  async neuerCode(daten, umstand) {
    const s = await this.#bestaetige(daten.passwort, umstand);
    if (s.antwort) return s.antwort;
    const code = neuerWiederherstellungscode();
    const hash = await codeHash(s.konto.id, normalisiereCode(code));
    if (!this.#unveraendert(s.konto)) return ABGEMELDET();
    this.#sql('UPDATE konten SET code_hash = ? WHERE id = ?', hash, s.konto.id);
    return ok({ code });
  }

  /** Name + Wiederherstellungscode + neues Passwort. Der Code gilt einmal, danach gibt es einen neuen. */
  async zuruecksetzen(daten, umstand) {
    const form = vergleichsform(daten.name.trim());
    const versuche = await this.#zaehler(['codeIpKonto', `${umstand.ip}\n${form}`], ['codeIp', umstand.ip]);
    // Keine Grenze je Konto über alle IPs: 120 Bit kann niemand erraten, aber Fremde könnten den Besitzer aussperren.
    const warte = await this.#belaste(versuche);
    if (warte) return zuViele(warte);
    const konto = this.#eine('SELECT * FROM konten WHERE form = ?', form);
    const eingabe = normalisiereCode(daten.code) ?? '';
    const hash = await codeHash(konto?.id ?? '00000000-0000-0000-0000-000000000000', eingabe);
    if (!gleich(hash, konto?.code_hash ?? new Uint8Array(32)) || !konto || !eingabe) return FALSCHER_CODE();
    this.#entlaste(versuche);

    const neu = normalisierePasswort(daten.neu);
    const schlecht = pruefePasswort(neu, konto.name);
    if (schlecht) return nein(400, schlecht.code, schlecht.text, { daten: { feld: 'neu' } });
    const rechnen = await this.#belaste(await this.#zaehler(['rechnen', umstand.ip]));
    if (rechnen) return zuViele(rechnen);

    const code = neuerWiederherstellungscode();
    const [passwortHash, neuerCodeHash] = await Promise.all([this.#neuerHash(neu), codeHash(konto.id, normalisiereCode(code))]);
    // Nur wer den alten Code noch vorfindet, gewinnt: Zwei gleichzeitige Anfragen können ihn nicht doppelt einlösen.
    const eingeloest = this.ctx.storage.transactionSync(() => {
      if (!this.#sql('UPDATE konten SET code_hash = ? WHERE id = ? AND code_hash = ? RETURNING id', neuerCodeHash, konto.id, hash).toArray().length) return false;
      this.#setzePasswort(konto.id, passwortHash);
      return true;
    });
    if (!eingeloest) return FALSCHER_CODE();
    const angemeldet = await this.#meldeAn(konto.id);
    // Der neue Code muss in jedem Fall ankommen, auch wenn gleichzeitig etwas die Anmeldung verhindert.
    return ok({ nutzer: angemeldet?.nutzer ?? null, code }, angemeldet?.cookies ?? {});
  }

  async meineDaten(_daten, umstand) {
    const s = await this.#sitzung(umstand.sitzung);
    if (!s) return ABGEMELDET();
    const zeit = (ms) => new Date(ms).toISOString();
    const sitzungen = this.#sql('SELECT hash, erstellt, zuletzt, ablauf FROM sitzungen WHERE konto = ? AND ablauf > ? ORDER BY zuletzt DESC', s.konto.id, Date.now()).toArray();
    return ok({
      konto: { id: s.konto.id, name: s.konto.name, erstellt: zeit(s.konto.erstellt), passwortGesetzt: zeit(s.konto.passwort_seit) },
      sitzungen: sitzungen.map((z) => ({ diesesGeraet: gleich(z.hash, s.hash), angemeldet: zeit(z.erstellt), zuletztVerlaengert: zeit(z.zuletzt), gueltigBis: zeit(z.ablauf) })),
      hinweis: 'Passwort und Wiederherstellungscode sind nur als Hash gespeichert und deshalb hier nicht enthalten.',
    });
  }

  async loeschen(daten, umstand) {
    const s = await this.#bestaetige(daten.passwort, umstand);
    if (s.antwort) return s.antwort;
    this.ctx.storage.transactionSync(() => {
      this.#sql('DELETE FROM sitzungen WHERE konto = ?', s.konto.id);
      this.#sql('DELETE FROM konten WHERE id = ?', s.konto.id);
    });
    return ok({ nutzer: null }, { sitzungWeg: true, geraetWeg: true });
  }
}

const AKTIONEN = Object.assign(Object.create(null), Object.fromEntries([
  'status', 'wer', 'vergeben', 'nameFrei', 'registrieren', 'anmelden', 'abmelden', 'ueberallAbmelden',
  'passwortAendern', 'neuerCode', 'zuruecksetzen', 'meineDaten', 'loeschen',
].map((name) => [name, Konten.prototype[name]])));
