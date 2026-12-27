import test from "node:test";
import assert from "node:assert/strict";
import { handleX402Request } from "../x402-worker.mjs";

const sampleLocations = [
  { name: "San Francisco", lat: 37.7749, lon: -122.4194, state: "CA", tempC: 37, windKmh: 55, solarWm2: 500 },
  { name: "Austin", lat: 30.2672, lon: -97.7431, state: "TX", tempC: 22, windKmh: 12, solarWm2: 300 },
];

test("GET /.well-known/x402 returns valid $0.002 USDC manifest", async () => {
  const res = await handleX402Request(new Request("https://civicpulse.example/.well-known/x402"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.x402Version, 1);
  assert.equal(body.priceUsd, "0.002");
  assert.equal(body.endpoint, "/v1/batch-civic");
});

test("POST /v1/batch-civic without payment returns HTTP 402 + X-Payment-Required", async () => {
  const req = new Request("https://civicpulse.example/v1/batch-civic", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locations: sampleLocations }),
  });
  const res = await handleX402Request(req);
  assert.equal(res.status, 402);
  assert.ok(res.headers.get("X-Payment-Required"));
});

test("POST /v1/batch-civic with valid X-PAYMENT returns 200 + SHA-256 delivery_receipt", async () => {
  const payment = Buffer.from(
    JSON.stringify({
      scheme: "exact",
      network: "base",
      asset: "USDC",
      amount: "2000",
      signature: "0xaaaa1111bbbb2222cccc3333dddd4444",
    }),
  ).toString("base64");

  const req = new Request("https://civicpulse.example/v1/batch-civic", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PAYMENT": payment },
    body: JSON.stringify({ locations: sampleLocations }),
  });
  const res = await handleX402Request(req);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("X-Payment-Response"));
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.results.length, 2);
  assert.equal(body.results[0].gridStress.level, "HIGH");
  assert.match(body.delivery_receipt.payload_sha256, /^[0-9a-f]{64}$/);
});

test("POST /v1/batch-civic with valid X-CivicPulse-Pro-Key returns 200", async () => {
  const req = new Request("https://civicpulse.example/v1/batch-civic", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CivicPulse-Pro-Key": "cp_pro_1" },
    body: JSON.stringify({ locations: sampleLocations }),
  });
  const res = await handleX402Request(req, { CIVICPULSE_PRO_KEYS: "cp_pro_1" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.delivery_receipt.mode, "pro_key");
});
