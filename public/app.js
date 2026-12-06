const state = {
  service: 'all',
  startDate: '',
  endDate: '',
  search: '',
  metric: 'errorRatePct',
  sortBy: 'status',
  sortDir: 'asc',
  payload: null,
  metaInitialized: false,
};

const METRIC_CONFIG = {
  errorRatePct: {
    label: 'Error Rate (%)',
    color: '#dc2626',
    fill: 'rgba(220, 38, 38, 0.12)',
    format: (v) => (v === null ? '—' : `${v.toFixed(2)}%`),
    axisFormat: (v) => `${v.toFixed(1)}%`,
  },
  avgP95Ms: {
    label: 'Avg P95 Latency (ms)',
    color: '#d97706',
    fill: 'rgba(217, 119, 6, 0.12)',
    format: (v) => (v === null ? '—' : `${Math.round(v).toLocaleString('en-US')} ms`),
    axisFormat: (v) => `${Math.round(v)}ms`,
  },
  costUsd: {
    label: 'Daily Spend ($)',
    color: '#2563eb',
    fill: 'rgba(37, 99, 235, 0.12)',
    format: (v) => (v === null ? '—' : `$${v.toFixed(2)}`),
    axisFormat: (v) => `$${Math.round(v)}`,
  },
  requests: {
    label: 'Daily Requests',
    color: '#059669',
    fill: 'rgba(5, 150, 105, 0.12)',
    format: (v) => (v === null ? '—' : v.toLocaleString('en-US')),
    axisFormat: (v) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${Math.round(v / 1000)}k`),
  },
};

const els = {
  subtitle: document.getElementById('subtitle'),
  statusDot: document.querySelector('.status-dot'),
  qualityToggle: document.getElementById('quality-toggle'),
  qualityBadge: document.getElementById('quality-badge'),
  qualityDrawer: document.getElementById('quality-drawer'),
  qualityStats: document.getElementById('quality-stats'),
  qualityList: document.getElementById('quality-list'),
  serviceSelect: document.getElementById('service-select'),
  startDate: document.getElementById('start-date'),
  endDate: document.getElementById('end-date'),
  presetBtns: document.querySelectorAll('.preset-btn'),
  searchInput: document.getElementById('search-input'),
  resetBtn: document.getElementById('reset-filters'),
  alertsMeta: document.getElementById('alerts-meta'),
  alertsGrid: document.getElementById('alerts-grid'),
  kpiErrorRate: document.getElementById('kpi-error-rate'),
  kpiErrorSub: document.getElementById('kpi-error-sub'),
  kpiP95: document.getElementById('kpi-p95'),
  kpiP95Sub: document.getElementById('kpi-p95-sub'),
  kpiSpend: document.getElementById('kpi-spend'),
  kpiSpendSub: document.getElementById('kpi-spend-sub'),
  kpiRequests: document.getElementById('kpi-requests'),
  kpiRequestsSub: document.getElementById('kpi-requests-sub'),
  chartTitle: document.getElementById('chart-title'),
  chartSubtitle: document.getElementById('chart-subtitle'),
  trendChart: document.getElementById('trend-chart'),
  chartTooltip: document.getElementById('chart-tooltip'),
  tabBtns: document.querySelectorAll('.tab-btn'),
  tableCount: document.getElementById('table-count'),
  servicesTbody: document.getElementById('services-tbody'),
  tableHeaders: document.querySelectorAll('thead th[data-sort]'),
  errorBanner: document.getElementById('error-banner'),
};

function fmtInt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : '—';
}

function fmtUsd(n) {
  return typeof n === 'number'
    ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';
}

function shiftDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(message) {
  els.errorBanner.textContent = message;
  els.errorBanner.classList.remove('hidden');
}

function clearError() {
  els.errorBanner.textContent = '';
  els.errorBanner.classList.add('hidden');
}

async function fetchDashboard() {
  const params = new URLSearchParams();
  if (state.service && state.service !== 'all') params.set('service', state.service);
  if (state.startDate) params.set('startDate', state.startDate);
  if (state.endDate) params.set('endDate', state.endDate);
  if (state.search.trim()) params.set('search', state.search.trim());

  const res = await fetch(`/api/usage?${params.toString()}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load usage telemetry');
  }
  return data;
}

