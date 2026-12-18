import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchDataset } from './server/dataset.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const CACHE = path.join(ROOT, 'data', 'dataset.json');
const PORT = Number(process.env.PORT ?? 5180);
const HOST = process.env.HOST ?? '127.0.0.1';
const SOURCES = {
  hwMapUrl: process.env.HW_MAP_URL ?? 'http://127.0.0.1:5173',
  retrievalUrl: process.env.RETRIEVAL_URL ?? 'http://127.0.0.1:4000',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

let cached = null; // serialized JSON string
let refreshing = null;
let lastError = null;

async function loadCache() {
  try {
    cached = await readFile(CACHE, 'utf8');
  } catch {
    cached = null;
  }
}

function refresh() {
  refreshing ??= (async () => {
    try {
      const ds = await fetchDataset(SOURCES);
      const text = JSON.stringify(ds);
      await mkdir(path.dirname(CACHE), { recursive: true });
      await writeFile(CACHE, text);
      cached = text;
      lastError = null;
    } catch (err) {
      lastError = err.message;
      throw err;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

function send(res, status, body, type = TYPES['.json']) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/status') {
    return send(res, 200, JSON.stringify({ hasData: !!cached, refreshing: !!refreshing, lastError, sources: SOURCES }));
  }
  if (url.pathname === '/api/dataset') {
    const wantRefresh = url.searchParams.get('refresh') === '1';
    if (wantRefresh || !cached) {
      try {
        await refresh();
      } catch (err) {
        if (!cached) return send(res, 502, JSON.stringify({ error: `Could not load source data: ${err.message}` }));
        res.setHeader('X-Data-Warning', encodeURIComponent(`Refresh failed, serving cached snapshot: ${err.message}`));
      }
    }
    return send(res, 200, cached);
  }
  return send(res, 404, JSON.stringify({ error: 'Not found' }));
}

async function handleStatic(res, url) {
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const body = await readFile(file);
    send(res, 200, body, TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

await loadCache();
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await handleStatic(res, url);
    } catch (err) {
      send(res, 500, JSON.stringify({ error: err.message }));
    }
  })
  .listen(PORT, HOST, () => {
    console.log(`HWC Room Planner on http://${HOST}:${PORT}  (cache: ${cached ? 'yes' : 'none'})`);
  });
