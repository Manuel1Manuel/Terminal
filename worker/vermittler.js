// Schnellpartien: ein Objekt je Zeitkontrolle. Wartende leben nur in ihren WebSockets (Hibernation),
// es wird nichts gespeichert.
import { DurableObject } from 'cloudflare:workers';
import { Drossel, kontoAus, leseNachricht, muenzwurf, neuerCode, pruefeZeit, schliesse, sende, spielerAngabe } from './helfer.js';

const FRISCH_MS = 75_000; // länger ohne Ping gilt eine Verbindung als tot (z. B. eingefrorener iPad-Tab)
const MAX_WARTENDE = 500;

export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.drosseln = new WeakMap();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    const base = url.searchParams.get('base');
    const zeit = base === null ? null : pruefeZeit({ baseMs: Number(base), incMs: Number(url.searchParams.get('inc') ?? 0) });
    if (zeit === undefined) return new Response(null, { status: 400 });
    if (this.ctx.getWebSockets().length >= MAX_WARTENDE) return new Response(null, { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ zustand: 'neu', zeit, konto: kontoAus(request), seit: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, roh) {
    let drossel = this.drosseln.get(ws);
    if (!drossel) this.drosseln.set(ws, (drossel = new Drossel(10, 1)));
    if (!drossel.nimm()) return schliesse(ws, 4429, 'zu viele Nachrichten');
    const n = leseNachricht(roh, 1024);
    const a = ws.deserializeAttachment();
    if (!n || n.t !== 'hallo' || a?.zustand !== 'neu') {
      sende(ws, { t: 'fehler', code: 'ungueltig', text: 'Nachricht nicht verstanden.' });
      return;
    }
    ws.serializeAttachment({ ...a, zustand: 'wartet', spieler: spielerAngabe(a.konto, n.name), seit: Date.now() });
    await this.paare();
  }

  wartende(ohne) {
    const jetzt = Date.now();
    const liste = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === ohne || ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment();
      if (a?.zustand !== 'wartet') continue;
      const ping = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      if (jetzt - Math.max(ping, a.seit) > FRISCH_MS) schliesse(ws, 4408, 'keine Antwort');
      else liste.push({ ws, a });
    }
    return liste.sort((x, y) => x.a.seit - y.a.seit);
  }

  async paare() {
    let liste = this.wartende();
    while (liste.length >= 2) {
      const paar = liste.slice(0, 2);
      // Vor dem ersten await markieren: während des Wartens können weitere Nachrichten eintreffen.
      for (const { ws, a } of paar) ws.serializeAttachment({ ...a, zustand: 'gepaart' });
      const partie = await this.legePartieAn(paar);
      paar.forEach(({ ws }, i) => {
        if (!partie) {
          sende(ws, { t: 'fehler', code: 'intern', text: 'Partie konnte nicht erstellt werden.' });
          schliesse(ws, 1011, 'Fehler');
          return;
        }
        // Ist einer inzwischen weg, bricht der Raum die Partie nach kurzer Frist von selbst ab.
        sende(ws, { t: 'gepaart', code: partie.code, token: partie.tokens[i], farbe: partie.weissIdx === i ? 'w' : 'b' });
        schliesse(ws, 1000, 'gepaart');
      });
      liste = this.wartende();
    }
    this.meldeAnzahl(liste);
  }

  async legePartieAn(paar) {
    const weissIdx = muenzwurf();
    for (let versuch = 0; versuch < 6; versuch++) {
      const code = neuerCode();
      try {
        const raum = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code));
        const tokens = await raum.anlegen({ code, zeit: paar[0].a.zeit, schnell: true, weissIdx, spieler: paar.map((p) => p.a.spieler) });
        if (tokens) return { code, tokens, weissIdx };
      } catch (e) {
        console.error('Raum anlegen fehlgeschlagen', e?.message);
      }
    }
    return null;
  }

  meldeAnzahl(liste) {
    for (const { ws } of liste) sende(ws, { t: 'warte', anzahl: liste.length });
  }

  async webSocketClose(ws) {
    schliesse(ws, 1000, '');
    this.meldeAnzahl(this.wartende(ws));
  }

  async webSocketError(ws) {
    this.meldeAnzahl(this.wartende(ws));
  }
}