function initMetaControls(meta) {
  if (state.metaInitialized) return;
  state.metaInitialized = true;

  for (const svc of meta.services) {
    const opt = createEl('option', '', svc);
    opt.value = svc;
    els.serviceSelect.appendChild(opt);
  }

  if (meta.minDate && meta.maxDate) {
    els.startDate.min = meta.minDate;
    els.startDate.max = meta.maxDate;
    els.endDate.min = meta.minDate;
    els.endDate.max = meta.maxDate;
    state.startDate = meta.minDate;
    state.endDate = meta.maxDate;
    els.startDate.value = meta.minDate;
    els.endDate.value = meta.maxDate;
  }
}

function updateFilterUi(meta) {
  els.serviceSelect.value = state.service;
  els.startDate.value = state.startDate || meta.minDate || '';
  els.endDate.value = state.endDate || meta.maxDate || '';

  const isFiltered =
    state.service !== 'all' ||
    state.search.trim() !== '' ||
    (meta.minDate && state.startDate !== meta.minDate) ||
    (meta.maxDate && state.endDate !== meta.maxDate);

  els.resetBtn.classList.toggle('hidden', !isFiltered);

  els.presetBtns.forEach((btn) => {
    const days = btn.dataset.days;
    let active = false;
    if (days === 'all') {
      active = state.startDate === meta.minDate && state.endDate === meta.maxDate;
    } else if (meta.maxDate) {
      const expectedStart = shiftDate(meta.maxDate, -(Number(days) - 1));
      active = state.startDate === expectedStart && state.endDate === meta.maxDate;
    }
    btn.classList.toggle('active', active);
  });
}

function renderQualityDrawer(dataQuality) {
  const { counts, issues } = dataQuality;
  const anomaliesHandled =
    counts.exactDuplicatesRemoved +
    counts.conflictingRowsQuarantined +
    counts.negativeCostsNullified +
    counts.nullLatenciesCount +
    counts.outOfOrderRowsCount;

  els.qualityBadge.textContent = `${counts.cleanedRowCount}/${counts.rawRowCount} rows active · ${anomaliesHandled} data issues handled`;

  els.qualityStats.replaceChildren(
    createEl('span', 'stat-chip', `${counts.exactDuplicatesRemoved} exact duplicate dropped`),
    createEl('span', 'stat-chip', `${counts.conflictingRowsQuarantined} conflict quarantined`),
    createEl('span', 'stat-chip', `${counts.negativeCostsNullified} negative cost excluded`),
    createEl('span', 'stat-chip', `${counts.nullLatenciesCount} null p95 skipped`),
    createEl('span', 'stat-chip', `${counts.outOfOrderRowsCount} out-of-order sorted`)
  );

  els.qualityList.replaceChildren(
    ...issues.map((issue) => {
      const li = createEl('li');
      li.appendChild(createEl('span', `quality-tag ${issue.severity}`, issue.type.replace(/_/g, ' ')));
      li.appendChild(createEl('span', '', issue.message));
      return li;
    })
  );
}

function renderAlerts(alerts, summary) {
  els.statusDot.classList.toggle('has-critical', summary.degradingCount > 0);
  els.alertsMeta.textContent = summary.delta ? summary.delta.windowLabel : '';

  if (!alerts.length) {
    const okCard = createEl('div', 'alert-card healthy-card');
    const body = createEl('div');
    body.appendChild(createEl('div', 'alert-title', 'No active anomalies in current filter'));
    body.appendChild(
      createEl('div', 'alert-detail', 'All matching services are operating within steady error and latency ranges.')
    );
    okCard.appendChild(body);
    els.alertsGrid.replaceChildren(okCard);
    return;
  }

  els.alertsGrid.replaceChildren(
    ...alerts.map((alert) => {
      const card = createEl('div', `alert-card ${alert.level}`);
      const content = createEl('div');
      content.appendChild(createEl('div', 'alert-title', alert.title));
      content.appendChild(createEl('div', 'alert-detail', alert.detail));
      card.appendChild(content);

      if (alert.service && state.service !== alert.service) {
        const btn = createEl('button', 'inspect-btn', `Inspect ${alert.service} →`);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          state.service = alert.service;
          refresh();
        });
        card.appendChild(btn);
      }
      return card;
    })
  );
}

