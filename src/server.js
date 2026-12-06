import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanUsageData, queryUsageData } from './dataProcessor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function loadDataset(dataPath = path.join(ROOT_DIR, 'service-usage.json')) {
  const rawText = fs.readFileSync(dataPath, 'utf-8');
  const rawRows = JSON.parse(rawText);
  return cleanUsageData(rawRows);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveStaticFile(res, publicDir, requestPath) {
  const safeRelative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const resolved = path.resolve(publicDir, safeRelative);
  const baseWithSep = publicDir.endsWith(path.sep) ? publicDir : `${publicDir}${path.sep}`;

  if (resolved !== publicDir && !resolved.startsWith(baseWithSep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, { error: 'Failed to read asset' });
      }
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

export function createServer({
  cleanedData = loadDataset(),
  publicDir = path.join(ROOT_DIR, 'public'),
} = {}) {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        rowsLoaded: cleanedData.counts.cleanedRowCount,
        rawRowCount: cleanedData.counts.rawRowCount,
      });
      return;
    }

    if (pathname === '/api/usage') {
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
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API endpoint not found' });
      return;
    }

    serveStaticFile(res, path.resolve(publicDir), pathname);
  });
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  const port = Number(process.env.PORT) || 3000;
  const cleanedData = loadDataset();
  const server = createServer({ cleanedData });

  server.listen(port, () => {
    console.log(
      `Ops Triage Dashboard running at http://localhost:${port} (${cleanedData.counts.cleanedRowCount} cleaned rows from ${cleanedData.counts.rawRowCount} raw)`
    );
  });
}
