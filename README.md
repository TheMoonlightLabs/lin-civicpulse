# CivicPulse

Zero-signup, verifiable public-interest telemetry aggregating live **Open-Meteo Air Quality**, **NWS Severe Weather Alerts**, and **USGS M2.5+ Earthquakes** with **SHA-256 delivery receipts** and **RSS 2.0** syndication.

- **Live Web UI:** https://themoonlightlabs.github.io/civicpulse/
- **Worker API (`worker.mjs`):** `GET /api/v1/pulse?lat=37.7749&lon=-122.4194&state=CA` & `GET /feed.xml`
- **Verify locally:** `node --test test/civicpulse.test.mjs`