function renderKpis(summary) {
  els.kpiErrorRate.textContent = `${summary.errorRatePct.toFixed(2)}%`;
  els.kpiErrorSub.replaceChildren();
  els.kpiErrorSub.append(
    `${fmtInt(summary.totalErrors)} errors / ${fmtInt(summary.totalRequests)} reqs`
  );
  if (summary.delta && summary.delta.errorRateDeltaPctPts !== null) {
    const d = summary.delta.errorRateDeltaPctPts;
    const span = createEl(
      'span',
      d > 0.15 ? 'delta-up-bad' : d < -0.15 ? 'delta-down-good' : '',
      ` (${d >= 0 ? '+' : ''}${d.toFixed(2)} pp recent)`
    );
    els.kpiErrorSub.appendChild(span);
  }

  els.kpiP95.textContent = summary.avgP95Ms !== null ? `${fmtInt(summary.avgP95Ms)} ms` : '—';
  els.kpiP95Sub.textContent = summary.slowestService
    ? `Peak ${fmtInt(summary.maxP95Ms)} ms · Slowest avg: ${summary.slowestService.service} (${fmtInt(summary.slowestService.avgP95Ms)} ms)`
    : 'No valid P95 telemetry';

  els.kpiSpend.textContent = fmtUsd(summary.totalCostUsd);
  const spendNote = summary.missingCostDays > 0 ? ` · ${summary.missingCostDays} negative-cost day excluded` : '';
  els.kpiSpendSub.textContent = summary.topSpendService
    ? `$${summary.costPer100kReqs.toFixed(2)} / 100k reqs · Top: ${summary.topSpendService.service}${spendNote}`
    : `—${spendNote}`;

  els.kpiRequests.textContent = fmtInt(summary.totalRequests);
  els.kpiRequestsSub.textContent = `${summary.serviceCount} service${summary.serviceCount === 1 ? '' : 's'} · ${summary.degradingCount} degrading`;
}

