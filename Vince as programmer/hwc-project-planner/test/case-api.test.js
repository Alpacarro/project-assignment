import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('case API persists snapshots, reports failures and serves cache across restart without blocking inventory', async (t) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const fixture = await mkdtemp(path.join(tmpdir(), 'hwc-case-api-'));
  let child;
  let fail = true;
  const snapshot = { generatedAt: '2026-11-02T00:00:00Z', cases: [], packages: [] };
  const source = createServer((req, res) => {
    assert.equal(req.url, '/api/planner/case-data');
    res.writeHead(fail ? 503 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(fail ? { error: 'Source unavailable' } : snapshot));
  });
  const stop = async () => {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  };
  t.after(async () => {
    await stop();
    await new Promise((resolve) => source.close(resolve));
    await rm(fixture, { recursive: true, force: true });
  });
  for (const file of [
    'server.js', 'server/cases.js', 'server/dataset.js', 'server/projects.js',
    'public/lib/scope.js', 'public/lib/room.js', 'public/lib/grid-route.js', 'public/layouts/hwc-new-room.json',
  ]) {
    const target = path.join(fixture, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(root, file), target);
  }
  await writeFile(path.join(fixture, 'package.json'), '{"type":"module"}');
  await mkdir(path.join(fixture, 'data'));
  await writeFile(path.join(fixture, 'data', 'dataset.json'), '{"items":[],"fixture":true}');
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  const sourceUrl = `http://127.0.0.1:${source.address().port}`;
  let base;
  const start = async () => {
    const reserve = createServer();
    reserve.listen(0, '127.0.0.1');
    await once(reserve, 'listening');
    const port = reserve.address().port;
    await new Promise((resolve) => reserve.close(resolve));
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server.js'], {
      cwd: fixture, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), HW_MAP_URL: sourceUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error(`Planner did not start: ${output}`)), 15000);
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('HWC Project Planner on')) { clearTimeout(timer); resolve(); }
      });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.once('error', (err) => { clearTimeout(timer); reject(err); });
      child.once('exit', () => { clearTimeout(timer); reject(new Error(output)); });
    });
  };
  await start();
  let res = await fetch(`${base}/api/case-data`);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /HTTP 503/);
  assert.equal((await (await fetch(`${base}/api/dataset`)).json()).fixture, true);
  fail = false;
  res = await fetch(`${base}/api/case-data?refresh=1`);
  assert.deepEqual(await res.json(), snapshot);
  const cached = await readFile(path.join(fixture, 'data', 'case-data.json'), 'utf8');
  assert.deepEqual(JSON.parse(cached), snapshot);
  await stop();
  fail = true;
  await start();
  res = await fetch(`${base}/api/case-data`);
  assert.deepEqual(await res.json(), snapshot);
  res = await fetch(`${base}/api/case-data?refresh=1`);
  assert.equal(res.status, 200);
  assert.match(decodeURIComponent(res.headers.get('X-Data-Warning')), /refresh failed.*cached snapshot/);
  assert.deepEqual(await res.json(), snapshot);
  assert.equal(await readFile(path.join(fixture, 'data', 'case-data.json'), 'utf8'), cached);
  assert.match((await (await fetch(`${base}/api/status`)).json()).cases.lastError, /503/);
  fail = false;
  res = await fetch(`${base}/api/case-data?refresh=1`);
  assert.equal(res.headers.get('X-Data-Warning'), null);
  assert.equal((await (await fetch(`${base}/api/status`)).json()).cases.lastError, null);
});

test('pilot observations are cleaned and invalid measurements are rejected', async () => {
  const { checkObservations } = await import('../server/projects.js');
  const [o] = checkObservations([{ barcode: ' B1 ', retrievalSec: '42', blockersMoved: 2, condition: 'minor', difficulty: 4, notes: 'x'.repeat(2000), extra: 1 }]);
  assert.equal(o.barcode, 'B1');
  assert.equal(o.retrievalSec, 42);
  assert.equal(o.returnSec, null);
  assert.equal(o.notes.length, 1000);
  assert.ok(o.id && !('extra' in o));
  assert.throws(() => checkObservations([{ difficulty: 6 }]), /difficulty/);
  assert.throws(() => checkObservations([{ blockersMoved: 1.5 }]), /blocking/);
  assert.throws(() => checkObservations([{ condition: 'broken' }]), /condition/);
  assert.throws(() => checkObservations({}), /list/);
});
