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
  return SESSION_COOKIE + "=" + value + "; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}

function ipHashInput(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}

function isAdminIp(request, env) {
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  if (!ip || !env.ADMIN_IPS) return false;
  const allowed = env.ADMIN_IPS.split(/[\\n,;]+/).map(value => value.trim()).filter(Boolean);
  return allowed.some(value => constantTimeEqual(ip, value));
}

async function hash(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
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
    const row = await env.DB.prepare("SELECT visit_count FROM visitors WHERE visitor_id = ?").bind(visitorId).first();
    return json({ ok: true, visitCount: row?.visit_count ?? 1 });
  } catch {
    return json({ ok: false, error: "Speichern fehlgeschlagen." }, 500);
  }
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
    await env.DB.prepare("DELETE FROM visitors WHERE visitor_id = ?").bind(visitorId).run();
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: "Löschen fehlgeschlagen." }, 500);
  }
}

async function adminLogin(request, env) {
  if (!isAdminIp(request, env)) return json({ ok: false, error: "Dieses Netzwerk ist nicht als Admin-Netzwerk freigegeben." }, 403);
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST" });
  if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
  if (!env.ADMIN_CODE || !env.ADMIN_SESSION_SECRET || !env.DB) return json({ ok: false, error: "Admin-Secrets oder Datenbank sind nicht eingerichtet." }, 503);
  const ipKey = await hash(ipHashInput(request));
  const nowSeconds = Math.floor(Date.now() / 1000);
  const attempt = await env.DB.prepare("SELECT attempts, window_start FROM admin_login_attempts WHERE ip_hash = ?").bind(ipKey).first();
  if (attempt && attempt.window_start > nowSeconds - 900 && attempt.attempts >= 8) {
    return json({ ok: false, error: "Zu viele Versuche. Bitte warte 15 Minuten." }, 429);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Ungültige Anfrage." }, 400);
  }
  if (!constantTimeEqual(body.code || "", env.ADMIN_CODE)) {
    await env.DB.prepare(`
      INSERT INTO admin_login_attempts (ip_hash, attempts, window_start)
      VALUES (?, 1, ?)
      ON CONFLICT(ip_hash) DO UPDATE SET
        attempts = CASE WHEN admin_login_attempts.window_start > excluded.window_start - 900
          THEN admin_login_attempts.attempts + 1 ELSE 1 END,
        window_start = CASE WHEN admin_login_attempts.window_start > excluded.window_start - 900
          THEN admin_login_attempts.window_start ELSE excluded.window_start END
    `).bind(ipKey, nowSeconds).run();
    return json({ ok: false, error: "Zugangscode falsch." }, 401);
  }
  await env.DB.prepare("DELETE FROM admin_login_attempts WHERE ip_hash = ?").bind(ipKey).run();
  const token = await createSession(env.ADMIN_SESSION_SECRET);
  return json({ ok: true }, 200, {
    "Set-Cookie": cookie(token, SESSION_SECONDS)
  });
}

async function adminData(request, env) {
  if (!isAdminIp(request, env)) return json({ ok: false, error: "Dieses Netzwerk ist nicht als Admin-Netzwerk freigegeben." }, 403);
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET" });
  if (!env.DB || !env.ADMIN_SESSION_SECRET) return json({ ok: false, error: "Admin-System ist nicht eingerichtet." }, 503);
  if (!(await validSession(request, env.ADMIN_SESSION_SECRET))) return json({ ok: false, error: "Nicht angemeldet." }, 401);
  try {
    const result = await env.DB.prepare(`
      SELECT visitor_id, first_seen, last_seen, visit_count,
        ip_location_consent, ip_consent, location_consent, ip_address, location_json
      FROM visitors
      ORDER BY last_seen DESC
      LIMIT 500
    `).all();
    const totals = await env.DB.prepare(`
      SELECT COUNT(*) AS visitors, COALESCE(SUM(visit_count), 0) AS visits,
        SUM(CASE WHEN ip_consent = 1 THEN 1 ELSE 0 END) AS ip_consented,
        SUM(CASE WHEN location_consent = 1 THEN 1 ELSE 0 END) AS location_consented
      FROM visitors
    `).first();
    return json({ ok: true, totals, visitors: result.results || [] });
  } catch {
    return json({ ok: false, error: "Daten konnten nicht geladen werden." }, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/role") {
      if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET" });
      return json({ ok: true, role: isAdminIp(request, env) ? "Admin" : "User" });
    }

    if (url.pathname === "/api/collect") {
      if (!sameOrigin(request)) return json({ ok: false, error: "Ungültige Herkunft." }, 403);
      return collect(request, env);
    }

    if (url.pathname === "/api/withdraw") return withdraw(request, env);

    if (url.pathname === "/api/admin/login") return adminLogin(request, env);

    if (url.pathname === "/api/admin/data") return adminData(request, env);

    if (url.pathname === "/api/admin/logout") {
      if (!isAdminIp(request, env)) return json({ ok: false, error: "Dieses Netzwerk ist nicht als Admin-Netzwerk freigegeben." }, 403);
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
