import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchDataset } from './server/dataset.js';
import { ProjectStore, HttpError } from './server/projects.js';
import { fetchCaseData, validateCaseData } from './server/cases.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const CACHE = path.join(ROOT, 'data', 'dataset.json');
const CASE_CACHE = path.join(ROOT, 'data', 'case-data.json');
const PORT = Number(process.env.PORT ?? 5181);
const HOST = process.env.HOST ?? '127.0.0.1';
const SOURCES = {
  hwMapUrl: process.env.HW_MAP_URL ?? 'http://127.0.0.1:5173',
  retrievalUrl: process.env.RETRIEVAL_URL ?? 'http://127.0.0.1:4000',
};
const MAX_BODY = 2 * 1024 * 1024;

const projects = new ProjectStore(path.join(ROOT, 'data', 'projects'), path.join(PUBLIC, 'layouts', 'hwc-new-room.json'));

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
let caseCached = null;
let caseRefreshing = null;
let caseError = null;

async function loadCaseCache() {
  try {
    const text = await readFile(CASE_CACHE, 'utf8');
    validateCaseData(JSON.parse(text));
    caseCached = text;
  } catch (err) {
    if (err.code !== 'ENOENT') {
      caseError = `Could not read case cache: ${err.message}`;
      console.error(caseError);
    }
  }
}

function refreshCases() {
  caseRefreshing ??= (async () => {
    try {
      const text = JSON.stringify(await fetchCaseData(SOURCES.hwMapUrl));
      await mkdir(path.dirname(CASE_CACHE), { recursive: true });
      await writeFile(CASE_CACHE, text);
      caseCached = text;
      caseError = null;
    } catch (err) {
      caseError = err.message;
      throw err;
    } finally {
      caseRefreshing = null;
    }
  })();
  return caseRefreshing;
}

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

const sendJson = (res, status, obj) => send(res, status, JSON.stringify(obj));

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'The request is too large (max 2 MB).');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
}

async function handleProjects(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'projects', id?]
  const id = parts[2] ? decodeURIComponent(parts[2]) : null;
  if (!id) {
    if (req.method === 'GET') return sendJson(res, 200, await projects.list());
    if (req.method === 'POST') return sendJson(res, 201, await projects.create(await readBody(req)));
  } else {
    if (req.method === 'GET') return sendJson(res, 200, await projects.get(id));
    if (req.method === 'PUT') return sendJson(res, 200, await projects.update(id, await readBody(req)));
    if (req.method === 'DELETE') {
      await projects.remove(id);
      return sendJson(res, 200, { ok: true });
    }
  }
  throw new HttpError(405, 'Method not allowed.');
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/status') {
    return sendJson(res, 200, { hasData: !!cached, refreshing: !!refreshing, lastError, sources: SOURCES,
      cases: { hasData: !!caseCached, refreshing: !!caseRefreshing, lastError: caseError } });
  }
  if (url.pathname === '/api/case-data') {
    if (url.searchParams.get('refresh') === '1' || !caseCached) {
      try {
        await refreshCases();
      } catch (err) {
        if (!caseCached) return sendJson(res, 502, { error: `Could not load cases: ${err.message}` });
        res.setHeader('X-Data-Warning', encodeURIComponent(`Case refresh failed; showing cached snapshot: ${err.message}`));
      }
    }
    return send(res, 200, caseCached);
  }
  if (url.pathname === '/api/dataset') {
    const wantRefresh = url.searchParams.get('refresh') === '1';
    if (wantRefresh || !cached) {
      try {
        await refresh();
      } catch (err) {
        if (!cached) return sendJson(res, 502, { error: `Could not load source data: ${err.message}` });
        res.setHeader('X-Data-Warning', encodeURIComponent(`Refresh failed, serving cached snapshot: ${err.message}`));
      }
    }
    return send(res, 200, cached);
  }
  if (url.pathname === '/api/projects' || url.pathname.startsWith('/api/projects/')) return handleProjects(req, res, url);
  return sendJson(res, 404, { error: 'Not found' });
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
await loadCaseCache();
await projects.init();
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await handleStatic(res, url);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, details: err.details });
      console.error(err);
      sendJson(res, 500, { error: err.message });
    }
  })
  .listen(PORT, HOST, () => {
    console.log(`HWC Project Planner on http://${HOST}:${PORT}  (data cache: ${cached ? 'yes' : 'none'})`);
  });