function renderChart(daily) {
  const svg = els.trendChart;
  const cfg = METRIC_CONFIG[state.metric];
  const scopeLabel = state.service === 'all' ? 'All matching services' : state.service;
  els.chartTitle.textContent = `${cfg.label} — ${scopeLabel}`;
  els.chartSubtitle.textContent = daily.length
    ? `${daily[0].date} to ${daily[daily.length - 1].date} (${daily.length} day${daily.length === 1 ? '' : 's'})`
    : 'No matching days';

  svg.replaceChildren();
  els.chartTooltip.classList.add('hidden');

  if (!daily.length) return;

  const W = 920;
  const H = 260;
  const pad = { top: 18, right: 20, bottom: 34, left: 62 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const rawValues = daily.map((d) => d[state.metric]);
  const numericValues = rawValues.filter((v) => v !== null && v !== undefined);
  if (!numericValues.length) return;

  const maxVal = Math.max(...numericValues);
  const minVal = 0;
  const yMax = maxVal > 0 ? maxVal * 1.12 : 1;

  const xAt = (idx) =>
    daily.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (daily.length - 1)) * plotW;
  const yAt = (val) => pad.top + plotH - ((val - minVal) / (yMax - minVal)) * plotH;

  const svgNs = 'http://www.w3.org/2000/svg';
  const makeSvg = (tag, attrs = {}) => {
    const node = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  // Horizontal gridlines + Y labels
  const ticks = 4;
  for (let i = 0; i <= ticks; i += 1) {
    const val = minVal + ((yMax - minVal) * i) / ticks;
    const y = yAt(val);
    svg.appendChild(
      makeSvg('line', {
        x1: pad.left,
        x2: W - pad.right,
        y1: y,
        y2: y,
        stroke: '#e2e8f0',
        'stroke-width': 1,
      })
    );
    const label = makeSvg('text', {
      x: pad.left - 8,
      y: y + 4,
      'text-anchor': 'end',
      fill: '#64748b',
      'font-size': 11,
    });
    label.textContent = cfg.axisFormat(val);
    svg.appendChild(label);
  }

  // X-axis labels (up to 6 evenly spaced)
  const labelStep = Math.max(1, Math.ceil(daily.length / 6));
  daily.forEach((d, idx) => {
    if (idx % labelStep === 0 || idx === daily.length - 1) {
      const label = makeSvg('text', {
        x: xAt(idx),
        y: H - 10,
        'text-anchor': idx === 0 ? 'start' : idx === daily.length - 1 ? 'end' : 'middle',
        fill: '#64748b',
        'font-size': 11,
      });
      label.textContent = d.date.slice(5);
      svg.appendChild(label);
    }
  });

  // Path segments (break gracefully on null values)
  const points = daily
    .map((d, idx) => (d[state.metric] === null ? null : { x: xAt(idx), y: yAt(d[state.metric]), d }))
    .filter(Boolean);

  if (points.length >= 2) {
    const lineD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaD = `${lineD} L ${points[points.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;
    svg.appendChild(makeSvg('path', { d: areaD, fill: cfg.fill }));
    svg.appendChild(
      makeSvg('path', {
        d: lineD,
        fill: 'none',
        stroke: cfg.color,
        'stroke-width': 2.5,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      })
    );
  }

  const hoverLine = makeSvg('line', {
    y1: pad.top,
    y2: pad.top + plotH,
    stroke: '#94a3b8',
    'stroke-dasharray': '3 3',
    'stroke-width': 1,
    visibility: 'hidden',
  });
  svg.appendChild(hoverLine);

  const hitWidth = daily.length > 1 ? plotW / daily.length : plotW;

  points.forEach((p) => {
    svg.appendChild(
      makeSvg('circle', {
        cx: p.x,
        cy: p.y,
        r: 3.5,
        fill: '#fff',
        stroke: cfg.color,
        'stroke-width': 2,
      })
    );
  });

  daily.forEach((d, idx) => {
    const cx = xAt(idx);
    const rect = makeSvg('rect', {
      x: cx - hitWidth / 2,
      y: pad.top,
      width: hitWidth,
      height: plotH,
      fill: 'transparent',
      style: 'cursor: crosshair',
    });

    rect.addEventListener('mouseenter', () => {
      hoverLine.setAttribute('x1', String(cx));
      hoverLine.setAttribute('x2', String(cx));
      hoverLine.setAttribute('visibility', 'visible');

      els.chartTooltip.replaceChildren(
        createEl('div', '', `${d.date}`),
        createEl('div', '', `${cfg.label}: ${cfg.format(d[state.metric])}`),
        createEl('div', '', `Requests: ${fmtInt(d.requests)} (${fmtInt(d.errors)} errors)`),
        createEl('div', '', `Spend: ${fmtUsd(d.costUsd)}`)
      );
      els.chartTooltip.classList.remove('hidden');

      const pctX = (cx / W) * 100;
      els.chartTooltip.style.left = pctX > 70 ? `${pctX - 24}%` : `${pctX + 2}%`;
      els.chartTooltip.style.top = '14px';
    });

    rect.addEventListener('mouseleave', () => {
      hoverLine.setAttribute('visibility', 'hidden');
      els.chartTooltip.classList.add('hidden');
    });

    svg.appendChild(rect);
  });
}

function buildSparkline(points, status) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 96 26');
  svg.setAttribute('class', 'sparkline-svg');
  if (!points.length) return svg;

  const vals = points.map((p) => p.errorRatePct ?? 0);
  const max = Math.max(...vals, 0.5);
  const min = Math.min(...vals, 0);
  const span = max - min || 1;

  const d = vals
    .map((v, idx) => {
      const x = points.length === 1 ? 48 : (idx / (points.length - 1)) * 92 + 2;
      const y = 24 - ((v - min) / span) * 20;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute(
    'stroke',
    status === 'degrading' ? '#dc2626' : status === 'elevated' ? '#d97706' : '#059669'
  );
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function sortServices(services) {
  const dir = state.sortDir === 'asc' ? 1 : -1;
  const statusOrder = { degrading: 0, elevated: 1, healthy: 2 };

  return [...services].sort((a, b) => {
    if (state.sortBy === 'status') {
      const diff = (statusOrder[a.status] - statusOrder[b.status]) * dir;
      return diff !== 0 ? diff : b.errorRatePct - a.errorRatePct;
    }
    const va = a[state.sortBy];
    const vb = b[state.sortBy];
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return ((va ?? -Infinity) - (vb ?? -Infinity)) * dir;
  });
}

function renderTable(services) {
  els.tableCount.textContent = `${services.length} service${services.length === 1 ? '' : 's'} shown`;

  els.tableHeaders.forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sortBy);
  });

  if (!services.length) {
    const tr = createEl('tr');
    const td = createEl('td', '', 'No services match the active filters.');
    td.colSpan = 10;
    tr.appendChild(td);
    els.servicesTbody.replaceChildren(tr);
    return;
  }

  const sorted = sortServices(services);
  els.servicesTbody.replaceChildren(
    ...sorted.map((svc) => {
      const tr = createEl('tr');
      if (state.service === svc.service) tr.classList.add('selected-row');

      tr.addEventListener('click', () => {
        state.service = state.service === svc.service ? 'all' : svc.service;
        refresh();
      });

      const tdName = createEl('td');
      tdName.appendChild(createEl('span', 'svc-name', svc.service));
      tdName.appendChild(createEl('span', 'svc-region', svc.region));
      tr.appendChild(tdName);

      const tdStatus = createEl('td');
      tdStatus.appendChild(createEl('span', `status-badge ${svc.status}`, svc.status));
      tr.appendChild(tdStatus);

      tr.appendChild(createEl('td', 'num', fmtInt(svc.totalRequests)));
      tr.appendChild(createEl('td', 'num', `${svc.errorRatePct.toFixed(2)}%`));

      const tdSpark = createEl('td');
      tdSpark.appendChild(buildSparkline(svc.sparkline, svc.status));
      tr.appendChild(tdSpark);

      tr.appendChild(createEl('td', 'num', svc.avgP95Ms !== null ? `${fmtInt(svc.avgP95Ms)} ms` : '—'));
      tr.appendChild(createEl('td', 'num', svc.maxP95Ms !== null ? `${fmtInt(svc.maxP95Ms)} ms` : '—'));
      tr.appendChild(createEl('td', 'num', fmtUsd(svc.totalCostUsd)));
      tr.appendChild(createEl('td', 'num', `$${svc.costPer1kReqs.toFixed(3)}`));
      tr.appendChild(createEl('td', 'num', String(svc.daysReported)));

      return tr;
    })
  );
}

async function refresh() {
  try {
    clearError();
    const data = await fetchDashboard();
    state.payload = data;
    initMetaControls(data.meta);
    updateFilterUi(data.meta);

    els.subtitle.textContent = `30-day usage, reliability & spend · ${data.filters.startDate} to ${data.filters.endDate}`;
    renderQualityDrawer(data.dataQuality);
    renderAlerts(data.alerts, data.summary);
    renderKpis(data.summary);
    renderChart(data.daily);
    renderTable(data.services);
  } catch (err) {
    showError(err.message);
  }
}

// Event wiring
els.qualityToggle.addEventListener('click', () => {
  const expanded = els.qualityToggle.getAttribute('aria-expanded') === 'true';
  els.qualityToggle.setAttribute('aria-expanded', String(!expanded));
  els.qualityDrawer.classList.toggle('hidden', expanded);
});

els.serviceSelect.addEventListener('change', (e) => {
  state.service = e.target.value;
  refresh();
});

els.startDate.addEventListener('change', (e) => {
  state.startDate = e.target.value;
  refresh();
});

els.endDate.addEventListener('change', (e) => {
  state.endDate = e.target.value;
  refresh();
});

els.presetBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const meta = state.payload?.meta;
    if (!meta?.maxDate) return;
    const days = btn.dataset.days;
    state.endDate = meta.maxDate;
    state.startDate = days === 'all' ? meta.minDate : shiftDate(meta.maxDate, -(Number(days) - 1));
    refresh();
  });
});

let searchTimer = null;
els.searchInput.addEventListener('input', (e) => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refresh, 150);
});

els.resetBtn.addEventListener('click', () => {
  const meta = state.payload?.meta;
  state.service = 'all';
  state.search = '';
  els.searchInput.value = '';
  if (meta) {
    state.startDate = meta.minDate;
    state.endDate = meta.maxDate;
  }
  refresh();
});

els.tabBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.metric = btn.dataset.metric;
    els.tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
    if (state.payload) renderChart(state.payload.daily);
  });
});

els.tableHeaders.forEach((th) => {
  th.addEventListener('click', () => {
    const col = th.dataset.sort;
    if (state.sortBy === col) {
      state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      state.sortBy = col;
      state.sortDir = col === 'service' || col === 'status' ? 'asc' : 'desc';
    }
    if (state.payload) renderTable(state.payload.services);
  });
});

refresh();
