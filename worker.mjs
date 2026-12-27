// CivicPulse — Verifiable Public-Interest Telemetry Worker
// Aggregates live Open-Meteo Air Quality, NWS Weather Alerts, and USGS Earthquakes
// with SHA-256 delivery receipts and an RSS 2.0 feed for ordinary humans & journalists.

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildRssFeed({ state, alerts, quakes, generatedAt }) {
  const items = [];
  for (const a of alerts.slice(0, 10)) {
    items.push(`    <item>
      <title>${escapeXml(`[NWS ${a.severity || "Alert"}] ${a.event}: ${a.areaDesc || state}`)}</title>
      <link>${escapeXml(a.uri || "https://alerts.weather.gov")}</link>
      <guid isPermaLink="false">${escapeXml(a.id || `${a.event}-${a.sent}`)}</guid>
      <pubDate>${new Date(a.sent || generatedAt).toUTCString()}</pubDate>
      <description>${escapeXml(a.headline || a.description || "Active NWS Weather Alert")}</description>
    </item>`);
  }
  for (const q of quakes.slice(0, 10)) {
    items.push(`    <item>
      <title>${escapeXml(`[USGS M${q.mag}] ${q.place}`)}</title>
      <link>${escapeXml(q.url || "https://earthquake.usgs.gov")}</link>
      <guid isPermaLink="false">${escapeXml(q.id || `${q.time}-${q.place}`)}</guid>
      <pubDate>${new Date(q.time || generatedAt).toUTCString()}</pubDate>
      <description>${escapeXml(`Magnitude ${q.mag} earthquake at ${q.place} (depth ${q.depthKm} km)`)}</description>
    </item>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>CivicPulse Live Hazard &amp; Weather Feed (${escapeXml(state)})</title>
    <link>https://themoonlightlabs.github.io/civicpulse/</link>
    <description>Verifiable public-interest telemetry from NWS Weather Alerts and USGS Earthquakes.</description>
    <lastBuildDate>${new Date(generatedAt).toUTCString()}</lastBuildDate>
${items.join("\n")}
  </channel>
</rss>`;
}

export function computeGridStress({ tempC, windKmh, solarWm2 }) {
  const reasons = [];
  if (typeof tempC === "number") {
    if (tempC >= 35) reasons.push(`Extreme heat (${tempC}°C)`);
    else if (tempC <= 0) reasons.push(`Freeze risk (${tempC}°C)`);
  }
  if (typeof windKmh === "number" && windKmh >= 50) {
    reasons.push(`High wind (${windKmh} km/h)`);
  }
  const level = reasons.length >= 2 ? "HIGH" : reasons.length === 1 ? "MODERATE" : "LOW";
  return {
    level,
    reasons,
    renewablePotential: typeof solarWm2 === "number" && solarWm2 >= 400 ? "HIGH_SOLAR" : typeof windKmh === "number" && windKmh >= 20 ? "HIGH_WIND" : "MODERATE",
  };
}

export function normalizeCoords(latStr, lonStr, stateStr) {
  const latParsed = latStr !== null && latStr !== undefined && String(latStr).trim() !== "" ? Number(latStr) : NaN;
  const lonParsed = lonStr !== null && lonStr !== undefined && String(lonStr).trim() !== "" ? Number(lonStr) : NaN;
  const lat = Number.isFinite(latParsed) ? Math.max(-90, Math.min(90, latParsed)) : 37.7749;
  const lon = Number.isFinite(lonParsed) ? Math.max(-180, Math.min(180, lonParsed)) : -122.4194;
  const state = /^[A-Za-z]{2}$/.test(String(stateStr || "").trim())
    ? String(stateStr).trim().toUpperCase()
    : "CA";
  return { lat, lon, state };
}

async function safeJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchCivicData({ lat, lon, state }) {
  const airUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5,pm10,ozone`;
  const nwsUrl = `https://api.weather.gov/alerts/active?area=${state}`;
  const usgsUrl = `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson`;

  const [airRes, nwsRes, usgsRes] = await Promise.allSettled([
    fetch(airUrl, { headers: { "User-Agent": "CivicPulse/0.1 (public-interest-telemetry)" } }),
    fetch(nwsUrl, { headers: { "User-Agent": "CivicPulse/0.1 (public-interest-telemetry)", Accept: "application/geo+json" } }),
    fetch(usgsUrl, { headers: { "User-Agent": "CivicPulse/0.1 (public-interest-telemetry)" } }),
  ]);

  let airQuality = null;
  if (airRes.status === "fulfilled" && airRes.value.ok) {
    const data = await safeJson(airRes.value);
    airQuality = data?.current || null;
  }

  let alerts = [];
  if (nwsRes.status === "fulfilled" && nwsRes.value.ok) {
    const data = await safeJson(nwsRes.value);
    alerts = (data?.features || []).slice(0, 15).map((f) => ({
      id: f.id,
      event: f.properties?.event,
      severity: f.properties?.severity,
      urgency: f.properties?.urgency,
      headline: f.properties?.headline,
      areaDesc: f.properties?.areaDesc,
      sent: f.properties?.sent,
      uri: f.properties?.["@id"] || "https://alerts.weather.gov",
    }));
  }

  let quakes = [];
  if (usgsRes.status === "fulfilled" && usgsRes.value.ok) {
    const data = await safeJson(usgsRes.value);
    quakes = (data?.features || []).slice(0, 15).map((f) => ({
      id: f.id,
      mag: f.properties?.mag,
      place: f.properties?.place,
      time: f.properties?.time,
      url: f.properties?.url,
      depthKm: f.geometry?.coordinates?.[2] ?? null,
    }));
  }

  return { airQuality, alerts, quakes };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json(
        {
          ok: true,
          service: "civicpulse",
          version: "0.1.0",
          sources: ["open-meteo-air-quality", "nws-alerts", "usgs-earthquakes"],
        },
        { headers: CORS_HEADERS }
      );
    }

    const { lat, lon, state } = normalizeCoords(
      url.searchParams.get("lat"),
      url.searchParams.get("lon"),
      url.searchParams.get("state")
    );

    if (url.pathname === "/feed.xml") {
      const { alerts, quakes } = await fetchCivicData({ lat, lon, state });
      const generatedAt = new Date().toISOString();
      const xml = buildRssFeed({ state, alerts, quakes, generatedAt });
      return new Response(xml, {
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/rss+xml; charset=utf-8",
          "Cache-Control": "public, max-age=120",
        },
      });
    }

    if (url.pathname === "/api/v1/pulse" || url.pathname === "/") {
      const { airQuality, alerts, quakes } = await fetchCivicData({ lat, lon, state });
      const fetchedAt = new Date().toISOString();
      const payload = {
        query: { lat, lon, state },
        fetchedAt,
        airQuality,
        alertsCount: alerts.length,
        alerts,
        quakesCount: quakes.length,
        quakes,
      };
      const payloadSha256 = await sha256Hex(JSON.stringify(payload));
      return Response.json(
        {
          ...payload,
          deliveryReceipt: {
            ok: true,
            payloadSha256,
            fetchedAt,
            sources: ["open-meteo.com", "api.weather.gov", "earthquake.usgs.gov"],
          },
        },
        {
          headers: {
            ...CORS_HEADERS,
            "X-Delivery-Receipt-Sha256": payloadSha256,
            "Cache-Control": "public, max-age=60",
          },
        }
      );
    }

    return Response.json({ ok: false, error: "Not found" }, { status: 404, headers: CORS_HEADERS });
  },
};
