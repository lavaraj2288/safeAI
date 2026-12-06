import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUsageData, queryUsageData } from './dataProcessor.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_DATASET_URL = new URL('../service-usage.json', import.meta.url);

let cachedDataset = null;

export function loadDataset(dataPath) {
  const targetPath =
    dataPath ||
    (fs.existsSync(DEFAULT_DATASET_URL)
      ? fileURLToPath(DEFAULT_DATASET_URL)
      : path.join(process.cwd(), 'service-usage.json'));

  const rawText = fs.readFileSync(targetPath, 'utf-8');
  const rawRows = JSON.parse(rawText);
  return cleanUsageData(rawRows);
}

export function getCachedDataset() {
  if (!cachedDataset) {
    cachedDataset = loadDataset();
  }
  return cachedDataset;
}

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function handleHealth(req, res, cleanedData = getCachedDataset()) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  sendJson(res, 200, {
    status: 'ok',
    rowsLoaded: cleanedData.counts.cleanedRowCount,
    rawRowCount: cleanedData.counts.rawRowCount,
  });
}

export function handleUsage(req, res, cleanedData = getCachedDataset()) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const url = new URL(req.url || '/api/usage', 'http://localhost');
  const service = url.searchParams.get('service') || 'all';
  const startDate = url.searchParams.get('startDate') || '';
  const endDate = url.searchParams.get('endDate') || '';
  const search = url.searchParams.get('search') || '';

  if (startDate && !ISO_DATE_RE.test(startDate)) {
    sendJson(res, 400, { error: 'startDate must be YYYY-MM-DD' });
    return;
  }
  if (endDate && !ISO_DATE_RE.test(endDate)) {
    sendJson(res, 400, { error: 'endDate must be YYYY-MM-DD' });
    return;
  }
  if (startDate && endDate && startDate > endDate) {
    sendJson(res, 400, { error: 'startDate cannot be after endDate' });
    return;
  }

  const payload = queryUsageData(cleanedData, {
    service,
    startDate,
    endDate,
    search,
  });
  sendJson(res, 200, payload);
}
