const SESSION_COOKIE = "terminal_admin_session";
const SESSION_SECONDS = 60 * 60 * 8;

function json(data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra
    }
  });
}

function constantTimeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  const length = Math.max(x.length, y.length);
  for (let i = 0; i < length; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}

async function createSession(secret) {
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    nonce: crypto.randomUUID()
  })));
  return payload + "." + await sign(payload, secret);
}

async function validSession(request, secret) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.split(";").map(v => v.trim()).find(v => v.startsWith(SESSION_COOKIE + "="));
  if (!match) return false;
  const token = match.slice(SESSION_COOKIE.length + 1);
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  if (!constantTimeEqual(parts[1], await sign(parts[0], secret))) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(parts[0])));
    return Number.isInteger(payload.exp) && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

function cookie(value, maxAge) {
  return SESSION_COOKIE + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}

async function collect(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST" });
  if (!env.DB) return json({ ok: false, error: "Datenbank ist noch nicht eingerichtet." }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Ungültige JSON-Daten." }, 400);
  }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  if (!visitorId) return json({ ok: false, error: "Ungültige Besucherkennung." }, 400);
  if (body.analyticsConsent !== true) return json({ ok: false, error: "Keine Statistik-Einwilligung." }, 403);
  const ipConsent = body.ipConsent === true;
  const locationConsent = body.locationConsent === true;
  const now = new Date().toISOString();
  const cf = request.cf || {};
  const ip = ipConsent ? request.headers.get("CF-Connecting-IP") : null;
  const location = locationConsent ? JSON.stringify({
    country: cf.country || null,
    region: cf.region || null,
    city: cf.city || null,
    postalCode: cf.postalCode || null,
    timezone: cf.timezone || null,
    latitude: cf.latitude || null,
    longitude: cf.longitude || null,
    asn: cf.asn || null,
    asOrganization: cf.asOrganization || null
  }) : null;
  try {
    await env.DB.prepare(`
      INSERT INTO visitors (
        visitor_id, first_seen, last_seen, visit_count, analytics_consent,
        ip_location_consent, ip_consent, location_consent, ip_address, location_json
      ) VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, ?)
      ON CONFLICT(visitor_id) DO UPDATE SET
        last_seen = excluded.last_seen,
        visit_count = visitors.visit_count + 1,
        analytics_consent = 1,
        ip_location_consent = CASE WHEN excluded.ip_consent = 1 OR excluded.location_consent = 1 THEN 1 ELSE 0 END,
        ip_consent = excluded.ip_consent,
        location_consent = excluded.location_consent,
        ip_address = CASE WHEN excluded.ip_consent = 1 THEN excluded.ip_address ELSE NULL END,
        location_json = CASE WHEN excluded.location_consent = 1 THEN excluded.location_json ELSE NULL END
    `).bind(visitorId, now, now, (ipConsent || locationConsent) ? 1 : 0, ipConsent ? 1 : 0, locationConsent ? 1 : 0, ip, location).run();
    await env.DB.prepare("INSERT INTO visitor_events (visitor_id, visited_at) VALUES (?, ?)").bind(visitorId, now).run();
    const row = await env.DB.prepare("SELECT visit_count FROM visitors WHERE visitor_id = ?").bind(visitorId).first();
    return json({ ok: true, visitCount: row?.visit_count ?? 1 });
  } catch {
    return json({ ok: false, error: "Speichern fehlgeschlagen." }, 500);
  }
}


async function presence(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST" });
  if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
  if (!env.DB) return json({ ok: false, error: "Datenbank ist nicht eingerichtet." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Ungültige Anfrage." }, 400); }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  if (!visitorId || body.presenceConsent !== true || typeof body.active !== "boolean") return json({ ok: false, error: "Ungültige Aktivitätsmeldung." }, 400);
  const exists = await env.DB.prepare("SELECT visitor_id FROM visitors WHERE visitor_id = ? AND analytics_consent = 1").bind(visitorId).first();
  if (!exists) return json({ ok: false, error: "Besucher nicht gefunden." }, 404);
  const now = new Date().toISOString();
  try {
    const latest = await env.DB.prepare("SELECT status, changed_at FROM visitor_presence_events WHERE visitor_id = ? ORDER BY changed_at DESC LIMIT 1").bind(visitorId).first();
    const status = body.active ? 1 : 0;
    const age = latest ? Date.now() - new Date(latest.changed_at).getTime() : Infinity;
    if (!latest || latest.status !== status || (status === 1 && age >= 30000)) {
      await env.DB.prepare("INSERT INTO visitor_presence_events (visitor_id, status, changed_at) VALUES (?, ?, ?)").bind(visitorId, status, now).run();
    }
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: "Aktivität konnte nicht gespeichert werden." }, 500);
  }
}

