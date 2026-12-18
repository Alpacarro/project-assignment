import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { ADI_INVENTORY_QUERY, adiDisplayName, createAdiInventory, parseStockPosition } from './adi-inventory.js'

test('prefixes the program spec only when the ADI name lacks it', () => {
  assert.equal(adiDisplayName('L-89978', '(#4)  (FM)'), 'L-89978 (#4) (FM)')
  assert.equal(adiDisplayName('L-77254', 'L-77254'), 'L-77254')
  assert.equal(adiDisplayName('P-13299', 'AD8207 P-13299'), 'AD8207 P-13299')
  assert.equal(adiDisplayName('PE013', ''), 'PE013')
})

test('parses the recognised ADI stock-position formats and leaves free text unlocated', () => {
  assert.deepEqual(parseStockPosition('B1L1-WS50/1/3'), { cabinet: 'WS50', drawer: '1', slot: '3' })
  assert.deepEqual(parseStockPosition('B1L1-CW4/9'), { cabinet: 'CW4', drawer: '9', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1-WS13/2b'), { cabinet: 'WS13', drawer: '2B', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1-WS61/4 (A4PC88027)'), { cabinet: 'WS61', drawer: '4', slot: '-' })
  assert.deepEqual(parseStockPosition('WS49 :1 :4 '), { cabinet: 'WS49', drawer: '1', slot: '4' })
  assert.deepEqual(parseStockPosition('WS53:3'), { cabinet: 'WS53', drawer: '3', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1-NEW/2'), { cabinet: 'NEW', drawer: '2', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1-NEW:11'), { cabinet: 'NEW', drawer: '11', slot: '-' })
  assert.deepEqual(parseStockPosition('NEW:9'), { cabinet: 'NEW', drawer: '9', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1-NEW1'), { cabinet: 'NEW', drawer: '1', slot: '-' })
  assert.deepEqual(parseStockPosition('B1L1- NEW/13'), { cabinet: 'NEW', drawer: '13', slot: '-' })
  for (const text of ['B1L1-NEW', 'B1L1- NEW', 'B1L1-New']) assert.deepEqual(parseStockPosition(text), { cabinet: 'NEW', drawer: '-', slot: '-' })
  for (const text of ['', 'B3L2 (M10)', 'L2B-G24', 'B1L1-WS/52/2', 'B1L1-KGU1/9/3 (553)', 'NEW T']) assert.equal(parseStockPosition(text), null)
})

test('the HMS query excludes correlation wafers and transfer / in-transit statuses', () => {
  assert.match(ADI_INVENTORY_QUERY, /NOT IN \('CORR WAFER'\)/)
  assert.match(ADI_INVENTORY_QUERY, /'TGXFER'/)
  assert.match(ADI_INVENTORY_QUERY, /'TGINTRAN'/)
})

test('locates ADI hardware, skips barcodes already in Maxim HWCDB and finds flagged identifiers', () => {
  const cache = new DatabaseSync(':memory:')
  cache.exec(`
    CREATE TABLE inventory (barcode TEXT NOT NULL);
    CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE hardware_cases (id INTEGER PRIMARY KEY, name TEXT, box_code TEXT);
    CREATE TABLE storage_packages (id INTEGER PRIMARY KEY, package_code TEXT, case_id INTEGER, gross_weight_kg REAL,
      length_mm REAL, width_mm REAL, height_mm REAL, volume_mm3 REAL);
    CREATE TABLE package_members (package_id INTEGER NOT NULL, barcode TEXT NOT NULL, role TEXT NOT NULL);
    CREATE TABLE storage_trays (id INTEGER PRIMARY KEY, tray_code TEXT, case_id INTEGER);
    CREATE TABLE tray_packages (tray_id INTEGER, package_id INTEGER);
    INSERT INTO inventory (barcode) VALUES ('A4PC86335');
    INSERT INTO hardware_cases VALUES (3, 'Jensen', '031');
    INSERT INTO storage_packages VALUES (1, 'HWP-000001', 3, NULL, 300, 200, 100, 6000000);
    INSERT INTO package_members VALUES (1, 'p11532', 'primary');
  `)
  const adi = createAdiInventory(cache, {})
  assert.equal(adi.configured, false)
  adi.replaceRows([
    { HardwareId: 'P05924', Barcode: 'a4pc86335', PSpecs: 'L-89580', HWName: 'X', Type: 'PRBCARD', Tester: 'LTX', Status: 'TGWHSE1', StockPosition: 'B1L1-WS50/1/3' },
    { HardwareId: 'P11532', Barcode: '', PSpecs: 'L-89978', HWName: '(#4)', Type: 'PRBCARD', Tester: 'LTX PROBE', Status: 'TGWHSE1', StockPosition: 'B1L1-CW2/3' },
    { HardwareId: 'T03697', Barcode: 'A4PC87711', PSpecs: 'L-86232', HWName: '(#P2)', Type: 'DUTBD', Tester: '', Status: 'TGSTAGING', StockPosition: 'B3L2 (M10)' },
  ])
  const rows = adi.snapshotRows()
  assert.deepEqual(rows.map((row) => row.adiHardwareId), ['P11532', 'T03697'])
  assert.ok(rows.every((row) => row.source === 'ADI' && row.id < 0))
  assert.deepEqual([rows[0].cabinet, rows[0].drawer, rows[0].slot], ['CW2', '3', '-'])
  assert.deepEqual([rows[1].cabinet, rows[1].drawer, rows[1].slot], ['', '', ''])
  assert.equal(rows[0].name, 'L-89978 (#4)')
  assert.equal(rows[0].location, 'TGWHSE1')
  assert.ok(adi.updatedAt())
  // ADI hardware without a barcode is packaged under its hardware ID.
  assert.deepEqual([rows[0].packageCode, rows[0].caseName, rows[0].packageRole], ['HWP-000001', 'Jensen', 'primary'])
  assert.equal(rows[1].packageCode, null)
  assert.deepEqual(adi.locatedRows().map((row) => [row.barcode, row.cabinet, row.drawer]), [['P11532', 'CW2', '3']])
  assert.equal(adi.identifierFor('p11532'), 'P11532')
  assert.equal(adi.identifierFor('a4pc87711'), 'A4PC87711')
  assert.equal(adi.identifierFor('A4PC86335'), null, 'barcodes already in Maxim HWCDB stay Maxim hardware')
  assert.equal(adi.identifierFor('UNKNOWN'), null)

  const found = adi.findByIdentifiers(['p11532', ' a4pc87711 ', 'UNKNOWN'])
  assert.deepEqual([...found.keys()], ['P11532', 'A4PC87711'])
  assert.equal(found.get('P11532').cabinet, 'CW2')
  assert.equal(found.get('A4PC87711').cabinet, null)
})
