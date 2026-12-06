# Service Operations Triage Dashboard

A zero-dependency Node.js + vanilla web dashboard built for an operations lead who has 10 minutes each morning to review 30 days of telemetry across eight services and decide where to act.

## Quick Start

Requires **Node.js >= 20** (tested on Node v22.16.0).

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000).

## Run Tests

```bash
npm test
```

Runs 6 unit and HTTP integration tests using Node's built-in test runner (`node --test`).

## What It Shows (And Why)

The screen is structured around morning triage decisions:

1. **Morning Triage Insights (Proactive Alerts)**
   - Compares each service's recent window (last 7 days when 14+ days are selected, or second half of the selected range) against its earlier baseline.
   - Automatically flags **`search`** as **degrading**: error rate climbed sharply in late October (peaking at 3.59% on Oct 30) alongside P95 latency climbing past 1,300 ms, with a one-click **Inspect search →** button.
   - Highlights **`reports`** for sustained high baseline P95 latency (~930 ms) and surfaces missing-day telemetry gaps (`web-gateway` on `2026-10-19`).
2. **Decision KPIs**
   - **Overall Error Rate** (with total errors/requests and recent-window delta in percentage points)
   - **Avg P95 Latency** (with peak P95 and slowest average service callout)
   - **Total Spend** (with `$ / 100k requests` unit cost and top spend driver)
   - **Total Requests** (with active service count and degrading service count)
3. **Interactive Trend Chart & Service Breakdown**
   - Filter by **service**, **date range** (`All 30d`, `Last 14d`, `Last 7d`, or custom `From`/`To`), and **search** (matches service name or region).
   - Switch chart metrics (`Error Rate (%)`, `P95 Latency (ms)`, `Spend ($)`, `Requests`) with hover tooltips.
   - Sortable service table with inline 30-day error-rate sparklines and row-click isolation.

## Rough Edges Found in `service-usage.json` & How They Are Handled

Every anomaly is handled explicitly in [`src/dataProcessor.js`](src/dataProcessor.js) and surfaced in the UI's collapsible **Data Hygiene & Rough-Edge Log**:

1. **Exact duplicate row (`2026-10-12`, `payments-api`)**: Two identical records appeared for `payments-api` on Oct 12. The duplicate is dropped so requests, errors, and spend are not double-counted.
2. **Casing mismatch & conflicting collision (`2026-10-19`, `Payments-API`)**: Normalizing `"Payments-API"` to `"payments-api"` reveals a collision with the valid `payments-api` record on `2026-10-19`. Notably, `"Payments-API"` has `588,035` requests and `46 ms` P95 latency (matching `web-gateway`'s traffic profile, which is missing on `2026-10-19`). Rather than silently merging it into `payments-api` or guessing a rename to `web-gateway`, the conflicting row is quarantined from aggregates and flagged in the hygiene log alongside the missing `web-gateway` day.
3. **Negative spend (`2026-10-09`, `search`, `cost_usd: -130.28`)**: Excluded from spend totals (`null`ified) instead of subtracting `$130.28` or silently flipping the sign with `Math.abs()`, and flagged so the ops lead knows 1 day of cost was omitted.
4. **Null latency (`p95_ms: null` on `2026-10-05` `media-resize` and `2026-10-15` `auth-api`)**: Preserved as `null` and excluded from average/max P95 calculations instead of coercing to `0` (which would artificially pull latency averages down).
5. **Out-of-order record (`2026-10-25` `ledger` appearing after `2026-10-26` rows)**: Records are sorted chronologically by `(date, service)` before computing rolling window comparisons and chart series.

## Project Structure

- `src/dataProcessor.js` — Data cleaning, normalization, hygiene issue reporting, filtering, aggregations, and trend/degradation detection.
- `src/apiHandlers.js` — Shared dataset loader and `/api/health` + `/api/usage` request handlers.
- `src/localServer.js` — Lightweight `node:http` server (`npm start`) serving static assets and API routes locally.
- `api/health.js` & `api/usage.js` + `vercel.json` — Vercel Serverless Function entrypoints for static `public/` + `/api/*` deployment.
- `public/` — Zero-build HTML/CSS/ES-module frontend with custom SVG trend chart and sparklines.
- `test/dataProcessor.test.js` & `test/server.test.js` — Unit and API integration tests.

## One Thing I'd Change / Do Differently

Right now, the `2026-10-19` `"Payments-API"` row is quarantined because silently reassigning it to `web-gateway` would be an unverified assumption in production. In a real system, I would store both raw ingested events and cleaned views in a database (e.g., SQLite/Postgres) with a dead-letter/quarantine table and per-service SLO thresholds, and add an ingestion validation rule upstream so mislabeled service tags fail loudly at emission time rather than requiring morning triage guesswork.