async function withdrawPresence(request, env) {
  if (request.method !== "POST" || !sameOrigin(request)) return json({ ok: false, error: "Ungültige Anfrage." }, 403);
  if (!env.DB) return json({ ok: false, error: "Datenbank ist nicht eingerichtet." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Ungültige Anfrage." }, 400); }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  if (!visitorId) return json({ ok: false, error: "Ungültige Besucherkennung." }, 400);
  try {
    await env.DB.prepare("DELETE FROM visitor_presence_events WHERE visitor_id = ?").bind(visitorId).run();
    return json({ ok: true });
  } catch { return json({ ok: false, error: "Aktivitätsverlauf konnte nicht gelöscht werden." }, 500); }
}

async function withdraw(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST" });
  if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
  if (!env.DB) return json({ ok: false, error: "Datenbank ist nicht eingerichtet." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Ungültige Anfrage." }, 400); }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  if (!visitorId) return json({ ok: false, error: "Ungültige Besucherkennung." }, 400);
  try {
    await env.DB.prepare("DELETE FROM visitor_presence_events WHERE visitor_id = ?").bind(visitorId).run();
    await env.DB.prepare("DELETE FROM visitor_events WHERE visitor_id = ?").bind(visitorId).run();
    await env.DB.prepare("DELETE FROM visitors WHERE visitor_id = ?").bind(visitorId).run();
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: "Löschen fehlgeschlagen." }, 500);
  }
}

async function adminLogin(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST" });
  if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
  if (!env.ADMIN_CODE || !env.DB) return json({ ok: false, error: "Admin-Code oder Datenbank ist nicht eingerichtet." }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Ungültige Anfrage." }, 400);
  }
  if (!constantTimeEqual(body.code || "", env.ADMIN_CODE)) {
    return json({ ok: false, error: "Zugangscode falsch." }, 401);
  }
  const token = await createSession(env.ADMIN_CODE);
  return json({ ok: true }, 200, {
    "Set-Cookie": cookie(token, SESSION_SECONDS)
  });
}

async function adminUpdateVisitor(request, env) {
  if (request.method !== "POST" || !sameOrigin(request)) return json({ ok: false, error: "Ungültige Anfrage." }, 403);
  if (!env.DB || !env.ADMIN_CODE) return json({ ok: false, error: "Admin-System ist nicht eingerichtet." }, 503);
  if (!(await validSession(request, env.ADMIN_CODE))) return json({ ok: false, error: "Nicht angemeldet." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Ungültige Anfrage." }, 400); }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  const adminNote = typeof body.adminNote === "string" ? body.adminNote.trim().slice(0, 2000) : "";
  const displayNote = typeof body.displayNote === "string" ? body.displayNote.trim().slice(0, 500) : "";
  const customNumber = body.customNumber === null || body.customNumber === "" ? null : Number(body.customNumber);
  if (!visitorId || (customNumber !== null && (!Number.isFinite(customNumber) || Math.abs(customNumber) > 1000000000))) return json({ ok: false, error: "Ungültige Eingaben." }, 400);
  try {
    const result = await env.DB.prepare("UPDATE visitors SET admin_note = ?, display_note = ?, custom_number = ? WHERE visitor_id = ?").bind(adminNote, displayNote, customNumber, visitorId).run();
    if (!result.meta?.changes) return json({ ok: false, error: "Besucher nicht gefunden." }, 404);
    return json({ ok: true });
  } catch { return json({ ok: false, error: "Änderungen konnten nicht gespeichert werden." }, 500); }
}

async function customerNote(request, env) {
  if (request.method !== "POST" || !sameOrigin(request)) return json({ ok: false, error: "Ungültige Anfrage." }, 403);
  if (!env.DB) return json({ ok: false, error: "Datenbank ist nicht eingerichtet." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Ungültige Anfrage." }, 400); }
  const visitorId = typeof body.visitorId === "string" && /^[a-f0-9-]{36}$/i.test(body.visitorId) ? body.visitorId : null;
  if (!visitorId) return json({ ok: false, error: "Ungültige Besucherkennung." }, 400);
  try {
    const row = await env.DB.prepare("SELECT display_note FROM visitors WHERE visitor_id = ? AND analytics_consent = 1").bind(visitorId).first();
    return json({ ok: true, displayNote: row?.display_note || "" });
  } catch { return json({ ok: false, error: "Nachricht konnte nicht geladen werden." }, 500); }
}

async function adminData(request, env) {
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET" });
  if (!env.DB || !env.ADMIN_CODE) return json({ ok: false, error: "Admin-System ist nicht eingerichtet." }, 503);
  if (!(await validSession(request, env.ADMIN_CODE))) return json({ ok: false, error: "Nicht angemeldet." }, 401);
  try {
    const result = await env.DB.prepare(`
      SELECT visitor_id, first_seen, last_seen, visit_count, ip_address, ip_consent,
             location_json, location_consent, admin_note, display_note, custom_number
      FROM visitors
      ORDER BY last_seen DESC
      LIMIT 500
    `).all();
    const events = await env.DB.prepare(`
      SELECT visitor_id, visited_at
      FROM visitor_events
      ORDER BY visited_at DESC
      LIMIT 10000
    `).all();
    const presenceEvents = await env.DB.prepare(`
      SELECT visitor_id, status, changed_at
      FROM visitor_presence_events
      ORDER BY changed_at DESC
      LIMIT 20000
    `).all();
    const totals = await env.DB.prepare(`
      SELECT COUNT(*) AS visitors, COALESCE(SUM(visit_count), 0) AS visits
      FROM visitors
    `).first();
    return json({ ok: true, totals, visitors: result.results || [], events: events.results || [], presenceEvents: presenceEvents.results || [] });
  } catch {
    return json({ ok: false, error: "Daten konnten nicht geladen werden." }, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/role") {
      if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET" });
      return json({ ok: true, role: env.ADMIN_CODE && await validSession(request, env.ADMIN_CODE) ? "Admin" : "User" });
    }

    if (url.pathname === "/api/collect") {
      if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
      return collect(request, env);
    }

    if (url.pathname === "/api/withdraw") {
      return withdraw(request, env);
    }

    if (url.pathname === "/api/presence") return presence(request, env);

    if (url.pathname === "/api/presence/withdraw") return withdrawPresence(request, env);

    if (url.pathname === "/api/admin/login") return adminLogin(request, env);

    if (url.pathname === "/api/admin/data") return adminData(request, env);

    if (url.pathname === "/api/admin/update-visitor") return adminUpdateVisitor(request, env);

    if (url.pathname === "/api/customer-note") return customerNote(request, env);

    if (url.pathname === "/api/admin/logout") {
      if (request.method !== "POST" || !sameOrigin(request)) return json({ ok: false, error: "Ungültige Anfrage." }, 403);
      return json({ ok: true }, 200, {
        "Set-Cookie": cookie("", 0)
      });
    }

    if (url.pathname === "/api/info") {
      if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET" });
      const cf = request.cf || {};
      const headers = request.headers;
      const data = {
        ok: true,
        worker: "terminal",
        serverTime: new Date().toISOString(),
        request: { method: request.method, path: url.pathname, scheme: url.protocol.replace(":", ""), host: url.host },
        ip: headers.get("cf-connecting-ip"),
        userAgent: headers.get("user-agent"),
        acceptLanguage: headers.get("accept-language"),
        httpProtocol: cf.httpProtocol,
        tlsVersion: cf.tlsVersion,
        cf: {
          country: cf.country, countryRegion: cf.region, region: cf.region,
          regionCode: cf.regionCode, city: cf.city, postalCode: cf.postalCode,
          timezone: cf.timezone, latitude: cf.latitude, longitude: cf.longitude,
          asn: cf.asn, asOrganization: cf.asOrganization, colo: cf.colo
        },
        received: {
          ip: Boolean(headers.get("cf-connecting-ip")),
          userAgent: Boolean(headers.get("user-agent")),
          acceptLanguage: Boolean(headers.get("accept-language")),
          cloudflareLocation: Boolean(cf.country || cf.city || cf.region),
          cloudflareConnection: Boolean(cf.httpProtocol || cf.tlsVersion)
        }
      };
      return json(data);
    }

    if (!env.ASSETS) return new Response("Static asset binding ASSETS is not configured.", { status: 500 });
    return env.ASSETS.fetch(request);
  }
};
