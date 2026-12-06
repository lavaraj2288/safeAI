import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUsageData, queryUsageData } from '../src/dataProcessor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATASET_PATH = path.resolve(__dirname, '..', 'service-usage.json');

test('cleanUsageData handles duplicates, conflicting casing, negative cost, null latency, and out-of-order dates', () => {
  const sample = [
    { date: '2026-10-02', service: 'auth-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: 100, cost_usd: 10 },
    // Out-of-order earlier date
    { date: '2026-10-01', service: 'auth-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: null, cost_usd: 10 },
    // Exact duplicate
    { date: '2026-10-01', service: 'auth-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: null, cost_usd: 10 },
    // Negative cost
    { date: '2026-10-01', service: 'search', region: 'ap-southeast-1', requests: 2000, errors: 20, p95_ms: 200, cost_usd: -50 },
    // Casing conflict on same date with different telemetry
    { date: '2026-10-02', service: 'Auth-API', region: 'ap-south-1', requests: 99999, errors: 1, p95_ms: 12, cost_usd: 99 },
  ];

  const cleaned = cleanUsageData(sample);

  assert.equal(cleaned.counts.rawRowCount, 5);
  assert.equal(cleaned.counts.cleanedRowCount, 3);
  assert.equal(cleaned.counts.outOfOrderRowsCount, 1);
  assert.equal(cleaned.counts.exactDuplicatesRemoved, 1);
  assert.equal(cleaned.counts.conflictingRowsQuarantined, 1);
  assert.equal(cleaned.counts.negativeCostsNullified, 1);
  assert.equal(cleaned.counts.nullLatenciesCount, 1);

  // Sorted chronologically
  assert.equal(cleaned.rows[0].date, '2026-10-01');
  assert.equal(cleaned.rows[2].date, '2026-10-02');

  const result = queryUsageData(cleaned, { service: 'auth-api' });
  const auth = result.services[0];
  // Exact duplicate was dropped and conflicting Auth-API was quarantined -> 2000 requests total
  assert.equal(auth.totalRequests, 2000);
  // Null p95_ms on day 1 should NOT pull average down to 50ms
  assert.equal(auth.avgP95Ms, 100);

  const searchResult = queryUsageData(cleaned, { service: 'search' });
  // Negative cost was nullified -> spend is $0, not -$50
  assert.equal(searchResult.services[0].totalCostUsd, 0);
  assert.equal(searchResult.services[0].missingCostDays, 1);
});

test('cleanUsageData and queryUsageData identify real dataset rough edges and degrading search service', () => {
  const raw = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf-8'));
  const cleaned = cleanUsageData(raw);

  assert.equal(cleaned.counts.rawRowCount, 241);
  assert.equal(cleaned.counts.cleanedRowCount, 239);
  assert.equal(cleaned.counts.exactDuplicatesRemoved, 1);
  assert.equal(cleaned.counts.conflictingRowsQuarantined, 1);
  assert.equal(cleaned.counts.negativeCostsNullified, 1);
  assert.equal(cleaned.counts.nullLatenciesCount, 2);
  assert.equal(cleaned.counts.outOfOrderRowsCount, 1);

  const full = queryUsageData(cleaned);
  assert.equal(full.services.length, 8);
  assert.equal(full.meta.minDate, '2026-10-01');
  assert.equal(full.meta.maxDate, '2026-10-30');

  const searchSvc = full.services.find((s) => s.service === 'search');
  assert.ok(searchSvc);
  assert.equal(searchSvc.status, 'degrading');
  assert.ok(searchSvc.trend.errorRateDeltaPctPts > 1.5);
  assert.ok(searchSvc.trend.p95DeltaMs > 500);
  assert.equal(searchSvc.missingCostDays, 1);

  const paymentsSvc = full.services.find((s) => s.service === 'payments-api');
  assert.equal(paymentsSvc.daysReported, 30);

  const gatewaySvc = full.services.find((s) => s.service === 'web-gateway');
  assert.equal(gatewaySvc.daysReported, 29);

  // Critical alert generated for search
  assert.ok(full.alerts.some((a) => a.level === 'critical' && a.service === 'search'));
});

test('queryUsageData filters cleanly by service, date range, and region/service search', () => {
  const raw = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf-8'));
  const cleaned = cleanUsageData(raw);

  const euOnly = queryUsageData(cleaned, { search: 'eu-west-1' });
  assert.equal(euOnly.services.length, 1);
  assert.equal(euOnly.services[0].service, 'reports');

  const lateOct = queryUsageData(cleaned, {
    service: 'search',
    startDate: '2026-10-25',
    endDate: '2026-10-30',
  });
  assert.equal(lateOct.daily.length, 6);
  assert.equal(lateOct.services.length, 1);
  assert.equal(lateOct.summary.missingCostDays, 0);
});
