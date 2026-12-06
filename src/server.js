import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getCachedDataset,
  handleHealth,
  handleUsage,
  loadDataset,
  sendJson,
} from './apiHandlers.js';

export { loadDataset };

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

function resolvePublicDir(customPublicDir) {
  if (customPublicDir) return path.resolve(customPublicDir);
  const fromRoot = path.join(ROOT_DIR, 'public');
  return fs.existsSync(fromRoot) ? fromRoot : path.join(process.cwd(), 'public');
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

export function createRequestHandler({ cleanedData, publicDir } = {}) {
  const resolvedPublicDir = resolvePublicDir(publicDir);

  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      handleHealth(req, res, cleanedData ?? getCachedDataset());
      return;
    }

    if (pathname === '/api/usage') {
      handleUsage(req, res, cleanedData ?? getCachedDataset());
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API endpoint not found' });
      return;
    }

    serveStaticFile(res, resolvedPublicDir, pathname);
  };
}

export function createServer(options = {}) {
  const cleanedData = options.cleanedData ?? loadDataset();
  return http.createServer(
    createRequestHandler({ cleanedData, publicDir: options.publicDir })
  );
}

const requestHandler = createRequestHandler();
export default requestHandler;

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
