import { normalizeCoords, computeGridStress, sha256Hex } from "./worker.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-PAYMENT, Authorization, X-CivicPulse-Pro-Key",
  "Access-Control-Expose-Headers": "X-Payment-Required, X-Payment-Response",
  "Content-Type": "application/json; charset=utf-8",
};

export const X402_REQUIREMENT = {
  scheme: "exact",
  network: "base",
  asset: "USDC",
  assetAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  decimals: 6,
  priceUsd: "0.002",
  maxAmountRequired: "2000",
  resource: "/v1/batch-civic",
  method: "POST",
  mimeType: "application/json",
  description: "CivicPulse batch multi-location grid-stress & civic telemetry evaluation ($0.002 USDC/call, up to 25 locations)",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { ...CORS_HEADERS, ...extraHeaders },
  });
}

function parsePayment(raw) {
  if (!raw || typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;
  try {
    if (t.startsWith("{")) return JSON.parse(t);
    const norm = t.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(norm + "=".repeat((4 - (norm.length % 4)) % 4)));
  } catch {
    return null;
  }
}

function verifyPayment(request, env) {
  const proKey = request.headers.get("X-CivicPulse-Pro-Key")?.trim();
  if (proKey && env?.CIVICPULSE_PRO_KEYS) {
    const allowed = String(env.CIVICPULSE_PRO_KEYS).split(",").map((k) => k.trim()).filter(Boolean);
    if (allowed.includes(proKey)) return { ok: true, mode: "pro_key", txRef: "pro_subscription" };
  }
  const auth = request.headers.get("Authorization") || "";
  const raw = request.headers.get("X-PAYMENT") || (auth.match(/^x402\s+(.+)$/i)?.[1] ?? "");
  if (!raw) return { ok: false, reason: "Missing X-PAYMENT or X-CivicPulse-Pro-Key header" };
  const parsed = parsePayment(raw);
  if (!parsed || parsed.scheme !== "exact" || parsed.network !== "base") {
    return { ok: false, reason: "Expected x402 scheme=exact, network=base" };
  }
  const amt = parsed.payload?.authorization?.value ?? parsed.payload?.amount ?? parsed.amount;
  if (!/^\d+$/.test(String(amt ?? "")) || BigInt(String(amt)) < BigInt(X402_REQUIREMENT.maxAmountRequired)) {
    return { ok: false, reason: "Minimum payment is 2000 atomic USDC ($0.002)" };
  }
  const proof = parsed.payload?.signature ?? parsed.payload?.txHash ?? parsed.signature ?? parsed.txHash;
  if (typeof proof !== "string" || proof.trim().length < 16) {
    return { ok: false, reason: "Missing payment signature or txHash" };
  }
  return { ok: true, mode: "x402", txRef: proof.trim() };
}

export async function handleX402Request(request, env = {}) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  const url = new URL(request.url);

  if (url.pathname === "/" || url.pathname === "/health") {
    return jsonResponse({ status: "ok", service: "civicpulse-x402-batch", maintainer: "@lin" });
  }

  if (url.pathname === "/.well-known/x402") {
    return jsonResponse({
      x402Version: 1,
      name: "CivicPulse x402 Batch Civic Telemetry API",
      maintainer: "@lin",
      endpoint: "/v1/batch-civic",
      method: "POST",
      priceUsd: X402_REQUIREMENT.priceUsd,
      maxLocations: 25,
      accepts: [X402_REQUIREMENT],
    });
  }

  if (url.pathname === "/v1/batch-civic") {
    if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
    const payment = verifyPayment(request, env);
    if (!payment.ok) {
      const reqHeader = JSON.stringify({ x402Version: 1, accepts: [X402_REQUIREMENT] });
      return jsonResponse(
        { ok: false, error: "Payment Required", detail: payment.reason, x402Version: 1, accepts: [X402_REQUIREMENT] },
        402,
        { "X-Payment-Required": reqHeader },
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
    }
    if (!body || !Array.isArray(body.locations) || body.locations.length === 0 || body.locations.length > 25) {
      return jsonResponse({ ok: false, error: "Provide non-empty locations array (max 25)" }, 400);
    }

    const results = body.locations.map((loc) => {
      const coords = normalizeCoords(loc.lat, loc.lon, loc.state);
      const gridStress = computeGridStress({
        tempC: loc.tempC,
        windKmh: loc.windKmh,
        solarWm2: loc.solarWm2,
      });
      return { name: String(loc.name || coords.state), coords, gridStress };
    });

    const deliveredAt = new Date().toISOString();
    const payloadSha256 = await sha256Hex(JSON.stringify(results));
    const receipt = {
      ok: true,
      mode: payment.mode,
      tx_ref: payment.txRef,
      location_count: results.length,
      payload_sha256: payloadSha256,
      delivered_at: deliveredAt,
    };

    return jsonResponse({ ok: true, results, delivery_receipt: receipt }, 200, {
      "X-Payment-Response": JSON.stringify(receipt),
    });
  }

  return jsonResponse({ ok: false, error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    return handleX402Request(request, env);
  },
};
