import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('bulk box assignment API', async (t) => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const fixture = mkdtempSync(join(tmpdir(), 'ws-map-bulk-test-'))
  let child
  let db
  t.after(async () => {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    db?.close()
    rmSync(fixture, { recursive: true, force: true })
  })
  mkdirSync(join(fixture, 'server'))
  mkdirSync(join(fixture, 'data'))
  copyFileSync(join(root, 'server', 'index.js'), join(fixture, 'server', 'index.js'))
  copyFileSync(join(root, 'server', 'sampling-retrieval.js'), join(fixture, 'server', 'sampling-retrieval.js'))
  copyFileSync(join(root, 'server', 'shelf-cases.js'), join(fixture, 'server', 'shelf-cases.js'))
  copyFileSync(join(root, 'server', 'adi-inventory.js'), join(fixture, 'server', 'adi-inventory.js'))
  copyFileSync(join(root, 'server', 'small-shelves.js'), join(fixture, 'server', 'small-shelves.js'))
  copyFileSync(join(root, 'server', 'large-case-analysis.js'), join(fixture, 'server', 'large-case-analysis.js'))
  copyFileSync(join(root, 'server', 'hardware-scope.js'), join(fixture, 'server', 'hardware-scope.js'))
  mkdirSync(join(fixture, 'src'))
  copyFileSync(join(root, 'src', 'case-sizing.ts'), join(fixture, 'src', 'case-sizing.ts'))
  symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(fixture, 'package.json'), '{"type":"module"}')
  writeFileSync(join(fixture, '.env'), 'DB_HOST=127.0.0.1\nDB_USER=test\nDB_PASSWORD=test\nDB_NAME=test\n')
  db = new DatabaseSync(join(fixture, 'data', 'inventory.sqlite'))
  db.exec(`
    CREATE TABLE flagged_hardware (
      id INTEGER PRIMARY KEY AUTOINCREMENT, barcode TEXT NOT NULL UNIQUE COLLATE NOCASE,
      flagged_at TEXT NOT NULL
    );
    INSERT INTO flagged_hardware (barcode, flagged_at) VALUES ('Legacy-Missing', '2026-01-01T00:00:00Z');
    CREATE TABLE inventory (
      id INTEGER PRIMARY KEY, barcode TEXT NOT NULL, name TEXT NOT NULL,
      type TEXT NOT NULL, system TEXT NOT NULL, location TEXT NOT NULL,
      cabinet TEXT NOT NULL, drawer TEXT NOT NULL, slot TEXT NOT NULL,
      site TEXT NOT NULL, ws_ft TEXT NOT NULL
    );
  `)
  const insert = db.prepare("INSERT INTO inventory VALUES (?, ?, ?, '', '', '', '', '', '', 'THAILAND', 'WS')")
  ;['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach((barcode, index) => insert.run(index + 1, barcode, `Hardware ${barcode}`))

  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolveClose) => socket.close(resolveClose))
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: fixture, env: { ...process.env, WS_MAP_API_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise((resolveReady, reject) => {
    let output = ''
    const timer = setTimeout(() => reject(new Error(`API startup timed out: ${output}`)), 15000)
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('Inventory API listening')) { clearTimeout(timer); resolveReady() }
    })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.once('exit', () => { clearTimeout(timer); reject(new Error(`API exited: ${output}`)) })
  })
  db.exec(`
    INSERT INTO hardware_cases (name, box_code, shape, dim_a, dim_b, dim_c, volume_mm3, updated_at)
    VALUES ('Rectangle', 'R1', 'rectangle', 100, 80, 50, 400000, 'test'),
           ('Cylinder', 'C1', 'cylinder', 20, NULL, 30, 9424.78, 'test');
  `)
  async function request(path, body, method = 'POST') {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const bulk = (body) => request('/api/hardware-data/bulk', body)
  const packageCount = () => db.prepare('SELECT COUNT(*) AS count FROM storage_packages').get().count

  await t.test('legacy flags survive the reason-column migration', async () => {
    const listed = await request('/api/flagged-hardware', undefined, 'GET')
    assert.equal(listed.status, 200)
    assert.equal(listed.data.length, 1)
    assert.deepEqual(listed.data[0], {
      id: 1, barcode: 'Legacy-Missing', reason: 'Hardware barcode not found.', flaggedAt: '2026-01-01T00:00:00Z', adiMatch: null,
    })
    await request('/api/flagged-hardware/1', undefined, 'DELETE')
  })
  await t.test('missing hardware flags validate, deduplicate, persist, list and remove', async () => {
    assert.deepEqual((await request('/api/flagged-hardware', undefined, 'GET')).data, [])
    for (const body of [{}, { barcode: '' }, { barcode: ' ' }, { barcode: 123 }]) {
      assert.equal((await request('/api/flagged-hardware', body)).status, 400)
    }
    assert.equal((await request('/api/flagged-hardware', { barcode: 'a' })).status, 409)
    const first = await request('/api/flagged-hardware', { barcode: ' Missing-01 ' })
    assert.equal(first.status, 201)
    assert.equal(first.data.barcode, 'Missing-01')
    assert.equal(first.data.reason, 'Hardware barcode not found.')
    assert.ok(!Number.isNaN(Date.parse(first.data.flaggedAt)))
    const duplicate = await request('/api/flagged-hardware', { barcode: 'missing-01' })
    assert.equal(duplicate.status, 200)
    assert.deepEqual(duplicate.data, first.data)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM flagged_hardware').get().count, 1)
    const persisted = new DatabaseSync(join(fixture, 'data', 'inventory.sqlite'))
    try {
      assert.equal(persisted.prepare('SELECT barcode FROM flagged_hardware').get().barcode, 'Missing-01')
    } finally { persisted.close() }
    const second = await request('/api/flagged-hardware', { barcode: 'Missing-02' })
    const listed = await request('/api/flagged-hardware', undefined, 'GET')
    assert.deepEqual(listed.data.map((flag) => flag.id), [second.data.id, first.data.id])
    assert.equal((await request('/api/flagged-hardware/not-an-id', undefined, 'DELETE')).status, 400)
    assert.equal((await request('/api/flagged-hardware/9999', undefined, 'DELETE')).status, 404)
    assert.equal((await request(`/api/flagged-hardware/${first.data.id}`, undefined, 'DELETE')).status, 200)
    assert.equal((await request('/api/flagged-hardware', undefined, 'GET')).data.length, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory').get().count, 8)
    assert.equal(packageCount(), 0)
    await request(`/api/flagged-hardware/${second.data.id}`, undefined, 'DELETE')
  })

  await t.test('rejects invalid box types and barcode lists without writes', async () => {
    for (const body of [
      { caseId: 999, barcodes: ['A'] }, { caseId: '', barcodes: ['A'] },
      { caseId: 1.5, barcodes: ['A'] }, { caseId: 1, barcodes: [] },
      { caseId: 1, barcodes: 'A' }, { caseId: 1, barcodes: [42] },
      { caseId: 1, barcodes: [' '] }, { caseId: 1 },
    ]) assert.equal((await bulk(body)).status, 400)
    assert.equal(packageCount(), 0)
  })
  await t.test('creates separate packages, ignores duplicate scans and persists dimensions', async () => {
    const result = await bulk({ caseId: 1, barcodes: [' A ', 'a', 'B'] })
    assert.equal(result.status, 201)
    assert.equal(result.data.packages.length, 2)
    assert.notEqual(result.data.packages[0].packageCode, result.data.packages[1].packageCode)
    assert.deepEqual(result.data.packages.map((row) => row.barcode), ['A', 'B'])
    assert.equal(packageCount(), 2)
    for (const row of db.prepare('SELECT * FROM storage_packages').all()) {
      assert.equal(row.case_id, 1)
      assert.equal(row.gross_weight_kg, null)
      assert.deepEqual([row.length_mm, row.width_mm, row.height_mm, row.volume_mm3], [100, 80, 50, 400000])
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM package_members WHERE package_id = ?').get(row.id).count, 1)
      assert.equal(db.prepare('SELECT case_id FROM hardware_physical_data WHERE barcode = ?').get(row.primary_barcode).case_id, 1)
    }
  })
  await t.test('reports all conflicts and unknown barcodes, saving nothing', async () => {
    const before = db.prepare('SELECT * FROM storage_packages').all()
    const result = await bulk({ caseId: 2, barcodes: ['C', 'a', 'MISSING', 'B'] })
    assert.equal(result.status, 409)
    assert.deepEqual(result.data.issues.map((row) => row.barcode), ['A', 'MISSING', 'B'])
    assert.deepEqual(db.prepare('SELECT * FROM storage_packages').all(), before)
    assert.equal(db.prepare("SELECT * FROM package_members WHERE barcode = 'C'").get(), undefined)
  })
  await t.test('bulk flags preserve server-verified reasons for all problem types and reject valid hardware', async () => {
    assert.equal((await request('/api/flagged-hardware', { barcode: 'C', source: 'bulk' })).status, 409)
    assert.equal((await request('/api/flagged-hardware', { barcode: 'C', source: 'invalid' })).status, 400)
    const assigned = await request('/api/flagged-hardware', { barcode: 'a', source: 'bulk', reason: 'Untrusted reason' })
    assert.equal(assigned.status, 201)
    assert.equal(assigned.data.barcode, 'A')
    assert.equal(assigned.data.reason, 'Hardware already belongs to a package.')
    assert.equal((await request('/api/flagged-hardware', { barcode: 'A', source: 'bulk' })).status, 200)
    const missing = await request('/api/flagged-hardware', { barcode: 'Bulk-Missing', source: 'bulk' })
    assert.equal(missing.data.reason, 'Hardware barcode not found.')
    db.prepare("INSERT INTO hardware_physical_data (barcode, weight_kg, updated_at) VALUES ('F', 2, 'test')").run()
    try {
      const rejected = await bulk({ caseId: 1, barcodes: ['C', 'F'] })
      assert.equal(rejected.status, 409)
      assert.equal(rejected.data.issues[0].barcode, 'F')
      assert.equal(rejected.data.issues[0].error, 'Hardware already has saved physical data.')
      const physical = await request('/api/flagged-hardware', { barcode: 'f', source: 'bulk' })
      assert.equal(physical.status, 201)
      assert.equal(physical.data.reason, 'Hardware already has saved physical data.')
      assert.equal(db.prepare("SELECT weight_kg FROM hardware_physical_data WHERE barcode = 'F'").get().weight_kg, 2)
    } finally {
      db.exec("DELETE FROM hardware_physical_data WHERE barcode = 'F'")
    }
    const listed = await request('/api/flagged-hardware', undefined, 'GET')
    assert.equal(listed.data.length, 3)
    assert.ok(listed.data.every((flag) => flag.reason))
    for (const flag of listed.data) await request(`/api/flagged-hardware/${flag.id}`, undefined, 'DELETE')
    assert.equal(packageCount(), 2)
  })
  await t.test('cylinder matches single-package bounding dimensions and leaves weight blank', async () => {
    assert.equal((await bulk({ caseId: 2, barcodes: ['C'] })).status, 201)
    const result = await request('/api/hardware-data/c', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.deepEqual(
      [result.data.physicalData.lengthMm, result.data.physicalData.widthMm, result.data.physicalData.heightMm, result.data.physicalData.volumeMm3, result.data.physicalData.weightKg],
      [20, 20, 30, 12000, null],
    )
  })
  await t.test('preserves single-package editing and rejects attached hardware in bulk', async () => {
    const result = await request('/api/hardware-data/D', {
      caseId: 1, weightKg: 3, lengthMm: 100, widthMm: 80, heightMm: 50, attachedBarcodes: ['E'],
    }, 'PUT')
    assert.equal(result.status, 200)
    assert.equal(result.data.package.members.length, 2)
    const before = packageCount()
    const rejected = await bulk({ caseId: 2, barcodes: ['F', 'e'] })
    assert.equal(rejected.status, 409)
    assert.equal(rejected.data.issues[0].barcode, 'E')
    assert.equal(packageCount(), before)
    assert.equal(db.prepare("SELECT gross_weight_kg FROM storage_packages WHERE primary_barcode = 'D'").get().gross_weight_kg, 3)
  })
  await t.test('documentation counts assigned cases overall and by type, not attached members', async () => {
    db.exec(`
      UPDATE inventory SET cabinet = 'WS1';
      UPDATE inventory SET type = 'PROBECARD' WHERE barcode IN ('A', 'B', 'F');
      UPDATE inventory SET type = 'LOADBOARD' WHERE barcode IN ('C', 'D', 'E', 'G', 'H');
    `)
    const result = await request('/api/documentation-status', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.deepEqual(result.data.hardware, {
      total: 7, caseIdentified: 4, smallClass: 0, caseRemaining: 3, weightDocumented: 1, weightRemaining: 6,
    })
    const probe = result.data.types.find((row) => row.category === 'Probecard')
    const load = result.data.types.find((row) => row.category === 'Loadboard')
    assert.deepEqual([probe.total, probe.caseIdentified, probe.caseRemaining, probe.differentBoxes], [3, 2, 1, 1])
    assert.deepEqual([load.total, load.caseIdentified, load.caseRemaining, load.differentBoxes], [4, 2, 2, 2])
    const unassigned = await request('/api/hardware-data/F', {
      caseId: null, weightKg: '', lengthMm: '', widthMm: '', heightMm: '',
    }, 'PUT')
    assert.equal(unassigned.status, 200)
    assert.equal((await request('/api/documentation-status', undefined, 'GET')).data.hardware.caseIdentified, 4)
    db.exec("UPDATE storage_packages SET case_id = 999 WHERE primary_barcode = 'F'")
    assert.equal((await request('/api/documentation-status', undefined, 'GET')).data.hardware.caseIdentified, 4)
  })
  await t.test('documentation groups cabinets using tray locations and package-based counts, in-scope cabinets only', async () => {
    db.exec(`
      UPDATE inventory SET cabinet = 'WS2' WHERE barcode IN ('A', 'B');
      UPDATE inventory SET cabinet = 'WS10' WHERE barcode IN ('C', 'D');
      UPDATE inventory SET cabinet = 'ATTACHED-ONLY' WHERE barcode = 'E';
      UPDATE inventory SET cabinet = 'ws2' WHERE barcode = 'F';
      UPDATE inventory SET cabinet = 'KGU1' WHERE barcode = 'H';
      INSERT INTO storage_trays (tray_code, cabinet, drawer, tray_number, updated_at)
      VALUES ('TEST-TRAY', 'WS3', '1', '1', 'test');
      INSERT INTO tray_packages (tray_id, package_id, added_at)
      SELECT last_insert_rowid(), id, 'test' FROM storage_packages WHERE primary_barcode = 'D';
    `)
    const result = await request('/api/documentation-status', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.deepEqual(result.data.cabinets, [
      { cabinet: 'WS1', total: 1, caseIdentified: 0, smallClass: 0, weightDocumented: 0, dimensionDocumented: 0, caseRemaining: 1, weightRemaining: 1, dimensionRemaining: 1 },
      { cabinet: 'WS2', total: 3, caseIdentified: 2, smallClass: 0, weightDocumented: 0, dimensionDocumented: 2, caseRemaining: 1, weightRemaining: 3, dimensionRemaining: 1 },
      { cabinet: 'WS3', total: 1, caseIdentified: 1, smallClass: 0, weightDocumented: 1, dimensionDocumented: 1, caseRemaining: 0, weightRemaining: 0, dimensionRemaining: 0 },
      { cabinet: 'WS10', total: 1, caseIdentified: 1, smallClass: 0, weightDocumented: 0, dimensionDocumented: 1, caseRemaining: 0, weightRemaining: 1, dimensionRemaining: 0 },
    ])
    assert.equal(result.data.cabinets.reduce((sum, item) => sum + item.total, 0), result.data.hardware.total)
    assert.equal(result.data.cabinets.reduce((sum, item) => sum + item.caseIdentified, 0), result.data.hardware.caseIdentified)
    assert.equal(result.data.cabinets.reduce((sum, item) => sum + item.weightDocumented, 0), result.data.hardware.weightDocumented)
  })
  await t.test('planner export includes cases, shared package members, dimensions and tray overrides without writes', async () => {
    const before = packageCount()
    const result = await request('/api/planner/case-data', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.ok(Number.isFinite(Date.parse(result.data.generatedAt)))
    assert.equal(result.data.cases.length, 2)
    assert.equal(result.data.packages.length, before)
    const shared = result.data.packages.find((p) => p.primaryBarcode === 'D')
    assert.deepEqual(shared.members.map((m) => m.barcode), ['D', 'E'])
    assert.deepEqual([shared.lengthMm, shared.widthMm, shared.heightMm, shared.weightKg], [100, 80, 50, 3])
    assert.deepEqual(shared.tray, { code: 'TEST-TRAY', cabinet: 'WS3', drawer: '1' })
    assert.equal(shared.members.find((m) => m.barcode === 'E').cabinet, 'ATTACHED-ONLY')
    assert.equal(packageCount(), before)
  })
  await t.test('measurement graphs include volume-only and weight-only packages independently', async () => {
    let result = await request('/api/documentation-status', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.deepEqual(result.data.measurementPoints.map((point) => point.barcode).sort(), ['A', 'B', 'C', 'D'])
    assert.deepEqual(result.data.measurementPoints.find((point) => point.barcode === 'D'), {
      packageCode: db.prepare("SELECT package_code FROM storage_packages WHERE primary_barcode = 'D'").get().package_code,
      barcode: 'D', name: 'Hardware D', category: 'Loadboard', volumeCm3: 400, weightKg: 3,
    })
    assert.equal(result.data.measurementPoints.find((point) => point.barcode === 'A').weightKg, null)
    const original = db.prepare("SELECT id, gross_weight_kg, volume_mm3 FROM storage_packages WHERE primary_barcode IN ('A', 'B', 'C')").all()
    try {
      db.exec(`
        UPDATE storage_packages SET gross_weight_kg = 0, volume_mm3 = 0 WHERE primary_barcode = 'A';
        UPDATE storage_packages SET gross_weight_kg = 5, volume_mm3 = NULL WHERE primary_barcode = 'B';
        UPDATE storage_packages SET gross_weight_kg = -1 WHERE primary_barcode = 'C';
      `)
      result = await request('/api/documentation-status', undefined, 'GET')
      assert.deepEqual(result.data.measurementPoints.map((point) => point.barcode).sort(), ['A', 'B', 'C', 'D'])
      assert.deepEqual(result.data.measurementPoints.filter((point) => point.volumeCm3 !== null).map((point) => point.barcode).sort(), ['A', 'C', 'D'])
      assert.deepEqual(result.data.measurementPoints.filter((point) => point.weightKg !== null).map((point) => point.barcode).sort(), ['A', 'B', 'D'])
      const zero = result.data.measurementPoints.find((point) => point.barcode === 'A')
      assert.equal(zero.volumeCm3, 0)
      assert.equal(zero.weightKg, 0)
      assert.equal(zero.category, 'Probecard')
      db.exec("UPDATE storage_packages SET volume_mm3 = 123456, gross_weight_kg = 2.5 WHERE primary_barcode = 'B'")
      result = await request('/api/documentation-status', undefined, 'GET')
      const saved = result.data.measurementPoints.find((point) => point.barcode === 'B')
      assert.equal(saved.volumeCm3, 123.456)
      assert.equal(saved.weightKg, 2.5)
    } finally {
      const restore = db.prepare('UPDATE storage_packages SET gross_weight_kg = ?, volume_mm3 = ? WHERE id = ?')
      for (const row of original) restore.run(row.gross_weight_kg, row.volume_mm3, row.id)
    }
  })
  await t.test('rolls back every write on a mid-batch database failure', async () => {
    const before = packageCount()
    db.exec("CREATE TRIGGER fail_batch BEFORE INSERT ON hardware_physical_data WHEN NEW.barcode = 'H' BEGIN SELECT RAISE(ABORT, 'test failure'); END;")
    assert.equal((await bulk({ caseId: 1, barcodes: ['G', 'H'] })).status, 500)
    assert.equal(packageCount(), before)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM package_members WHERE barcode IN ('G', 'H')").get().count, 0)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM hardware_physical_data WHERE barcode IN ('G', 'H')").get().count, 0)
    db.exec('DROP TRIGGER fail_batch')
    assert.equal((await bulk({ caseId: 1, barcodes: ['G', 'H'] })).status, 201)
  })
  await t.test('entire shelf adds only the unmatched hardware on that shelf', async () => {
    const add = db.prepare("INSERT INTO inventory VALUES (?, ?, ?, 'PROBECARD', '', '', ?, ?, ?, 'THAILAND', 'WS')")
    add.run(101, 'S1', 'Shelf one', 'WS9', '3', '1')
    add.run(102, 'S2', 'Shelf two', 'WS9', '3', '2')
    add.run(103, 's3', 'Shelf three', 'ws9', '3', '3')
    add.run(104, 'S4', 'Other shelf', 'WS9', '4', '1')
    assert.equal((await bulk({ caseId: 2, barcodes: ['S2'] })).status, 201)
    const shelf = (body) => request('/api/hardware-data/shelf', body)

    for (const body of [{ caseId: 1 }, { caseId: 1, cabinet: 'WS9' }, { caseId: 999, cabinet: 'WS9', drawer: '3' }]) {
      assert.equal((await shelf(body)).status, 400)
    }
    assert.equal((await shelf({ caseId: 1, cabinet: 'WS9', drawer: '99' })).status, 404)

    const preview = await request('/api/hardware-data/shelf?cabinet=WS9&drawer=3', undefined, 'GET')
    assert.equal(preview.status, 200)
    assert.deepEqual(preview.data.hardware.map((row) => [row.barcode, row.matched]), [['S1', false], ['S2', true], ['s3', false]])
    const listed = (await request('/api/hardware-data/shelves', undefined, 'GET')).data.find((row) => row.cabinet === 'WS9' && row.drawer === '3')
    assert.deepEqual({ total: listed.total, unmatched: listed.unmatched }, { total: 3, unmatched: 2 })

    const s2Before = db.prepare("SELECT p.case_id AS caseId, p.package_code AS code FROM package_members m JOIN storage_packages p ON p.id = m.package_id WHERE m.barcode = 'S2'").get()
    const result = await shelf({ caseId: 1, cabinet: 'ws9', drawer: '3' })
    assert.equal(result.status, 201)
    assert.deepEqual(result.data.packages.map((item) => item.barcode).sort(), ['S1', 's3'])
    assert.equal(result.data.skipped, 1)
    const caseOf = (barcode) => db.prepare('SELECT p.case_id AS caseId, p.package_code AS code FROM package_members m JOIN storage_packages p ON p.id = m.package_id WHERE m.barcode = ? COLLATE NOCASE').get(barcode)
    assert.equal(caseOf('S1').caseId, 1)
    assert.equal(caseOf('s3').caseId, 1)
    assert.deepEqual({ ...caseOf('S2') }, { ...s2Before })
    assert.equal(caseOf('S4'), undefined)
    assert.equal((await shelf({ caseId: 1, cabinet: 'WS9', drawer: '3' })).status, 409)

    const add2 = db.prepare("INSERT INTO inventory VALUES (?, ?, ?, 'PROBECARD', '', '', ?, ?, ?, 'THAILAND', 'WS')")
    add2.run(105, 'M1', 'Multi one', 'WS8', '1', '1')
    add2.run(106, 'M2', 'Multi two', 'WS8', '2', '1')
    assert.equal((await shelf({ caseId: 1, shelves: [] })).status, 400)
    assert.equal((await shelf({ caseId: 1, shelves: [{ cabinet: 'WS8', drawer: '1' }, { cabinet: 'WS8' }] })).status, 400)
    assert.equal((await shelf({ caseId: 1, shelves: [{ cabinet: 'WS8', drawer: '1' }, { cabinet: 'WS8', drawer: '77' }] })).status, 404)
    assert.equal(caseOf('M1'), undefined)
    const multi = await shelf({ caseId: 2, shelves: [{ cabinet: 'WS8', drawer: '1' }, { cabinet: 'ws8', drawer: '1' }, { cabinet: 'WS8', drawer: '2' }, { cabinet: 'WS9', drawer: '3' }, { cabinet: 'WS9', drawer: '4' }] })
    assert.equal(multi.status, 201)
    assert.deepEqual(multi.data.packages.map((item) => item.barcode).sort(), ['M1', 'M2', 'S4'])
    assert.equal(multi.data.skipped, 3)
    assert.equal(caseOf('M1').caseId, 2)
    assert.equal(caseOf('S1').caseId, 1)
  })
  await t.test('entire-shelf mode lists and matches located ADI-only hardware, using the hardware ID when there is no barcode', async () => {
    const adi = db.prepare(`INSERT INTO adi_inventory (hardware_id, barcode, pspecs, name, type, tester, status, status_changed, stock_position)
      VALUES (?, ?, 'L-1', ?, 'PRBCARD', 'LTX', 'TGWHSE1', NULL, ?)`)
    adi.run('P900', '', '(#1)', 'B1L1-WS7/2/1')
    adi.run('P901', 'ADI-77', '(#2)', 'B1L1-WS7/2/2')
    adi.run('P902', 'B', 'Maxim duplicate', 'B1L1-WS7/2/3')
    adi.run('P903', '', 'No shelf', 'B1L1-NEW')
    const listed = (await request('/api/hardware-data/shelves', undefined, 'GET')).data.find((row) => row.cabinet === 'WS7' && row.drawer === '2')
    assert.deepEqual({ total: listed.total, unmatched: listed.unmatched }, { total: 2, unmatched: 2 })
    const preview = await request('/api/hardware-data/shelf?cabinet=ws7&drawer=2', undefined, 'GET')
    assert.equal(preview.status, 200)
    assert.deepEqual(preview.data.hardware.map((row) => [row.barcode, row.source, row.matched]), [['P900', 'ADI', false], ['ADI-77', 'ADI', false]])
    const saved = await request('/api/hardware-data/shelf', { caseId: 1, cabinet: 'WS7', drawer: '2' })
    assert.equal(saved.status, 201)
    assert.deepEqual(saved.data.packages.map((item) => item.barcode).sort(), ['ADI-77', 'P900'])
    assert.equal((await request('/api/hardware-data/shelf?cabinet=WS7&drawer=2', undefined, 'GET')).data.hardware.every((row) => row.matched), true)
    const snapshot = (await request('/api/inventory', undefined, 'GET')).data.adiHardware
    assert.ok(snapshot.find((row) => row.adiHardwareId === 'P900').packageCode)
    assert.equal(snapshot.find((row) => row.adiHardwareId === 'P900').caseName, 'Rectangle')
    assert.equal((await bulk({ caseId: 1, barcodes: ['p901'] })).data.issues[0].error, 'Hardware already belongs to a package.')
    db.exec("DELETE FROM adi_inventory")
  })
  await t.test('documentation handles an empty inventory', async () => {
    db.exec('DELETE FROM inventory')
    const result = await request('/api/documentation-status', undefined, 'GET')
    assert.equal(result.status, 200)
    assert.deepEqual(result.data.hardware, {
      total: 0, caseIdentified: 0, smallClass: 0, caseRemaining: 0, weightDocumented: 0, weightRemaining: 0,
    })
    assert.deepEqual(result.data.types, [])
    assert.deepEqual(result.data.cabinets, [])
    assert.deepEqual(result.data.measurementPoints, [])
  })
})
