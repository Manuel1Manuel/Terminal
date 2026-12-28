// Konto: Anmelden, Registrieren, Zurücksetzen und Profil in einem eigenen Dialog.
// Vertrag: createKonto({ root }) -> EventTarget mit nutzer, laden(), oeffne(ansicht?), schliesse(), abmelden(); Event 'aenderung' {nutzer}.
// Fremde Texte landen immer über Textknoten im Dokument, nie über innerHTML.

const PASSWORT_MIN = 10;
const ANSICHTEN = new Set(['anmelden', 'registrieren', 'profil', 'zuruecksetzen']);

class KontoFehler extends Error {
  constructor(code, text, feld, status) {
    super(text);
    this.code = code;
    this.feld = feld;
    this.status = status;
  }
}

async function frage(weg, daten, signal) {
  let antwort;
  let inhalt = null;
  try {
    antwort = await fetch(`/api/konto/${weg}`, {
      method: daten ? 'POST' : 'GET',
      headers: daten ? { 'content-type': 'application/json' } : {},
      body: daten ? JSON.stringify(daten) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    inhalt = await antwort.json();
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    if (!antwort) throw new KontoFehler('netz', 'Keine Verbindung. Prüfe das Internet und versuche es noch einmal.', null, 0);
  }
  if (!antwort.ok || !inhalt) {
    throw new KontoFehler(inhalt?.fehler ?? 'intern', inhalt?.text ?? 'Das hat nicht geklappt. Bitte noch einmal versuchen.', inhalt?.feld ?? null, antwort.status);
  }
  return inhalt;
}

// ---- Bausteine

let zaehler = 0;
const neueId = (vorsatz) => `konto-${vorsatz}-${++zaehler}`;

function el(tag, attribute = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attribute)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'klick') e.addEventListener('click', v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kinder.filter((k) => k !== null && k !== undefined));
  return e;
}

const knopf = (text, klick, klasse = '') => el('button', { type: 'button', class: `konto-knopf ${klasse}`.trim(), klick }, text);

function zeichen(pfad) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', pfad);
  svg.append(p);
  return svg;
}

function speichereDatei(name, inhalt, art) {
  const adresse = URL.createObjectURL(new Blob([inhalt], { type: art }));
  const a = el('a', { href: adresse, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  // Safari liest den Blob erst nach dem Klick.
  setTimeout(() => URL.revokeObjectURL(adresse), 60_000);
}

async function kopiere(text, umfeld) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Muss im Dialog liegen: außerhalb lässt sich bei offenem Dialog nichts auswählen.
    const feld = el('textarea', { class: 'konto-unsichtbar', readonly: true, tabindex: '-1' });
    feld.value = text;
    umfeld.append(feld);
    feld.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    feld.remove();
    return ok;
  }
}

/** Beschriftetes Eingabefeld mit Hinweis und Fehlerzeile. */
function feld({ name, titel, hinweis = '', ...attribute }) {
  const id = neueId(name);
  const eingabe = el('input', { id, name, class: 'konto-eingabe', required: true, 'aria-describedby': `${id}-hinweis`, ...attribute });
  const zeile = el('p', { id: `${id}-hinweis`, class: 'konto-hinweis', 'aria-live': 'polite' }, hinweis);
  const huelle = el('div', { class: 'konto-eingabe-huelle' }, eingabe);
  const ganz = el('div', { class: 'konto-feld' }, el('label', { for: id }, titel), huelle, zeile);

  if (attribute.type === 'password') {
    const auge = el('button', { type: 'button', class: 'konto-zeigen', 'aria-pressed': 'false', 'aria-label': `${titel} anzeigen` }, 'Zeigen');
    auge.addEventListener('click', () => {
      const offen = eingabe.type === 'password';
      eingabe.type = offen ? 'text' : 'password';
      auge.setAttribute('aria-pressed', String(offen));
      auge.textContent = offen ? 'Verbergen' : 'Zeigen';
    });
    huelle.append(auge);
  }

  const zeige = (text, stand = '') => {
    if (zeile.textContent !== text) zeile.textContent = text;
    zeile.dataset.stand = stand;
    if (stand === 'fehler') eingabe.setAttribute('aria-invalid', 'true');
    else eingabe.removeAttribute('aria-invalid');
  };
  eingabe.addEventListener('input', () => { if (zeile.dataset.stand === 'fehler') zeige(hinweis); });
  return { el: ganz, eingabe, name, zeige, get wert() { return eingabe.value; } };
}

