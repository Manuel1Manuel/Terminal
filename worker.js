export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/info") {
      const cf = request.cf || {};
      const data = {
        ip: request.headers.get("cf-connecting-ip"),
        userAgent: request.headers.get("user-agent"),
        acceptLanguage: request.headers.get("accept-language"),
        httpProtocol: cf.httpProtocol,
        tlsVersion: cf.tlsVersion,
        cf: {
          country: cf.country,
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
        }
      };

      return Response.json(data, {
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }

    return env.ASSETS.fetch(request);
  }
};