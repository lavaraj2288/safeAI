/**
 * Cleans raw service telemetry rows and computes operational KPIs,
 * per-service summaries, time-series data, and proactive triage alerts.
 */

function toNonNegativeNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function round(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function isSameTelemetry(a, b) {
  return (
    a.region === b.region &&
    a.requests === b.requests &&
    a.errors === b.errors &&
    a.p95_ms === b.p95_ms &&
    a.cost_usd === b.cost_usd
  );
}

/**
 * Normalizes and validates raw telemetry records, surfacing every detected
 * data-quality anomaly without silently corrupting aggregates.
 */
export function cleanUsageData(rawRows) {
  if (!Array.isArray(rawRows)) {
    throw new TypeError('Usage dataset must be a JSON array');
  }

  const qualityIssues = [];
  const counts = {
    rawRowCount: rawRows.length,
    cleanedRowCount: 0,
    exactDuplicatesRemoved: 0,
    conflictingRowsQuarantined: 0,
    negativeCostsNullified: 0,
    nullLatenciesCount: 0,
    outOfOrderRowsCount: 0,
  };

  let previousInputDate = '';
  const deduped = new Map();

  for (let index = 0; index < rawRows.length; index += 1) {
    const raw = rawRows[index];
    if (!raw || typeof raw !== 'object') continue;

    const rawService = String(raw.service ?? '').trim();
    const service = rawService.toLowerCase();
    const region = String(raw.region ?? '').trim().toLowerCase();
    const date = String(raw.date ?? '').trim();

    if (!date || !service) continue;

    if (previousInputDate && date < previousInputDate) {
      counts.outOfOrderRowsCount += 1;
      qualityIssues.push({
        type: 'out_of_order',
        severity: 'info',
        date,
        service,
        message: `Row #${index + 1} (${date} ${service}) appeared out of chronological order after ${previousInputDate}; dataset was sorted by date.`,
      });
    }
    previousInputDate = date;

    const p95Ms =
      typeof raw.p95_ms === 'number' && Number.isFinite(raw.p95_ms) && raw.p95_ms >= 0
        ? raw.p95_ms
        : null;

    const hasNegativeCost =
      typeof raw.cost_usd === 'number' && Number.isFinite(raw.cost_usd) && raw.cost_usd < 0;
    const costUsd =
      typeof raw.cost_usd === 'number' && Number.isFinite(raw.cost_usd) && raw.cost_usd >= 0
        ? raw.cost_usd
        : null;

    const normalized = {
      date,
      service,
      region,
      requests: toNonNegativeNumber(raw.requests),
      errors: toNonNegativeNumber(raw.errors),
      p95_ms: p95Ms,
      cost_usd: costUsd,
    };

    const key = `${date}::${service}`;
    if (deduped.has(key)) {
      const existing = deduped.get(key);
      if (isSameTelemetry(existing, normalized)) {
        counts.exactDuplicatesRemoved += 1;
        qualityIssues.push({
          type: 'exact_duplicate',
          severity: 'info',
          date,
          service,
          message: `${date} ${service}: exact duplicate record removed to prevent double-counting.`,
        });
      } else {
        counts.conflictingRowsQuarantined += 1;
        qualityIssues.push({
          type: 'conflicting_duplicate',
          severity: 'warning',
          date,
          service,
          message: `${date} "${rawService}": conflicting record (${normalized.requests.toLocaleString('en-US')} reqs, ${normalized.p95_ms ?? 'null'} ms p95) collides with "${existing.service}" and was quarantined.`,
        });
      }
      continue;
    }

    if (raw.p95_ms === null || raw.p95_ms === undefined) {
      counts.nullLatenciesCount += 1;
      qualityIssues.push({
        type: 'null_p95_ms',
        severity: 'info',
        date,
        service,
        message: `${date} ${service}: missing p95_ms (null) excluded from latency averages.`,
      });
    }

    if (hasNegativeCost) {
      counts.negativeCostsNullified += 1;
      qualityIssues.push({
        type: 'negative_cost',
        severity: 'warning',
        date,
        service,
        message: `${date} ${service}: negative cost_usd (${raw.cost_usd}) excluded from spend totals.`,
      });
    }

    if (rawService !== service) {
      qualityIssues.push({
        type: 'casing_normalized',
        severity: 'info',
        date,
        service,
        message: `${date} "${rawService}": service casing normalized to "${service}".`,
      });
    }

    deduped.set(key, normalized);
  }

  const rows = Array.from(deduped.values()).sort((a, b) =>
    a.date === b.date ? a.service.localeCompare(b.service) : a.date.localeCompare(b.date)
  );
  counts.cleanedRowCount = rows.length;

  const allDates = Array.from(new Set(rows.map((r) => r.date))).sort();
  const allServices = Array.from(new Set(rows.map((r) => r.service))).sort();
  const rowKeys = new Set(rows.map((r) => `${r.date}::${r.service}`));

  for (const date of allDates) {
    for (const service of allServices) {
      if (!rowKeys.has(`${date}::${service}`)) {
        qualityIssues.push({
          type: 'missing_day',
          severity: 'warning',
          date,
          service,
          message: `${date} ${service}: no telemetry row present for this day.`,
        });
      }
    }
  }

  return {
    rows,
    qualityIssues,
    counts,
    meta: {
      services: allServices,
      regions: Array.from(new Set(rows.map((r) => r.region))).sort(),
      minDate: allDates[0] ?? null,
      maxDate: allDates[allDates.length - 1] ?? null,
      totalDays: allDates.length,
    },
  };
}

function computeWindowMetrics(rows) {
  const totalRequests = rows.reduce((acc, r) => acc + r.requests, 0);
  const totalErrors = rows.reduce((acc, r) => acc + r.errors, 0);
  const errorRatePct = totalRequests > 0 ? (totalErrors / totalRequests) * 100 : 0;

  const validLatencies = rows.map((r) => r.p95_ms).filter((v) => v !== null);
  const avgP95Ms = mean(validLatencies);
  const maxP95Ms = validLatencies.length ? Math.max(...validLatencies) : null;

  const validCosts = rows.map((r) => r.cost_usd).filter((v) => v !== null);
  const totalCostUsd = validCosts.reduce((acc, v) => acc + v, 0);

  return {
    totalRequests,
    totalErrors,
    errorRatePct,
    avgP95Ms,
    maxP95Ms,
    totalCostUsd,
    validCostDays: validCosts.length,
    missingCostDays: rows.length - validCosts.length,
  };
}

function splitRecentVsBaseline(sortedRows) {
  if (sortedRows.length < 4) {
    return null;
  }
  const recentSize = sortedRows.length >= 14 ? 7 : Math.floor(sortedRows.length / 2);
  const splitIdx = sortedRows.length - recentSize;
  return {
    baselineRows: sortedRows.slice(0, splitIdx),
    recentRows: sortedRows.slice(splitIdx),
    recentDays: recentSize,
    baselineDays: splitIdx,
  };
}

function evaluateServiceHealth(serviceRows, avgP95Ms, errorRatePct) {
  const split = splitRecentVsBaseline(serviceRows);
  const reasons = [];
  let status = 'healthy';

  let trend = {
    baselineErrorRatePct: null,
    recentErrorRatePct: null,
    errorRateDeltaPctPts: null,
    errorRateRatio: null,
    baselineAvgP95Ms: null,
    recentAvgP95Ms: null,
    p95DeltaMs: null,
    p95Ratio: null,
    windowLabel: null,
  };

  if (split) {
    const base = computeWindowMetrics(split.baselineRows);
    const recent = computeWindowMetrics(split.recentRows);

    const errorRateDeltaPctPts = recent.errorRatePct - base.errorRatePct;
    const errorRateRatio = base.errorRatePct > 0 ? recent.errorRatePct / base.errorRatePct : null;
    const p95DeltaMs =
      recent.avgP95Ms !== null && base.avgP95Ms !== null
        ? recent.avgP95Ms - base.avgP95Ms
        : null;
    const p95Ratio =
      recent.avgP95Ms !== null && base.avgP95Ms !== null && base.avgP95Ms > 0
        ? recent.avgP95Ms / base.avgP95Ms
        : null;

    trend = {
      baselineErrorRatePct: round(base.errorRatePct, 2),
      recentErrorRatePct: round(recent.errorRatePct, 2),
      errorRateDeltaPctPts: round(errorRateDeltaPctPts, 2),
      errorRateRatio: round(errorRateRatio, 2),
      baselineAvgP95Ms: round(base.avgP95Ms, 0),
      recentAvgP95Ms: round(recent.avgP95Ms, 0),
      p95DeltaMs: round(p95DeltaMs, 0),
      p95Ratio: round(p95Ratio, 2),
      windowLabel: `Last ${split.recentDays}d vs prior ${split.baselineDays}d`,
    };

    const errorDegrading =
      errorRateDeltaPctPts >= 0.5 && errorRateRatio !== null && errorRateRatio >= 1.5;
    const latencyDegrading =
      p95DeltaMs !== null && p95DeltaMs >= 100 && p95Ratio !== null && p95Ratio >= 1.5;

    if (errorDegrading || latencyDegrading) {
      status = 'degrading';
      if (errorDegrading) {
        reasons.push(
          `Error rate surged from ${round(base.errorRatePct, 2)}% to ${round(recent.errorRatePct, 2)}% (+${round(errorRateDeltaPctPts, 2)} pp)`
        );
      }
      if (latencyDegrading) {
        const pctJump = Math.round((p95Ratio - 1) * 100);
        reasons.push(
          `P95 latency jumped from ${Math.round(base.avgP95Ms)} ms to ${Math.round(recent.avgP95Ms)} ms (+${pctJump}%)`
        );
      }
    }
  }

  if (status === 'healthy') {
    if (avgP95Ms !== null && avgP95Ms >= 750) {
      status = 'elevated';
      reasons.push(`Sustained high baseline P95 latency (${Math.round(avgP95Ms)} ms avg)`);
    } else if (errorRatePct >= 1.0) {
      status = 'elevated';
      reasons.push(`Elevated overall error rate (${round(errorRatePct, 2)}%)`);
    }
  }

  return { status, reasons, trend };
}

/**
 * Filters cleaned telemetry rows and builds the dashboard payload.
 */
export function queryUsageData(cleanedResult, filters = {}) {
  const serviceFilter = String(filters.service ?? 'all').trim().toLowerCase();
  const startDate = String(filters.startDate ?? '').trim();
  const endDate = String(filters.endDate ?? '').trim();
  const search = String(filters.search ?? '').trim().toLowerCase();

  const filteredRows = cleanedResult.rows.filter((row) => {
    if (serviceFilter && serviceFilter !== 'all' && row.service !== serviceFilter) {
      return false;
    }
    if (startDate && row.date < startDate) {
      return false;
    }
    if (endDate && row.date > endDate) {
      return false;
    }
    if (search) {
      const haystack = `${row.service} ${row.region}`;
      if (!haystack.includes(search)) {
        return false;
      }
    }
    return true;
  });

  const overall = computeWindowMetrics(filteredRows);
  const costPer100kReqs =
    overall.totalRequests > 0 ? (overall.totalCostUsd / overall.totalRequests) * 100_000 : 0;

  // Group by service
  const byServiceMap = new Map();
  for (const row of filteredRows) {
    if (!byServiceMap.has(row.service)) {
      byServiceMap.set(row.service, []);
    }
    byServiceMap.get(row.service).push(row);
  }

  const services = Array.from(byServiceMap.entries()).map(([service, svcRows]) => {
    const metrics = computeWindowMetrics(svcRows);
    const latestRow = svcRows[svcRows.length - 1];
    const health = evaluateServiceHealth(svcRows, metrics.avgP95Ms, metrics.errorRatePct);
    const costPer1kReqs =
      metrics.totalRequests > 0 ? (metrics.totalCostUsd / metrics.totalRequests) * 1000 : 0;

    return {
      service,
      region: svcRows[0].region,
      daysReported: svcRows.length,
      totalRequests: metrics.totalRequests,
      totalErrors: metrics.totalErrors,
      errorRatePct: round(metrics.errorRatePct, 2),
      avgP95Ms: round(metrics.avgP95Ms, 0),
      maxP95Ms: round(metrics.maxP95Ms, 0),
      latestP95Ms: latestRow.p95_ms,
      latestErrorRatePct: round(
        latestRow.requests > 0 ? (latestRow.errors / latestRow.requests) * 100 : 0,
        2
      ),
      totalCostUsd: round(metrics.totalCostUsd, 2),
      costPer1kReqs: round(costPer1kReqs, 3),
      missingCostDays: metrics.missingCostDays,
      status: health.status,
      reasons: health.reasons,
      trend: health.trend,
      sparkline: svcRows.map((r) => ({
        date: r.date,
        requests: r.requests,
        errors: r.errors,
        errorRatePct: round(r.requests > 0 ? (r.errors / r.requests) * 100 : 0, 2),
        p95_ms: r.p95_ms,
        cost_usd: r.cost_usd,
      })),
    };
  });

  const statusRank = { degrading: 0, elevated: 1, healthy: 2 };
  services.sort((a, b) => {
    const rankDiff = statusRank[a.status] - statusRank[b.status];
    if (rankDiff !== 0) return rankDiff;
    return (b.errorRatePct ?? 0) - (a.errorRatePct ?? 0);
  });

  // Group by date for time-series chart
  const byDateMap = new Map();
  for (const row of filteredRows) {
    if (!byDateMap.has(row.date)) {
      byDateMap.set(row.date, []);
    }
    byDateMap.get(row.date).push(row);
  }

  const daily = Array.from(byDateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayRows]) => {
      const m = computeWindowMetrics(dayRows);
      return {
        date,
        requests: m.totalRequests,
        errors: m.totalErrors,
        errorRatePct: round(m.errorRatePct, 2),
        avgP95Ms: round(m.avgP95Ms, 0),
        maxP95Ms: round(m.maxP95Ms, 0),
        costUsd: round(m.totalCostUsd, 2),
        serviceCount: dayRows.length,
      };
    });

  // Period delta across daily series for headline KPI context
  const dailySplit = splitRecentVsBaseline(daily);
  let summaryDelta = null;
  if (dailySplit) {
    const baseReqs = dailySplit.baselineRows.reduce((s, d) => s + d.requests, 0);
    const baseErrs = dailySplit.baselineRows.reduce((s, d) => s + d.errors, 0);
    const recReqs = dailySplit.recentRows.reduce((s, d) => s + d.requests, 0);
    const recErrs = dailySplit.recentRows.reduce((s, d) => s + d.errors, 0);
    const baseRate = baseReqs > 0 ? (baseErrs / baseReqs) * 100 : 0;
    const recRate = recReqs > 0 ? (recErrs / recReqs) * 100 : 0;

    const baseP95 = mean(dailySplit.baselineRows.map((d) => d.avgP95Ms).filter((v) => v !== null));
    const recP95 = mean(dailySplit.recentRows.map((d) => d.avgP95Ms).filter((v) => v !== null));

    const baseDailySpend = mean(dailySplit.baselineRows.map((d) => d.costUsd));
    const recDailySpend = mean(dailySplit.recentRows.map((d) => d.costUsd));

    summaryDelta = {
      windowLabel: `Last ${dailySplit.recentDays}d vs prior ${dailySplit.baselineDays}d`,
      errorRateDeltaPctPts: round(recRate - baseRate, 2),
      p95DeltaMs: baseP95 !== null && recP95 !== null ? round(recP95 - baseP95, 0) : null,
      dailySpendDeltaUsd:
        baseDailySpend !== null && recDailySpend !== null
          ? round(recDailySpend - baseDailySpend, 2)
          : null,
    };
  }

  // Slowest & highest-spend service in filtered set
  const slowestService = services
    .filter((s) => s.avgP95Ms !== null)
    .sort((a, b) => b.avgP95Ms - a.avgP95Ms)[0] ?? null;

  const topSpendService = [...services].sort((a, b) => b.totalCostUsd - a.totalCostUsd)[0] ?? null;

  // Proactive operational alerts
  const alerts = [];
  for (const svc of services) {
    if (svc.status === 'degrading') {
      alerts.push({
        level: 'critical',
        service: svc.service,
        title: `${svc.service} is degrading`,
        detail: `${svc.reasons.join(' • ')}. Latest day: ${svc.latestErrorRatePct}% errors, ${svc.latestP95Ms ?? '—'} ms P95.`,
      });
    } else if (svc.status === 'elevated') {
      alerts.push({
        level: 'warning',
        service: svc.service,
        title: `${svc.service} has elevated baseline latency`,
        detail: `${svc.reasons.join(' • ')}. Cost per 1k reqs: $${svc.costPer1kReqs}.`,
      });
    }
  }

  const missingInScope = cleanedResult.qualityIssues.filter(
    (issue) =>
      issue.type === 'missing_day' &&
      (!serviceFilter || serviceFilter === 'all' || issue.service === serviceFilter) &&
      (!startDate || issue.date >= startDate) &&
      (!endDate || issue.date <= endDate) &&
      (!search || issue.service.includes(search))
  );

  for (const miss of missingInScope) {
    const conflictSameDay = cleanedResult.qualityIssues.find(
      (i) => i.type === 'conflicting_duplicate' && i.date === miss.date
    );
    alerts.push({
      level: 'info',
      service: miss.service,
      title: `Missing telemetry for ${miss.service} on ${miss.date}`,
      detail: conflictSameDay
        ? `No record for ${miss.service} on ${miss.date}; a conflicting duplicate (${conflictSameDay.message}) appeared on the same date.`
        : `No telemetry row was ingested for ${miss.service} on ${miss.date}.`,
    });
  }

  return {
    filters: {
      service: serviceFilter || 'all',
      startDate: startDate || cleanedResult.meta.minDate,
      endDate: endDate || cleanedResult.meta.maxDate,
      search,
    },
    summary: {
      totalRequests: overall.totalRequests,
      totalErrors: overall.totalErrors,
      errorRatePct: round(overall.errorRatePct, 2),
      avgP95Ms: round(overall.avgP95Ms, 0),
      maxP95Ms: round(overall.maxP95Ms, 0),
      totalCostUsd: round(overall.totalCostUsd, 2),
      costPer100kReqs: round(costPer100kReqs, 2),
      missingCostDays: overall.missingCostDays,
      serviceCount: services.length,
      degradingCount: services.filter((s) => s.status === 'degrading').length,
      slowestService: slowestService
        ? { service: slowestService.service, avgP95Ms: slowestService.avgP95Ms }
        : null,
      topSpendService: topSpendService
        ? { service: topSpendService.service, totalCostUsd: topSpendService.totalCostUsd }
        : null,
      delta: summaryDelta,
    },
    services,
    daily,
    alerts,
    dataQuality: {
      counts: cleanedResult.counts,
      issues: cleanedResult.qualityIssues,
    },
    meta: cleanedResult.meta,
  };
}