const nameFeld = (extra = {}) => feld({
  name: 'name', titel: 'Name', type: 'text', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: '40', ...extra,
});
const passwortFeld = (extra = {}) => feld({
  name: 'passwort', titel: 'Passwort', type: 'password', autocomplete: 'current-password', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: '512', ...extra,
});
const neuesPasswortFeld = (extra = {}) => passwortFeld({
  autocomplete: 'new-password', minlength: String(PASSWORT_MIN), passwordrules: `minlength: ${PASSWORT_MIN}; maxlength: 256;`,
  hinweis: `Mindestens ${PASSWORT_MIN} Zeichen. Mehrere Wörter sind gut zu merken.`, ...extra,
});

/** Passwortmanager ordnen ein neues Passwort nur richtig zu, wenn der Name im selben Formular steht. */
function stillerName(name) {
  const e = el('input', { type: 'text', name: 'username', autocomplete: 'username', class: 'konto-unsichtbar', readonly: true, tabindex: '-1', 'aria-hidden': 'true' });
  e.value = name;
  return e;
}

export function createKonto({ root = document.body } = {}) {
  return new Konto(root);
}

class Konto extends EventTarget {
  #dialog;
  #titel;
  #zurueck;
  #zu;
  #inhalt;
  #nutzer = null;
  #ansicht = null;
  #codeOffen = false;
  #aufraeumen = null;
  #laden = null;
  #stand = 0;

