import test from "node:test";
import assert from "node:assert/strict";
import { sha256Hex, escapeXml, buildRssFeed, normalizeCoords, computeGridStress } from "../worker.mjs";

test("normalizeCoords clamps invalid coordinates and uppercases state", () => {
  const res = normalizeCoords("999", "-999", "tx");
  assert.equal(res.lat, 90);
  assert.equal(res.lon, -180);
  assert.equal(res.state, "TX");

  const fallback = normalizeCoords("abc", null, "invalid");
  assert.equal(fallback.lat, 37.7749);
  assert.equal(fallback.lon, -122.4194);
  assert.equal(fallback.state, "CA");
});

test("sha256Hex produces deterministic 64-char hex digest", async () => {
  const h1 = await sha256Hex("civicpulse-test");
  const h2 = await sha256Hex("civicpulse-test");
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
});

test("buildRssFeed generates valid escaped RSS 2.0 XML", () => {
  const xml = buildRssFeed({
    state: "CA",
    generatedAt: "2026-01-01T00:00:00.000Z",
    alerts: [
      {
        id: "nws-1",
        event: "Heat & Wind Advisory",
        severity: "Moderate",
        areaDesc: "Bay Area <North>",
        headline: "Stay hydrated & safe",
        sent: "2026-01-01T00:00:00.000Z",
      },
    ],
    quakes: [
      {
        id: "usgs-1",
        mag: 4.2,
        place: "10km NE of San Jose, CA",
        time: 1767225600000,
        depthKm: 8.5,
      },
    ],
  });

  assert.ok(xml.includes('<rss version="2.0">'));
  assert.ok(xml.includes("Heat &amp; Wind Advisory"));
  assert.ok(xml.includes("Bay Area &lt;North&gt;"));
  assert.ok(xml.includes("[USGS M4.2] 10km NE of San Jose, CA"));
});

test("computeGridStress classifies extreme heat, freeze, and wind", () => {
  assert.equal(computeGridStress({ tempC: 22, windKmh: 12, solarWm2: 500 }).level, "LOW");
  assert.equal(computeGridStress({ tempC: 38, windKmh: 10, solarWm2: 700 }).level, "MODERATE");
  assert.equal(computeGridStress({ tempC: -4, windKmh: 55, solarWm2: 50 }).level, "HIGH");
});
