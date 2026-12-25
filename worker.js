export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/info") {
      if (request.method !== "GET") {
        return Response.json({ ok: false, error: "Method not allowed" }, {
          status: 405,
          headers: { "Allow": "GET", "Cache-Control": "no-store" }
        });
      }

      try {
        const cf = request.cf || {};
        const headers = request.headers;
        const data = {
          ok: true,
          worker: "terminal",
          serverTime: new Date().toISOString(),
          request: {
            method: request.method,
            path: url.pathname,
            scheme: url.protocol.replace(":", ""),
            host: url.host
          },
          ip: headers.get("cf-connecting-ip") || headers.get("CF-Connecting-IP"),
          userAgent: headers.get("user-agent"),
          acceptLanguage: headers.get("accept-language"),
          httpProtocol: cf.httpProtocol,
          tlsVersion: cf.tlsVersion,
          cf: {
            country: cf.country,
            countryRegion: cf.region,
            region: cf.region,
            regionCode: cf.regionCode,
            city: cf.city,
            postalCode: cf.postalCode,
            timezone: cf.timezone,
            latitude: cf.latitude,
            longitude: cf.longitude,
            asn: cf.asn,
            asOrganization: cf.asOrganization,
            colo: cf.colo
          },
          received: {
            ip: Boolean(headers.get("cf-connecting-ip") || headers.get("CF-Connecting-IP")),
            userAgent: Boolean(headers.get("user-agent")),
            acceptLanguage: Boolean(headers.get("accept-language")),
            cloudflareLocation: Boolean(cf.country || cf.city || cf.region),
            cloudflareConnection: Boolean(cf.httpProtocol || cf.tlsVersion)
          }
        };

        return Response.json(data, {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch (error) {
        return Response.json({
          ok: false,
          worker: "terminal",
          error: error instanceof Error ? error.message : String(error)
        }, {
          status: 500,
          headers: { "Cache-Control": "no-store" }
        });
      }
    }

    if (!env.ASSETS) {
      return new Response("Static asset binding ASSETS is not configured.", {
        status: 500,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }

    return env.ASSETS.fetch(request);
  }
};