  constructor(root) {
    super();
    if (!document.querySelector('link[href$="/css/konto.css"]')) {
      document.head.append(el('link', { rel: 'stylesheet', href: '/css/konto.css' }));
    }
    const titelId = neueId('titel');
    this.#titel = el('h2', { id: titelId, tabindex: '-1' });
    this.#zurueck = el('button', { type: 'button', class: 'konto-symbol', 'aria-label': 'Zurück' }, zeichen('M15 5l-7 7 7 7'));
    this.#zu = el('button', { type: 'button', class: 'konto-symbol', 'aria-label': 'Schließen', klick: () => this.schliesse() }, zeichen('M6 6l12 12M18 6L6 18'));
    this.#inhalt = el('div', { class: 'konto-inhalt' });
    this.#dialog = el('dialog', { class: 'konto-dialog', 'aria-labelledby': titelId },
      el('header', { class: 'konto-kopf' }, this.#zurueck, this.#titel, this.#zu), this.#inhalt);
    // Der Wiederherstellungscode wird nur einmal gezeigt; Escape darf ihn nicht aus Versehen wegwischen.
    this.#dialog.addEventListener('cancel', (e) => { if (this.#codeOffen) e.preventDefault(); });
    this.#dialog.addEventListener('close', () => {
      // Das Ereignis kommt verzögert: Wurde inzwischen wieder geöffnet, gehört der Inhalt schon der neuen Ansicht.
      if (this.#dialog.open) return;
      if (this.#codeOffen && this.#dialog.isConnected) this.#dialog.showModal();
      else this.#leere();
    });
    // Tasten im Dialog sollen weder Zugeingabe noch Kamera des Spiels auslösen.
    for (const art of ['keydown', 'keyup', 'keypress']) this.#dialog.addEventListener(art, (e) => e.stopPropagation());
    root.append(this.#dialog);

    window.addEventListener('beforeunload', (e) => { if (this.#codeOffen) e.preventDefault(); });
    const sicht = window.visualViewport;
    const passeAn = () => this.#dialog.style.setProperty('--konto-tastatur', `${Math.max(0, Math.round(window.innerHeight - sicht.height - sicht.offsetTop))}px`);
    sicht?.addEventListener('resize', passeAn);
    sicht?.addEventListener('scroll', passeAn);
  }

  get nutzer() { return this.#nutzer; }

  /** Fragt den Anmeldestand ab. Wirft nie: Ohne Netz bleibt es beim bisherigen Stand. */
  laden() {
    const stand = this.#stand;
    this.#laden ??= frage('status')
      // Hat sich inzwischen jemand an- oder abgemeldet, ist diese Antwort veraltet.
      .then(({ nutzer }) => { if (stand === this.#stand) this.#setze(nutzer); }, () => {})
      .finally(() => { this.#laden = null; });
    return this.#laden;
  }

  oeffne(ansicht) {
    if (this.#codeOffen) return;
    let ziel = ANSICHTEN.has(ansicht) ? ansicht : null;
    if (this.#nutzer) ziel = 'profil';
    else if (!ziel || ziel === 'profil') ziel = 'anmelden';
    this.#zeige(ziel);
  }

  /** Bleibt offen, solange ein neuer Wiederherstellungscode noch nicht als gesichert bestätigt ist. */
  schliesse() {
    if (!this.#codeOffen && this.#dialog.open) this.#dialog.close();
  }

  /** -> true, wenn abgemeldet. Ohne Verbindung bleibt die Anmeldung bestehen. */
  async abmelden() {
    try {
      await frage('abmelden', {});
    } catch {
      return false;
    }
    this.#setze(null);
    return true;
  }

  #setze(nutzer) {
    this.#stand += 1;
    const neu = nutzer ? Object.freeze({ name: String(nutzer.name) }) : null;
    if (neu?.name === this.#nutzer?.name) return;
    this.#nutzer = neu;
    this.dispatchEvent(new CustomEvent('aenderung', { detail: { nutzer: neu } }));
  }

  #leere() {
    this.#aufraeumen?.();
    this.#aufraeumen = null;
    this.#ansicht = null;
    this.#inhalt.replaceChildren(); // Passwörter und Code nicht im Dokument liegen lassen
  }

  #zeige(ansicht, daten) {
    this.#leere();
    this.#ansicht = ansicht;
    const { titel, zurueck = null, inhalt, fokus } = this[`_${ansicht}`](daten);
    this.#titel.textContent = titel;
    this.#zurueck.hidden = !zurueck;
    this.#zurueck.onclick = zurueck ? () => this.#zeige(zurueck) : null;
    this.#zu.hidden = this.#codeOffen;
    this.#inhalt.replaceChildren(...inhalt.filter(Boolean));
    if (!this.#dialog.open) this.#dialog.showModal();
    this.#inhalt.scrollTop = 0;
    // Bei Touch nicht ins Feld springen: Die Bildschirmtastatur würde sofort alles verdecken.
    if (fokus && matchMedia('(pointer: fine)').matches) fokus.focus();
    else this.#titel.focus();
  }

  /**
   * Echtes <form>. sende(werte) läuft höchstens einmal zugleich; Fehler erscheinen am passenden Feld
   * oder als Meldung über dem Knopf.
   */
  #formular({ felder, vorher = [], knopfText, ernst = false, sende }) {
    const meldung = el('p', { class: 'konto-meldung', role: 'alert' });
    meldung.hidden = true;
    const los = el('button', { type: 'submit', class: `konto-knopf ${ernst ? 'konto-knopf-ernst' : 'konto-knopf-haupt'}` }, knopfText);
    // method="post": Sollte das Skript ausfallen, darf nie ein Passwort in der Adresszeile landen.
    const form = el('form', { class: 'konto-form', method: 'post', novalidate: true }, ...vorher, ...felder.map((f) => f.el), meldung, los);
    const melde = (text) => { meldung.hidden = !text; meldung.textContent = text; };
    let laeuft = false;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (laeuft) return;
      melde('');
      const maengel = felder.filter((f) => {
        const laenge = Array.from(f.wert.normalize('NFKC')).length;
        const mindestens = Number(f.eingabe.getAttribute('minlength')) || 0;
        if (!f.wert.trim()) f.zeige('Bitte ausfüllen.', 'fehler');
        else if (laenge < mindestens) f.zeige(`Mindestens ${mindestens} Zeichen, bisher ${laenge}.`, 'fehler');
        else return false;
        return true;
      });
      if (maengel.length) {
        maengel[0].eingabe.focus();
        return;
      }
      laeuft = true;
      los.setAttribute('aria-disabled', 'true');
      los.textContent = 'Einen Moment …';
      try {
        await sende(Object.fromEntries(felder.map((f) => [f.name, f.wert])));
      } catch (f) {
        if (!(f instanceof KontoFehler)) {
          console.error('Konto:', f);
          melde('Das hat nicht geklappt. Bitte noch einmal versuchen.');
        } else if (f.code === 'nicht-angemeldet') {
          this.#setze(null);
          if (this.#ansicht) this.#zeige('anmelden', { hinweis: f.message });
        } else {
          const ziel = felder.find((x) => x.name === f.feld);
          if (ziel) {
            ziel.zeige(f.message, 'fehler');
            ziel.eingabe.focus();
          } else {
            melde(f.message);
          }
        }
      } finally {
        laeuft = false;
        los.removeAttribute('aria-disabled');
        los.textContent = knopfText;
      }
    });
    return { form, melde };
  }

  // ---- Ansichten: geben { titel, zurueck?, inhalt, fokus? } zurück

  _anmelden({ hinweis = '', name = '' } = {}) {
    const n = nameFeld();
    n.eingabe.value = name;
    const p = passwortFeld();
    const { form } = this.#formular({
      felder: [n, p],
      vorher: hinweis ? [el('p', { class: 'konto-info', role: 'status' }, hinweis)] : [],
      knopfText: 'Anmelden',
      sende: async (werte) => {
        const { nutzer } = await frage('anmelden', werte);
        this.#setze(nutzer);
        this.schliesse();
      },
    });
    return {
      titel: 'Anmelden',
      fokus: name ? p.eingabe : n.eingabe,
      inhalt: [form, el('div', { class: 'konto-neben' },
        knopf('Neues Konto anlegen', () => this.#zeige('registrieren')),
        knopf('Passwort vergessen?', () => this.#zeige('zuruecksetzen', { name: n.wert }), 'konto-knopf-text'))],
    };
  }

  _registrieren() {
    const hinweis = '3 bis 20 Zeichen, für alle sichtbar.';
    const n = nameFeld({ hinweis });
    const p = neuesPasswortFeld();

    let uhr = 0;
    let abbruch = null;
    const pruefe = async () => {
      abbruch?.abort();
      abbruch = new AbortController();
      const { signal } = abbruch;
      const gefragt = n.wert.trim();
      if (!gefragt) return;
      try {
        const { frei, text } = await frage('name-pruefen', { name: gefragt }, signal);
        if (signal.aborted) return;
        if (frei) n.zeige('Dieser Name ist frei.', 'gut');
        else n.zeige(text, 'fehler');
      } catch {
        // Nur ein Vorabhinweis; beim Absenden prüft der Server verbindlich.
      }
    };
    n.eingabe.addEventListener('input', () => {
      clearTimeout(uhr);
      abbruch?.abort();
      n.zeige(hinweis);
      if (Array.from(n.wert.trim()).length >= 3) uhr = setTimeout(pruefe, 400);
    });
    this.#aufraeumen = () => { clearTimeout(uhr); abbruch?.abort(); };

    const { form } = this.#formular({
      felder: [n, p],
      knopfText: 'Konto anlegen',
      sende: async (werte) => {
        clearTimeout(uhr);
        abbruch?.abort();
        const { nutzer, code } = await frage('registrieren', werte);
        this.#zeigeCode({ code, name: nutzer.name, anlass: 'neu' });
        this.#setze(nutzer);
      },
    });
    return {
      titel: 'Neues Konto', zurueck: 'anmelden', fokus: n.eingabe,
      inhalt: [form, el('p', { class: 'konto-klein' }, 'Gespeichert werden nur dein Name, unumkehrbare Prüfwerte von Passwort und Code sowie deine Anmeldungen.')],
    };
  }

  _zuruecksetzen({ name = '' } = {}) {
    const n = nameFeld();
    n.eingabe.value = name;
    const c = feld({
      name: 'code', titel: 'Wiederherstellungscode', type: 'text', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false',
      maxlength: '80', class: 'konto-eingabe konto-eingabe-code', placeholder: 'XXXX-XXXX-XXXX-…', hinweis: '24 Zeichen. Striche und Großschreibung sind egal.',
    });
    const p = neuesPasswortFeld({ name: 'neu', titel: 'Neues Passwort' });
    const { form } = this.#formular({
      felder: [n, c, p],
      vorher: [el('p', { class: 'konto-text' }, 'Mit dem Code, den du beim Anlegen des Kontos gesichert hast, setzt du ein neues Passwort. Alle anderen Geräte werden abgemeldet.')],
      knopfText: 'Neues Passwort setzen',
      sende: async (werte) => {
        const { nutzer, code } = await frage('zuruecksetzen', werte);
        this.#zeigeCode({ code, name: nutzer?.name ?? werte.name, anlass: 'zurueckgesetzt' });
        this.#setze(nutzer);
      },
    });
    return {
      titel: 'Passwort vergessen', zurueck: 'anmelden', fokus: name ? c.eingabe : n.eingabe,
      inhalt: [form, el('p', { class: 'konto-klein' }, 'Ohne Passwort und ohne Code lässt sich ein Konto nicht wiederherstellen. Vielleicht bist du noch auf einem anderen Gerät angemeldet, oder dein Browser hat das Passwort gespeichert.')],
    };
  }

  #zeigeCode(daten) {
    this.#codeOffen = true;
    this.#zeige('code', daten);
  }

  _code({ code, name, anlass }) {
    const meldung = el('p', { class: 'konto-hinweis', role: 'status' });
    const einleitung = {
      neu: 'Dein Konto ist angelegt. Sichere jetzt diesen Code. Er wird nur dieses eine Mal angezeigt.',
      zurueckgesetzt: 'Dein neues Passwort gilt. Der alte Code ist verbraucht, sichere jetzt den neuen. Er wird nur dieses eine Mal angezeigt.',
      erneuert: 'Der alte Code ist ab sofort ungültig. Sichere jetzt den neuen. Er wird nur dieses eine Mal angezeigt.',
    }[anlass];
    const kasten = el('p', { class: 'konto-code', 'aria-label': `Wiederherstellungscode: ${Array.from(code).join(' ')}`, role: 'img' },
      ...code.split('-').map((teil) => el('span', {}, teil)));
    const haken = el('input', { type: 'checkbox', id: neueId('gesichert') });
    const weiter = el('button', { type: 'button', class: 'konto-knopf konto-knopf-haupt', disabled: true }, 'Weiter');
    haken.addEventListener('change', () => { weiter.disabled = !haken.checked; });
    weiter.addEventListener('click', () => {
      this.#codeOffen = false;
      if (anlass === 'erneuert') this.#zeige('profil');
      else if (this.#nutzer) this.schliesse();
      else this.#zeige('anmelden', { name });
    });
    const datei = [
      'Schach am Kamin: Wiederherstellungscode', '', `Name: ${name}`, `Code: ${code}`, `Adresse: ${location.origin}`, `Erstellt: ${new Date().toLocaleDateString('de-DE')}`, '',
      'Mit Name und Code lässt sich ein neues Passwort setzen (Anmelden, dann "Passwort vergessen?").',
      'Wer diesen Code kennt, kann dein Konto übernehmen. Bewahre ihn sicher auf.', '',
    ].join('\r\n');
    return {
      titel: 'Wiederherstellungscode',
      inhalt: [
        el('p', { class: 'konto-text' }, einleitung),
        kasten,
        el('div', { class: 'konto-paar' },
          knopf('Kopieren', async () => {
            const ok = await kopiere(code, this.#inhalt);
            meldung.dataset.stand = ok ? 'gut' : 'fehler';
            meldung.textContent = ok ? 'Kopiert. Füge ihn an einem sicheren Ort ein.' : 'Kopieren ging nicht. Speichere den Code als Datei oder schreibe ihn ab.';
          }),
          knopf('Als Textdatei', () => {
            speichereDatei('schach-wiederherstellungscode.txt', datei, 'text/plain;charset=utf-8');
            meldung.dataset.stand = '';
            meldung.textContent = 'Prüfe, ob die Datei in deinen Downloads liegt.';
          })),
        meldung,
        el('p', { class: 'konto-warnung' }, 'Verlierst du Passwort und Code, ist das Konto für immer verloren. Niemand kann es wiederherstellen.'),
        el('label', { class: 'konto-haken', for: haken.id }, haken, el('span', {}, 'Ich habe den Code gesichert')),
        weiter,
      ],
    };
  }

  _profil({ hinweis = '' } = {}) {
    const meldung = el('p', { class: 'konto-info', role: 'status' }, hinweis);
    meldung.hidden = !hinweis;
    const melde = (text, ernst) => {
      meldung.hidden = false;
      meldung.className = ernst ? 'konto-meldung' : 'konto-info';
      meldung.textContent = text;
    };
    const versuche = (tun) => async (e) => {
      const taste = e.currentTarget;
      taste.disabled = true;
      try {
        await tun();
      } catch (f) {
        if (f.code === 'nicht-angemeldet') {
          this.#setze(null);
          this.#zeige('anmelden', { hinweis: f.message });
        } else {
          melde(f instanceof KontoFehler ? f.message : 'Das hat nicht geklappt. Bitte noch einmal versuchen.', true);
        }
      } finally {
        taste.disabled = false;
      }
    };
    const zeile = (text, klick, klasse = '') => el('li', {}, el('button', { type: 'button', class: `konto-zeile ${klasse}`.trim(), klick }, text));
    return {
      titel: this.#nutzer.name,
      inhalt: [
        meldung,
        el('ul', { class: 'konto-liste' },
          zeile('Passwort ändern', () => this.#zeige('passwort')),
          zeile('Neuer Wiederherstellungscode', () => this.#zeige('erneuern')),
          zeile('Meine Daten herunterladen', versuche(async () => {
            speichereDatei('schach-konto.json', JSON.stringify(await frage('daten'), null, 2), 'application/json');
            melde('Prüfe, ob die Datei in deinen Downloads liegt.');
          })),
          zeile('Überall abmelden', versuche(async () => {
            await frage('ueberall-abmelden', {});
            this.#setze(null);
            this.#zeige('anmelden', { hinweis: 'Du bist auf allen Geräten abgemeldet.' });
          })),
          zeile('Konto löschen', () => this.#zeige('loeschen'), 'konto-zeile-ernst')),
        knopf('Abmelden', versuche(async () => {
          await frage('abmelden', {});
          this.#setze(null);
          this.schliesse();
        })),
      ],
    };
  }

  _passwort() {
    const alt = passwortFeld({ titel: 'Bisheriges Passwort' });
    const neu = neuesPasswortFeld({ name: 'neu', titel: 'Neues Passwort' });
    const { form } = this.#formular({
      felder: [alt, neu],
      vorher: [stillerName(this.#nutzer.name)],
      knopfText: 'Passwort ändern',
      sende: async (werte) => {
        await frage('passwort', werte);
        this.#zeige('profil', { hinweis: 'Dein Passwort ist geändert. Alle anderen Geräte sind abgemeldet.' });
      },
    });
    return { titel: 'Passwort ändern', zurueck: 'profil', fokus: alt.eingabe, inhalt: [form] };
  }

  _erneuern() {
    const p = passwortFeld();
    const { form } = this.#formular({
      felder: [p],
      vorher: [stillerName(this.#nutzer.name), el('p', { class: 'konto-text' }, 'Du bekommst einen neuen Code, falls der alte verloren ging oder jemand ihn gesehen hat. Der alte wird dabei ungültig.')],
      knopfText: 'Neuen Code erzeugen',
      sende: async (werte) => {
        const { code } = await frage('code-neu', werte);
        this.#zeigeCode({ code, name: this.#nutzer.name, anlass: 'erneuert' });
      },
    });
    return { titel: 'Neuer Code', zurueck: 'profil', fokus: p.eingabe, inhalt: [form] };
  }

  _loeschen() {
    const p = passwortFeld();
    const { form } = this.#formular({
      felder: [p],
      ernst: true,
      vorher: [stillerName(this.#nutzer.name), el('p', { class: 'konto-text' }, 'Das Konto und alle Anmeldungen werden endgültig gelöscht. Der Name wird wieder frei. Das lässt sich nicht rückgängig machen.')],
      knopfText: 'Konto endgültig löschen',
      sende: async (werte) => {
        await frage('loeschen', werte);
        this.#setze(null);
        this.#zeige('anmelden', { hinweis: 'Dein Konto ist gelöscht.' });
      },
    });
    return { titel: 'Konto löschen', zurueck: 'profil', fokus: p.eingabe, inhalt: [form] };
  }
}
