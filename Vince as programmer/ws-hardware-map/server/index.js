import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import express from 'express'
import { XMLParser } from 'fast-xml-parser'
import JSZip from 'jszip'
import multer from 'multer'
import mysql from 'mysql2/promise'
import { registerSamplingRetrieval } from './sampling-retrieval.js'
import { createAdiInventory } from './adi-inventory.js'
import { registerShelfCases, shelfCaseUsage } from './shelf-cases.js'
import { averageSmallSize, createSmallShelves, plannerSmallUnits, registerSmallShelves } from './small-shelves.js'
import { analyzeLargeCases } from './large-case-analysis.js'
import { AUTO_SMALL_RULE, inHardwareScope, isAutoSmallShelf, SCOPE_LABEL } from './hardware-scope.js'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const localEnvironment = join(projectRoot, '.env')
const existingEnvironment = resolve(projectRoot, '..', 'hw-retrieval-lookup', 'server', '.env')

// The shared retrieval .env supplies the MySQL settings; a local .env adds to or overrides them.
if (existsSync(existingEnvironment)) {
  dotenv.config({ path: existingEnvironment, override: true, quiet: true })
}
if (existsSync(localEnvironment)) {
  dotenv.config({ path: localEnvironment, override: true, quiet: true })
}

const requiredSettings = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']
const missingSettings = requiredSettings.filter((name) => !process.env[name])
if (missingSettings.length > 0) {
  throw new Error(`Missing database settings: ${missingSettings.join(', ')}`)
}

const dataDirectory = join(projectRoot, 'data')
mkdirSync(dataDirectory, { recursive: true })
const casePhotoDirectory = join(dataDirectory, 'case-photos')
mkdirSync(casePhotoDirectory, { recursive: true })

const cache = new DatabaseSync(join(dataDirectory, 'inventory.sqlite'))
cache.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY,
    barcode TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    system TEXT NOT NULL,
    location TEXT NOT NULL,
    cabinet TEXT NOT NULL,
    drawer TEXT NOT NULL,
    slot TEXT NOT NULL,
    site TEXT NOT NULL,
    ws_ft TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS inventory_cabinet ON inventory(cabinet, drawer, slot);
  -- Case-insensitive barcode lookups (ADI rows already in Maxim HWCDB, package lookups) would otherwise scan the table.
  CREATE INDEX IF NOT EXISTS inventory_barcode_nocase ON inventory(barcode COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS flagged_hardware (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT NOT NULL UNIQUE COLLATE NOCASE,
    reason TEXT NOT NULL DEFAULT 'Hardware barcode not found.',
    flagged_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hardware_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    box_code TEXT NOT NULL,
    shape TEXT NOT NULL,
    dim_a REAL NOT NULL,
    dim_b REAL,
    dim_c REAL NOT NULL,
    volume_mm3 REAL NOT NULL,
    photo_url TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hardware_physical_data (
    barcode TEXT PRIMARY KEY COLLATE NOCASE,
    case_id INTEGER,
    weight_kg REAL,
    length_mm REAL,
    width_mm REAL,
    height_mm REAL,
    volume_mm3 REAL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS storage_packages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_code TEXT UNIQUE,
    primary_barcode TEXT NOT NULL UNIQUE COLLATE NOCASE,
    case_id INTEGER,
    gross_weight_kg REAL,
    length_mm REAL,
    width_mm REAL,
    height_mm REAL,
    volume_mm3 REAL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS package_members (
    package_id INTEGER NOT NULL,
    barcode TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL CHECK(role IN ('primary', 'attached')),
    added_at TEXT NOT NULL,
    PRIMARY KEY(package_id, barcode)
  );
  CREATE INDEX IF NOT EXISTS package_members_package ON package_members(package_id);
  CREATE TABLE IF NOT EXISTS storage_trays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tray_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    cabinet TEXT NOT NULL,
    drawer TEXT NOT NULL,
    tray_number TEXT NOT NULL,
    case_id INTEGER,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tray_packages (
    tray_id INTEGER NOT NULL,
    package_id INTEGER NOT NULL UNIQUE,
    added_at TEXT NOT NULL,
    PRIMARY KEY(tray_id, package_id)
  );
  CREATE INDEX IF NOT EXISTS tray_packages_tray ON tray_packages(tray_id);
  CREATE TABLE IF NOT EXISTS reserved_case_codes (
    box_code TEXT PRIMARY KEY COLLATE NOCASE,
    name TEXT NOT NULL,
    reason TEXT NOT NULL,
    reserved_at TEXT NOT NULL
  );
`)

const trayColumns = cache.prepare('PRAGMA table_info(storage_trays)').all().map((column) => column.name)
if (!trayColumns.includes('case_id')) cache.exec('ALTER TABLE storage_trays ADD COLUMN case_id INTEGER')
const flagColumns = cache.prepare('PRAGMA table_info(flagged_hardware)').all().map((column) => column.name)
if (!flagColumns.includes('reason')) cache.exec("ALTER TABLE flagged_hardware ADD COLUMN reason TEXT NOT NULL DEFAULT 'Hardware barcode not found.'")

function generatedPackageCode(id) {
  return `HWP-${String(id).padStart(6, '0')}`
}

function createStoragePackage(primaryBarcode, values) {
  const result = cache.prepare(`
    INSERT INTO storage_packages
      (package_code, primary_barcode, case_id, gross_weight_kg, length_mm, width_mm, height_mm, volume_mm3, updated_at)
    VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(primaryBarcode, values.caseId, values.weightKg, values.lengthMm, values.widthMm, values.heightMm, values.volumeMm3, values.updatedAt)
  const id = Number(result.lastInsertRowid)
  cache.prepare('UPDATE storage_packages SET package_code = ? WHERE id = ?').run(generatedPackageCode(id), id)
  cache.prepare(`
    INSERT INTO package_members (package_id, barcode, role, added_at) VALUES (?, ?, 'primary', ?)
  `).run(id, primaryBarcode, values.updatedAt)
  return id
}

function migrateLegacyPhysicalData() {
  const legacyRows = cache.prepare(`
    SELECT p.* FROM hardware_physical_data p
    LEFT JOIN package_members m ON m.barcode = p.barcode COLLATE NOCASE
    WHERE m.barcode IS NULL
    ORDER BY p.barcode COLLATE NOCASE
  `).all()
  if (!legacyRows.length) return
  cache.exec('BEGIN IMMEDIATE')
  try {
    for (const row of legacyRows) {
      createStoragePackage(row.barcode, {
        caseId: row.case_id,
        weightKg: row.weight_kg,
        lengthMm: row.length_mm,
        widthMm: row.width_mm,
        heightMm: row.height_mm,
        volumeMm3: row.volume_mm3,
        updatedAt: row.updated_at,
      })
    }
    cache.exec('COMMIT')
  } catch (error) {
    cache.exec('ROLLBACK')
    throw error
  }
}

migrateLegacyPhysicalData()

const adiInventory = createAdiInventory(cache)
let adiError = null
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 4,
  dateStrings: true,
})

const app = express()
const port = Number(process.env.WS_MAP_API_PORT) || 4170
const excludedCabinets = new Set(['MISSING', 'OBSOLETE', 'TESTER', 'THAI', 'UTAC'])
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 35 * 1024 * 1024 } })
const importPreviews = new Map()
let refreshPromise = null

function normalizeCabinet(value) {
  return String(value ?? '').trim().toUpperCase()
}

function normalizeTrayPart(value) {
  return String(value ?? '').trim().replaceAll(':', '-').toUpperCase()
}

function trayCode(cabinet, drawer, trayNumber) {
  return `${normalizeTrayPart(cabinet)}:${normalizeTrayPart(drawer)}:${normalizeTrayPart(trayNumber)}`
}

function getSnapshot() {
  const hardware = cache.prepare(`
    SELECT i.id, i.barcode, i.name, i.type, i.system, i.location,
      COALESCE(t.cabinet, i.cabinet) AS cabinet,
      COALESCE(t.drawer, i.drawer) AS drawer,
      CASE WHEN t.id IS NOT NULL THEN 'TRAY ' || t.tray_number ELSE i.slot END AS slot,
      i.site, i.ws_ft AS wsFt, 'HWCDB' AS source, NULL AS adiHardwareId, NULL AS adiStockPosition,
      p.package_code AS packageCode, m.role AS packageRole,
      c.name AS caseName, c.box_code AS caseCode, p.gross_weight_kg AS grossWeightKg,
      p.length_mm AS lengthMm, p.width_mm AS widthMm, p.height_mm AS heightMm,
      p.volume_mm3 AS volumeMm3, t.tray_code AS trayCode,
      tc.name AS trayCaseName, tc.box_code AS trayCaseCode
    FROM inventory i
    LEFT JOIN package_members m ON m.barcode = i.barcode COLLATE NOCASE
    LEFT JOIN storage_packages p ON p.id = m.package_id
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    LEFT JOIN hardware_cases tc ON tc.id = t.case_id
    ORDER BY i.cabinet COLLATE NOCASE, i.drawer COLLATE NOCASE, i.slot COLLATE NOCASE, i.barcode
  `).all()
  const updatedAt = cache.prepare("SELECT value FROM metadata WHERE key = 'updatedAt'").get()?.value ?? null
  const adi = adiSnapshot()
  // Hardware on small-hardware shelves (not registered before) is the small size class.
  const small = smallShelves.membership()
  const withSize = (row, key) => ({ sizeClass: null, smallShelf: null, smallAveragePerTray: null, smallVolumePerItemMm3: null, ...row, ...small.get(String(key ?? '').toUpperCase()) })
  // Only the cabinets in scope (WS1–WS74, J, K, L, O, NEW); tray locations decide for hardware in a tray.
  return {
    hardware: hardware.filter((row) => inHardwareScope(row.cabinet)).map((row) => withSize(row, row.barcode)),
    updatedAt,
    ...adi,
    adiHardware: adi.adiHardware.filter((row) => inHardwareScope(row.cabinet)).map((row) => withSize(row, row.barcode || row.adiHardwareId)),
    scope: SCOPE_LABEL,
  }
}

function adiSnapshot() {
  return {
    adiHardware: adiInventory.snapshotRows(),
    adiUpdatedAt: adiInventory.updatedAt(),
    adiError: adiInventory.configured ? adiError : 'ADI HMS connection is not configured (ADI_DB_* settings in .env).',
  }
}

// ADI failures are reported next to the list but never block the Maxim HWCDB refresh.
async function importAdiInventory() {
  if (!adiInventory.configured) return null
  try {
    const result = await adiInventory.importAdi()
    adiError = null
    return result
  } catch (error) {
    adiError = `ADI HMS refresh failed: ${error.message}`
    console.error(adiError)
    return null
  }
}

async function importAll() {
  const [maxim, adi] = await Promise.all([importInventory(), importAdiInventory()])
  return { ...maxim, adi, adiError }
}

async function importInventory() {
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    const [rows] = await pool.query(`
      SELECT BARCODE, NAME, HW_TYPE, SYSTEM, LOCATION, CABINET, DRAWER, SLOT, SITE, WS_FT
      FROM hw_inventory
      WHERE SITE = ? AND WS_FT IN (?, ?) AND SYSTEM <> ?
      ORDER BY BARCODE
    `, ['THAILAND', 'WS', 'CSP', 'ALL'])
    const importedRows = rows.filter((row) => !excludedCabinets.has(normalizeCabinet(row.CABINET)))

    const insert = cache.prepare(`
      INSERT INTO inventory (id, barcode, name, type, system, location, cabinet, drawer, slot, site, ws_ft)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.exec('DELETE FROM inventory')
      importedRows.forEach((row, index) => insert.run(
        index + 1,
        String(row.BARCODE ?? ''),
        String(row.NAME ?? ''),
        String(row.HW_TYPE ?? ''),
        String(row.SYSTEM ?? ''),
        String(row.LOCATION ?? ''),
        normalizeCabinet(row.CABINET),
        String(row.DRAWER ?? ''),
        String(row.SLOT ?? ''),
        String(row.SITE ?? ''),
        String(row.WS_FT ?? ''),
      ))
      const updatedAt = new Date().toISOString()
      cache.prepare(`
        INSERT INTO metadata (key, value) VALUES ('updatedAt', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(updatedAt)
      cache.exec('COMMIT')
      return { count: importedRows.length, updatedAt }
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  })()

  try {
    return await refreshPromise
  } finally {
    refreshPromise = null
  }
}

app.use(express.json({ limit: '8mb' }))
app.use('/case-photos', express.static(casePhotoDirectory))
registerSamplingRetrieval(app, cache, process.env.RETRIEVAL_URL || 'http://127.0.0.1:4000')
registerShelfCases(app, cache)
const smallShelves = createSmallShelves(cache, shelfHardware, autoSmallShelves)
// J, K, L and O shelves other than level 8 are small-hardware shelves without being marked.
function autoSmallShelves() {
  return cache.prepare(`
    SELECT DISTINCT UPPER(TRIM(cabinet)) AS cabinet, UPPER(TRIM(drawer)) AS drawer FROM inventory
    WHERE UPPER(TRIM(cabinet)) IN ('J', 'K', 'L', 'O') AND TRIM(drawer) <> ''
  `).all().filter((shelf) => isAutoSmallShelf(shelf.cabinet, shelf.drawer))
}
function smallAverageSize() {
  return averageSmallSize(cache.prepare(`
    SELECT c.name, c.shape, c.dim_a AS dimA, c.dim_b AS dimB, c.dim_c AS dimC, p.length_mm AS lengthMm, p.width_mm AS widthMm, p.height_mm AS heightMm
    FROM storage_packages p JOIN hardware_cases c ON c.id = p.case_id
  `).all())
}
registerSmallShelves(app, cache, smallShelves, shelfHardware, smallAverageSize, AUTO_SMALL_RULE)

const SHAPES = new Set(['rectangle', 'cylinder'])

function computeVolumeMm3(shape, dimA, dimB, dimC) {
  if (shape === 'rectangle') return dimA * dimB * dimC
  return Math.PI * (dimA / 2) ** 2 * dimC
}

function toCaseResponse(row) {
  return {
    id: row.id,
    name: row.name,
    boxCode: row.box_code,
    shape: row.shape,
    dimA: row.dim_a,
    dimB: row.dim_b,
    dimC: row.dim_c,
    volumeMm3: row.volume_mm3,
    photoUrl: row.photo_url,
    updatedAt: row.updated_at,
  }
}

function savePhoto(id, photoDataUrl) {
  const match = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(photoDataUrl)
  if (!match) throw new Error('Unsupported photo format. Use PNG, JPEG, or WEBP.')
  const extension = match[1] === 'jpeg' ? 'jpg' : match[1]
  const fileName = `${id}.${extension}`
  writeFileSync(join(casePhotoDirectory, fileName), Buffer.from(match[2], 'base64'))
  return `/case-photos/${fileName}`
}

function savePhotoBuffer(id, photo) {
  const fileName = `${id}.${photo.extension}`
  writeFileSync(join(casePhotoDirectory, fileName), photo.buffer)
  return `/case-photos/${fileName}`
}

function parseCasePayload(body) {
  const name = String(body.name ?? '').trim()
  const boxCode = String(body.boxCode ?? '').trim()
  const shape = String(body.shape ?? '')
  if (!name) throw new Error('Box name is required.')
  if (!boxCode) throw new Error('Box code is required.')
  if (!SHAPES.has(shape)) throw new Error('Shape must be rectangle or cylinder.')
  const dimA = Number(body.dimA)
  const dimC = Number(body.dimC)
  const dimB = shape === 'rectangle' ? Number(body.dimB) : null
  if (!(dimA > 0) || !(dimC > 0) || (shape === 'rectangle' && !(dimB > 0))) {
    throw new Error('Dimensions must be positive numbers.')
  }
  return { name, boxCode, shape, dimA, dimB, dimC }
}

function bulkHardwareStatus(barcode) {
  // Maxim HWCDB hardware first; otherwise ADI-only hardware by barcode or ADI hardware ID.
  const hardware = cache.prepare('SELECT barcode FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1').get(barcode)
    ?? (() => { const id = adiInventory.identifierFor(barcode); return id ? { barcode: id } : undefined })()
  if (!hardware) return { barcode, error: 'Hardware barcode not found.' }
  if (cache.prepare('SELECT 1 FROM package_members WHERE barcode = ? COLLATE NOCASE').get(hardware.barcode)) {
    return { barcode: hardware.barcode, error: 'Hardware already belongs to a package.' }
  }
  if (cache.prepare('SELECT 1 FROM hardware_physical_data WHERE barcode = ? COLLATE NOCASE').get(hardware.barcode)) {
    return { barcode: hardware.barcode, error: 'Hardware already has saved physical data.' }
  }
  return { barcode: hardware.barcode, error: null }
}

app.get('/api/flagged-hardware', (_request, response) => {
  const flags = cache.prepare(`
    SELECT id, barcode, reason, flagged_at AS flaggedAt FROM flagged_hardware ORDER BY flagged_at DESC, id DESC
  `).all()
  const adiMatches = adiInventory.findByIdentifiers(flags.map((flag) => flag.barcode))
  response.json(flags.map((flag) => ({ ...flag, adiMatch: adiMatches.get(flag.barcode.trim().toUpperCase()) ?? null })))
})

app.post('/api/flagged-hardware', (request, response, next) => {
  try {
    const barcode = typeof request.body.barcode === 'string' ? request.body.barcode.trim() : ''
    if (!barcode) return response.status(400).json({ error: 'A hardware barcode is required.' })
    if (request.body.source !== undefined && request.body.source !== 'bulk') {
      return response.status(400).json({ error: 'Invalid hardware flag source.' })
    }
    const status = bulkHardwareStatus(barcode)
    if (request.body.source === 'bulk' && !status.error) {
      return response.status(409).json({ error: 'This hardware no longer has a bulk assignment problem. Try saving again.' })
    }
    if (request.body.source !== 'bulk' && cache.prepare('SELECT 1 FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1').get(barcode)) {
      return response.status(409).json({ error: 'This barcode is now in the inventory. Search again to view it.' })
    }
    const result = cache.prepare(`
      INSERT INTO flagged_hardware (barcode, reason, flagged_at) VALUES (?, ?, ?)
      ON CONFLICT(barcode) DO UPDATE SET reason = excluded.reason, flagged_at = excluded.flagged_at
      WHERE flagged_hardware.reason <> excluded.reason
    `).run(status.barcode, status.error, new Date().toISOString())
    const flag = cache.prepare('SELECT id, barcode, reason, flagged_at AS flaggedAt FROM flagged_hardware WHERE barcode = ? COLLATE NOCASE').get(barcode)
    response.status(result.changes ? 201 : 200).json(flag)
  } catch (error) {
    next(error)
  }
})

app.delete('/api/flagged-hardware/:id', (request, response, next) => {
  try {
    const id = Number(request.params.id)
    if (!Number.isSafeInteger(id) || id <= 0) return response.status(400).json({ error: 'Invalid hardware flag ID.' })
    const result = cache.prepare('DELETE FROM flagged_hardware WHERE id = ?').run(id)
    if (!result.changes) return response.status(404).json({ error: 'Hardware flag not found.' })
    response.json({ removed: true })
  } catch (error) {
    next(error)
  }
})

app.get('/api/cases', (_request, response) => {
  const rows = cache.prepare('SELECT * FROM hardware_cases ORDER BY box_code COLLATE NOCASE').all()
  response.json(rows.map(toCaseResponse))
})

app.get('/api/planner/case-data', (_request, response) => {
  const members = new Map()
  // ADI-only hardware is not in the Maxim inventory table: use its located ADI StockPosition instead.
  const adiLocation = new Map(adiInventory.locatedRows().map((row) => [row.barcode.toLowerCase(), row]))
  for (const row of cache.prepare(`
    SELECT m.package_id, m.barcode, m.role, i.cabinet, i.drawer, i.slot
    FROM package_members m LEFT JOIN inventory i ON i.barcode = m.barcode COLLATE NOCASE
    ORDER BY m.package_id, m.barcode COLLATE NOCASE
  `).all()) {
    if (!members.has(row.package_id)) members.set(row.package_id, [])
    const adi = row.cabinet == null ? adiLocation.get(row.barcode.toLowerCase()) : null
    members.get(row.package_id).push({
      barcode: row.barcode, role: row.role, cabinet: row.cabinet ?? adi?.cabinet ?? null,
      drawer: row.drawer ?? adi?.drawer ?? null, slot: row.slot ?? adi?.slot ?? null,
    })
  }
  const packages = cache.prepare(`
    SELECT p.*, t.tray_code, t.cabinet AS tray_cabinet, t.drawer AS tray_drawer
    FROM storage_packages p
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    ORDER BY p.id
  `).all().map((row) => ({
    id: row.id, packageCode: row.package_code, primaryBarcode: row.primary_barcode,
    caseId: row.case_id, weightKg: row.gross_weight_kg,
    lengthMm: row.length_mm, widthMm: row.width_mm, heightMm: row.height_mm,
    updatedAt: row.updated_at, members: members.get(row.id) ?? [],
    tray: row.tray_code ? { code: row.tray_code, cabinet: row.tray_cabinet, drawer: row.tray_drawer } : null,
  }))
  // Small-hardware shelves: whole trays (or, without trays, each small hardware at the average small size).
  const small = plannerSmallUnits(smallShelves.plannerShelves(), smallAverageSize())
  response.json({
    generatedAt: new Date().toISOString(),
    cases: [...cache.prepare('SELECT * FROM hardware_cases ORDER BY box_code COLLATE NOCASE').all().map(toCaseResponse), ...small.cases],
    packages: [...packages, ...small.packages],
  })
})

const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', removeNSPrefix: false })
const asArray = (value) => value === undefined ? [] : Array.isArray(value) ? value : [value]

function cellText(cell, sharedStrings) {
  if (cell.t === 's') return sharedStrings[Number(cell.v)] ?? ''
  if (cell.t === 'inlineStr') return String(cell.is?.t ?? '')
  return cell.v === undefined ? '' : String(cell.v)
}

function sharedStringText(item) {
  if (item.t !== undefined) return String(item.t)
  return asArray(item.r).map((run) => String(run.t ?? '')).join('')
}

function normalizeImportShape(value) {
  const shape = String(value ?? '').trim().toLowerCase()
  if (['rectangle', 'square', 'regtangle', 'ziplock/square'].includes(shape)) return 'rectangle'
  if (['circle', 'circular', 'cylinder', 'flat cylinder', 'ziplock/cirlcle'].includes(shape)) return 'cylinder'
  return null
}

async function parseCaseWorkbook(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const readXml = async (path) => {
    const entry = zip.file(path)
    if (!entry) throw new Error(`Spreadsheet is missing ${path}.`)
    return xmlParser.parse(await entry.async('string'))
  }

  const workbook = await readXml('xl/workbook.xml')
  const workbookRels = await readXml('xl/_rels/workbook.xml.rels')
  const listSheet = asArray(workbook.workbook.sheets.sheet).find((sheet) => sheet.name === 'List of boxes')
  if (!listSheet) throw new Error('Sheet "List of boxes" was not found.')
  const sheetRelation = asArray(workbookRels.Relationships.Relationship).find((rel) => rel.Id === listSheet['r:id'])
  if (!sheetRelation) throw new Error('Unable to locate the List of boxes worksheet.')
  const sheetPath = `xl/${String(sheetRelation.Target).replace(/^\//, '')}`
  const worksheet = await readXml(sheetPath)

  const sharedEntry = zip.file('xl/sharedStrings.xml')
  const sharedStrings = sharedEntry
    ? asArray(xmlParser.parse(await sharedEntry.async('string')).sst.si).map(sharedStringText)
    : []

  const photoByRow = new Map()
  if (zip.file('xl/richData/rdrichvalue.xml')) {
    const richValues = asArray((await readXml('xl/richData/rdrichvalue.xml')).rvData.rv)
    const richRelations = asArray((await readXml('xl/richData/richValueRel.xml')).richValueRels.rel)
    const packageRelations = asArray((await readXml('xl/richData/_rels/richValueRel.xml.rels')).Relationships.Relationship)
    const relationTargets = new Map(packageRelations.map((rel) => [rel.Id, String(rel.Target).replace('../', 'xl/')]))
    for (const cell of asArray(worksheet.worksheet.sheetData.row).flatMap((row) => asArray(row.c))) {
      if (!/^D\d+$/.test(cell.r) || !cell.vm) continue
      const richValue = richValues[Number(cell.vm) - 1]
      const relationIndex = Number(asArray(richValue?.v)[0])
      const relationId = richRelations[relationIndex]?.['r:id']
      const mediaPath = relationTargets.get(relationId)
      const media = mediaPath ? zip.file(mediaPath) : null
      if (!media) continue
      const extension = mediaPath.split('.').pop().toLowerCase().replace('jpeg', 'jpg')
      photoByRow.set(Number(cell.r.slice(1)), { extension, buffer: await media.async('nodebuffer') })
    }
  }

  const existingCodes = new Set(cache.prepare('SELECT box_code FROM hardware_cases').all().map((row) => row.box_code.toUpperCase()))
  const rows = []
  for (const sourceRow of asArray(worksheet.worksheet.sheetData.row)) {
    const rowNumber = Number(sourceRow.r)
    if (rowNumber <= 2) continue
    const values = new Map(asArray(sourceRow.c).map((cell) => [cell.r.replace(/\d+$/, ''), cellText(cell, sharedStrings).trim()]))
    const rawCode = values.get('A') ?? ''
    const rawName = values.get('C') ?? ''
    if (!rawCode && !rawName) continue
    if (!rawCode) {
      rows.push({ rowNumber, code: '', name: rawName, status: 'ignored', message: 'No case code', hasPhoto: false })
      continue
    }
    const codeNumber = Number(rawCode)
    const code = Number.isInteger(codeNumber) && codeNumber >= 0 && codeNumber <= 999 ? String(codeNumber).padStart(3, '0') : null
    const name = rawName ? rawName[0].toUpperCase() + rawName.slice(1) : ''
    if (!code || !name) {
      rows.push({ rowNumber, code: code ?? rawCode, name, status: 'error', message: 'Invalid code or missing name', hasPhoto: photoByRow.has(rowNumber) })
      continue
    }
    if (code === '033') {
      rows.push({ rowNumber, code, name, status: 'reserved', message: 'Code reserved; incomplete Fatbox ignored', hasPhoto: false })
      continue
    }
    if (existingCodes.has(code.toUpperCase())) {
      rows.push({ rowNumber, code, name, status: 'existing', message: 'Existing website case kept unchanged', hasPhoto: photoByRow.has(rowNumber) })
      continue
    }
    const shape = normalizeImportShape(values.get('E'))
    const number = (column) => Number(values.get(column))
    const dimA = shape === 'cylinder' ? number('F') : number('H')
    const dimB = shape === 'rectangle' ? number('G') : null
    const dimC = number('I')
    if (!shape || !(dimA > 0) || !(dimC > 0) || (shape === 'rectangle' && !(dimB > 0))) {
      rows.push({ rowNumber, code, name, status: 'error', message: 'Shape or required dimensions are invalid', hasPhoto: photoByRow.has(rowNumber) })
      continue
    }
    rows.push({ rowNumber, code, name, shape, dimA, dimB, dimC, status: 'import', message: 'Ready to import', hasPhoto: photoByRow.has(rowNumber) })
  }
  return { rows, photoByRow }
}

app.post('/api/cases/import/preview', upload.single('spreadsheet'), async (request, response, next) => {
  try {
    if (!request.file) return response.status(400).json({ error: 'Select an .xlsx spreadsheet.' })
    const parsed = await parseCaseWorkbook(request.file.buffer)
    const token = randomUUID()
    importPreviews.set(token, { ...parsed, createdAt: Date.now() })
    for (const [key, value] of importPreviews) {
      if (Date.now() - value.createdAt > 30 * 60 * 1000) importPreviews.delete(key)
    }
    response.json({ token, rows: parsed.rows })
  } catch (error) {
    next(error)
  }
})

app.post('/api/cases/import/confirm', (request, response, next) => {
  const preview = importPreviews.get(String(request.body.token ?? ''))
  if (!preview) return response.status(400).json({ error: 'Import preview expired. Select the spreadsheet again.' })
  const insertedFiles = []
  cache.exec('BEGIN IMMEDIATE')
  try {
    let imported = 0
    let reserved = 0
    const insert = cache.prepare(`
      INSERT INTO hardware_cases (name, box_code, shape, dim_a, dim_b, dim_c, volume_mm3, photo_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const row of preview.rows) {
      if (row.status === 'reserved') {
        cache.prepare(`
          INSERT INTO reserved_case_codes (box_code, name, reason, reserved_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(box_code) DO UPDATE SET name = excluded.name, reason = excluded.reason, reserved_at = excluded.reserved_at
        `).run(row.code, row.name, row.message, new Date().toISOString())
        reserved++
        continue
      }
      if (row.status !== 'import') continue
      if (cache.prepare('SELECT id FROM hardware_cases WHERE box_code = ? COLLATE NOCASE').get(row.code)) continue
      const volume = computeVolumeMm3(row.shape, row.dimA, row.dimB ?? 0, row.dimC)
      const updatedAt = new Date().toISOString()
      const result = insert.run(row.name, row.code, row.shape, row.dimA, row.dimB, row.dimC, volume, null, updatedAt)
      const id = Number(result.lastInsertRowid)
      const photo = preview.photoByRow.get(row.rowNumber)
      if (photo) {
        const photoUrl = savePhotoBuffer(id, photo)
        insertedFiles.push(join(dataDirectory, photoUrl.replace('/case-photos/', 'case-photos/')))
        cache.prepare('UPDATE hardware_cases SET photo_url = ? WHERE id = ?').run(photoUrl, id)
      }
      imported++
    }
    cache.exec('COMMIT')
    importPreviews.delete(String(request.body.token))
    response.json({ imported, reserved, total: cache.prepare('SELECT COUNT(*) AS count FROM hardware_cases').get().count })
  } catch (error) {
    cache.exec('ROLLBACK')
    insertedFiles.forEach((path) => { try { rmSync(path) } catch { /* file was not written */ } })
    next(error)
  }
})

app.get('/api/cases/:id', (request, response) => {
  const row = cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(Number(request.params.id))
  if (!row) return response.status(404).json({ error: 'Case not found.' })
  response.json(toCaseResponse(row))
})

app.post('/api/cases', (request, response, next) => {
  try {
    const { name, boxCode, shape, dimA, dimB, dimC } = parseCasePayload(request.body)
    const volumeMm3 = computeVolumeMm3(shape, dimA, dimB ?? 0, dimC)
    const updatedAt = new Date().toISOString()
    const result = cache.prepare(`
      INSERT INTO hardware_cases (name, box_code, shape, dim_a, dim_b, dim_c, volume_mm3, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, boxCode, shape, dimA, dimB, dimC, volumeMm3, updatedAt)
    const id = Number(result.lastInsertRowid)
    if (request.body.photoDataUrl) {
      const photoUrl = savePhoto(id, request.body.photoDataUrl)
      cache.prepare('UPDATE hardware_cases SET photo_url = ? WHERE id = ?').run(photoUrl, id)
    }
    response.status(201).json(toCaseResponse(cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(id)))
  } catch (error) {
    next(error)
  }
})

app.put('/api/cases/:id', (request, response, next) => {
  try {
    const id = Number(request.params.id)
    const existing = cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(id)
    if (!existing) return response.status(404).json({ error: 'Case not found.' })
    const { name, boxCode, shape, dimA, dimB, dimC } = parseCasePayload(request.body)
    const volumeMm3 = computeVolumeMm3(shape, dimA, dimB ?? 0, dimC)
    const updatedAt = new Date().toISOString()
    let photoUrl = existing.photo_url
    if (request.body.photoDataUrl) {
      photoUrl = savePhoto(id, request.body.photoDataUrl)
    }
    cache.prepare(`
      UPDATE hardware_cases
      SET name = ?, box_code = ?, shape = ?, dim_a = ?, dim_b = ?, dim_c = ?, volume_mm3 = ?, photo_url = ?, updated_at = ?
      WHERE id = ?
    `).run(name, boxCode, shape, dimA, dimB, dimC, volumeMm3, photoUrl, updatedAt, id)
    response.json(toCaseResponse(cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(id)))
  } catch (error) {
    next(error)
  }
})

app.delete('/api/cases/:id', (request, response) => {
  const id = Number(request.params.id)
  const existing = cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(id)
  if (!existing) return response.status(404).json({ error: 'Case not found.' })
  const shelfUses = shelfCaseUsage(cache, id)
  if (shelfUses > 0) return response.status(409).json({ error: `This case is recorded on ${shelfUses} shelf survey entr${shelfUses === 1 ? 'y' : 'ies'}. Remove it from those shelves first.` })
  if (existing.photo_url) {
    try { rmSync(join(dataDirectory, existing.photo_url.replace('/case-photos/', 'case-photos/'))) } catch { /* photo already removed */ }
  }
  cache.prepare('DELETE FROM hardware_cases WHERE id = ?').run(id)
  response.status(204).end()
})

function toHardwareDataResponse(hardware, packageRow, members = []) {
  return {
    hardware: {
      barcode: hardware.barcode,
      name: hardware.name,
      type: hardware.type,
      system: hardware.system,
      location: hardware.location,
      cabinet: hardware.cabinet,
      drawer: hardware.drawer,
      slot: hardware.slot,
    },
    package: packageRow ? {
      packageCode: packageRow.package_code,
      primaryBarcode: packageRow.primary_barcode,
      tray: packageRow.tray_code ? {
        trayCode: packageRow.tray_code,
        cabinet: packageRow.tray_cabinet,
        drawer: packageRow.tray_drawer,
        trayNumber: packageRow.tray_number,
        caseId: packageRow.tray_case_id,
        caseName: packageRow.tray_case_name,
        caseCode: packageRow.tray_case_code,
      } : null,
      members: members.map((member) => ({
        barcode: member.barcode,
        name: member.name,
        type: member.type,
        role: member.role,
      })),
    } : null,
    physicalData: packageRow ? {
      caseId: packageRow.case_id,
      caseName: packageRow.case_name,
      caseCode: packageRow.case_code,
      weightKg: packageRow.gross_weight_kg,
      lengthMm: packageRow.length_mm,
      widthMm: packageRow.width_mm,
      heightMm: packageRow.height_mm,
      volumeMm3: packageRow.volume_mm3,
      updatedAt: packageRow.updated_at,
    } : null,
  }
}

function hardwareDataForBarcode(barcode) {
  const hardware = cache.prepare(`
    SELECT barcode, name, type, system, location, cabinet, drawer, slot
    FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1
  `).get(barcode)
  if (!hardware) return null
  const packageRow = cache.prepare(`
    SELECT p.*, c.name AS case_name, c.box_code AS case_code,
      t.tray_code, t.cabinet AS tray_cabinet, t.drawer AS tray_drawer, t.tray_number,
      t.case_id AS tray_case_id, tc.name AS tray_case_name, tc.box_code AS tray_case_code
    FROM package_members m
    JOIN storage_packages p ON p.id = m.package_id
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    LEFT JOIN hardware_cases tc ON tc.id = t.case_id
    WHERE m.barcode = ? COLLATE NOCASE
    LIMIT 1
  `).get(hardware.barcode)
  const members = packageRow ? cache.prepare(`
    SELECT m.barcode, m.role, i.name, i.type
    FROM package_members m
    JOIN inventory i ON i.barcode = m.barcode COLLATE NOCASE
    WHERE m.package_id = ?
    ORDER BY CASE m.role WHEN 'primary' THEN 0 ELSE 1 END, m.added_at, m.barcode COLLATE NOCASE
  `).all(packageRow.id) : []
  return toHardwareDataResponse(hardware, packageRow, members)
}

function packageSummary(row) {
  return {
    packageCode: row.package_code,
    primaryBarcode: row.primary_barcode,
    primaryName: row.primary_name,
    caseName: row.case_name,
    caseCode: row.case_code,
    grossWeightKg: row.gross_weight_kg,
    memberCount: row.member_count,
    trayCode: row.tray_code ?? null,
  }
}

function trayData(row) {
  const trayCase = row.case_id === null || row.case_id === undefined
    ? null
    : cache.prepare('SELECT id, name, box_code FROM hardware_cases WHERE id = ?').get(row.case_id)
  const packages = cache.prepare(`
    SELECT p.package_code, p.primary_barcode, i.name AS primary_name,
      c.name AS case_name, c.box_code AS case_code, p.gross_weight_kg,
      (SELECT COUNT(*) FROM package_members m WHERE m.package_id = p.id) AS member_count,
      t.tray_code
    FROM tray_packages tp
    JOIN storage_packages p ON p.id = tp.package_id
    JOIN inventory i ON i.barcode = p.primary_barcode COLLATE NOCASE
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    JOIN storage_trays t ON t.id = tp.tray_id
    WHERE tp.tray_id = ?
    ORDER BY p.package_code COLLATE NOCASE
  `).all(row.id).map(packageSummary)
  return {
    trayCode: row.tray_code,
    cabinet: row.cabinet,
    drawer: row.drawer,
    trayNumber: row.tray_number,
    caseId: trayCase?.id ?? null,
    caseName: trayCase?.name ?? null,
    caseCode: trayCase?.box_code ?? null,
    updatedAt: row.updated_at,
    packages,
  }
}

function hardwareCategory(type) {
  const value = String(type ?? '').toUpperCase()
  const categories = [
    ['PROBECARD', 'Probecard'],
    ['LOADBOARD', 'Loadboard'],
    ['MOTHERBOARD', 'Motherboard'],
    ['DUTBOARD', 'DUT board'],
    ['DAUGHTERCARD', 'Daughtercard'],
    ['CHECKER', 'Checker'],
    ['ALIGNMENT PLATE', 'Alignment plate'],
    ['ADAPTER PLATE', 'Adapter plate'],
    ['MANUAL ACTUATOR', 'Manual actuator'],
    ['CONTACTOR BOARD', 'Contactor board'],
    ['TRANSITION BOARD', 'Transition board'],
    ['SOCKET', 'Socket'],
    ['STIFFENER', 'Stiffener'],
    ['PURGE COVER', 'Purge cover'],
    ['ADAPTER', 'Adapter'],
    ['CABLE', 'Cable'],
    ['KGU', 'KGU'],
    ['KRU', 'KRU'],
  ]
  return categories.find(([needle]) => value.includes(needle))?.[1]
    ?? value.replace(/^(STANDARD|DEDICATED)\s+/, '').toLowerCase().replace(/^./, (letter) => letter.toUpperCase())
}

app.get('/api/documentation-status', (_request, response) => {
  const rows = cache.prepare(`
    SELECT i.type, i.cabinet, NULL AS weight_kg, NULL AS length_mm, NULL AS width_mm,
      NULL AS height_mm, NULL AS case_id, i.barcode, i.name, NULL AS package_code, NULL AS volume_mm3
    FROM inventory i
    LEFT JOIN package_members m ON m.barcode = i.barcode COLLATE NOCASE
    WHERE m.barcode IS NULL
    UNION ALL
    SELECT i.type, COALESCE(t.cabinet, i.cabinet) AS cabinet, p.gross_weight_kg AS weight_kg, p.length_mm, p.width_mm,
      p.height_mm, c.id AS case_id, i.barcode, i.name, p.package_code, p.volume_mm3
    FROM storage_packages p
    JOIN inventory i ON i.barcode = p.primary_barcode COLLATE NOCASE
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
  `).all().filter((row) => inHardwareScope(row.cabinet))
  // Unregistered hardware on small-hardware shelves counts as covered by the small class.
  const small = smallShelves.membership()
  const isSmall = (row) => row.case_id === null && small.has(String(row.barcode).toUpperCase())
  const groups = new Map()
  const cabinetGroups = new Map()
  for (const row of rows) {
    const cabinet = row.cabinet.trim()
    const cabinetKey = cabinet.toLowerCase()
    if (!cabinetGroups.has(cabinetKey)) {
      cabinetGroups.set(cabinetKey, { cabinet, total: 0, caseIdentified: 0, smallClass: 0, weightDocumented: 0, dimensionDocumented: 0 })
    }
    const cabinetGroup = cabinetGroups.get(cabinetKey)
    cabinetGroup.total++
    if (isSmall(row)) cabinetGroup.smallClass++
    if (row.case_id !== null) cabinetGroup.caseIdentified++
    if (row.weight_kg !== null) cabinetGroup.weightDocumented++
    if (row.length_mm !== null && row.width_mm !== null && row.height_mm !== null) cabinetGroup.dimensionDocumented++
    const category = hardwareCategory(row.type)
    if (!groups.has(category)) {
      groups.set(category, {
        category,
        total: 0,
        weightDocumented: 0,
        caseIdentified: 0,
        weightSum: 0,
        dimensionDocumented: 0,
        minLength: null,
        maxLength: null,
        minWidth: null,
        maxWidth: null,
        minHeight: null,
        maxHeight: null,
        caseIds: new Set(),
        smallClass: 0,
      })
    }
    const group = groups.get(category)
    group.total++
    if (isSmall(row)) group.smallClass++
    if (row.weight_kg !== null) {
      group.weightDocumented++
      group.weightSum += row.weight_kg
    }
    if (row.length_mm !== null && row.width_mm !== null && row.height_mm !== null) {
      group.dimensionDocumented++
      group.minLength = group.minLength === null ? row.length_mm : Math.min(group.minLength, row.length_mm)
      group.maxLength = group.maxLength === null ? row.length_mm : Math.max(group.maxLength, row.length_mm)
      group.minWidth = group.minWidth === null ? row.width_mm : Math.min(group.minWidth, row.width_mm)
      group.maxWidth = group.maxWidth === null ? row.width_mm : Math.max(group.maxWidth, row.width_mm)
      group.minHeight = group.minHeight === null ? row.height_mm : Math.min(group.minHeight, row.height_mm)
      group.maxHeight = group.maxHeight === null ? row.height_mm : Math.max(group.maxHeight, row.height_mm)
    }
    if (row.case_id !== null) {
      group.caseIdentified++
      group.caseIds.add(row.case_id)
    }
  }

  const types = [...groups.values()]
    .map((group) => ({
      category: group.category,
      total: group.total,
      caseIdentified: group.caseIdentified,
      smallClass: group.smallClass,
      caseRemaining: group.total - group.caseIdentified - group.smallClass,
      weightDocumented: group.weightDocumented,
      weightRemaining: group.total - group.weightDocumented,
      averageWeightKg: group.weightDocumented ? group.weightSum / group.weightDocumented : null,
      dimensionDocumented: group.dimensionDocumented,
      sizeRange: group.dimensionDocumented ? {
        minLength: group.minLength,
        maxLength: group.maxLength,
        minWidth: group.minWidth,
        maxWidth: group.maxWidth,
        minHeight: group.minHeight,
        maxHeight: group.maxHeight,
      } : null,
      differentBoxes: group.caseIds.size,
    }))
    .sort((left, right) => right.total - left.total || left.category.localeCompare(right.category))

  const documentedBoxes = cache.prepare('SELECT COUNT(*) AS count FROM hardware_cases').get().count
  const remainingBoxes = cache.prepare('SELECT COUNT(*) AS count FROM reserved_case_codes').get().count
  response.json({
    scope: SCOPE_LABEL,
    boxes: { documented: documentedBoxes, remaining: remainingBoxes, total: documentedBoxes + remainingBoxes },
    hardware: {
      total: rows.length,
      caseIdentified: types.reduce((sum, item) => sum + item.caseIdentified, 0),
      smallClass: types.reduce((sum, item) => sum + item.smallClass, 0),
      caseRemaining: types.reduce((sum, item) => sum + item.caseRemaining, 0),
      weightDocumented: types.reduce((sum, item) => sum + item.weightDocumented, 0),
      weightRemaining: types.reduce((sum, item) => sum + item.weightRemaining, 0),
    },
    types,
    measurementPoints: rows
      .filter((row) => row.package_code !== null
        && ((Number.isFinite(row.weight_kg) && row.weight_kg >= 0)
          || (Number.isFinite(row.volume_mm3) && row.volume_mm3 >= 0)))
      .map((row) => ({
        packageCode: row.package_code,
        barcode: row.barcode,
        name: row.name,
        category: hardwareCategory(row.type),
        volumeCm3: Number.isFinite(row.volume_mm3) && row.volume_mm3 >= 0 ? row.volume_mm3 / 1000 : null,
        weightKg: Number.isFinite(row.weight_kg) && row.weight_kg >= 0 ? row.weight_kg : null,
      })),
    cabinets: [...cabinetGroups.values()]
      .map((group) => ({
        ...group,
        caseRemaining: group.total - group.caseIdentified - group.smallClass,
        weightRemaining: group.total - group.weightDocumented,
        dimensionRemaining: group.total - group.dimensionDocumented,
      }))
      .sort((left, right) => Number(!left.cabinet) - Number(!right.cabinet)
        || left.cabinet.localeCompare(right.cabinet, undefined, { numeric: true, sensitivity: 'base' })),
  })
})

app.get('/api/documentation-status/large-cases', (_request, response) => {
  const hardware = cache.prepare('SELECT barcode, name, type, system, cabinet, drawer FROM inventory').all()
  for (const row of adiInventory.snapshotRows()) {
    hardware.push({ barcode: row.barcode.trim() || row.adiHardwareId, name: row.name, type: row.type, system: row.system, cabinet: row.cabinet, drawer: row.drawer })
  }
  const membersOf = new Map()
  for (const m of cache.prepare('SELECT package_id, barcode, role FROM package_members').all()) {
    if (!membersOf.has(m.package_id)) membersOf.set(m.package_id, [])
    membersOf.get(m.package_id).push({ barcode: m.barcode, role: m.role })
  }
  const packages = cache.prepare(`
    SELECT p.id, p.package_code AS code, c.id AS caseId, c.name AS caseName, c.box_code AS caseCode, c.shape,
      c.dim_a AS dimA, c.dim_b AS dimB, c.dim_c AS dimC
    FROM storage_packages p JOIN hardware_cases c ON c.id = p.case_id
  `).all().map((p) => ({ ...p, members: membersOf.get(p.id) ?? [] }))
  // Only cabinets in scope: hardware there, and the cases whose primary hardware is there.
  const inScope = hardware.filter((row) => inHardwareScope(row.cabinet))
  const scoped = new Set(inScope.map((row) => String(row.barcode).trim().toUpperCase()))
  const scopedPackages = packages.filter((p) => p.members.some((m) => m.role === 'primary' && scoped.has(String(m.barcode).trim().toUpperCase())))
  response.json(analyzeLargeCases({ hardware: inScope, packages: scopedPackages }))
})

app.get('/api/trays/:trayCode', (request, response) => {
  const code = String(request.params.trayCode ?? '').trim()
  const row = cache.prepare('SELECT * FROM storage_trays WHERE tray_code = ? COLLATE NOCASE').get(code)
  if (!row) return response.status(404).json({ error: 'Tray not found.' })
  response.json(trayData(row))
})

app.get('/api/packages/resolve/:identifier', (request, response) => {
  const identifier = String(request.params.identifier ?? '').trim()
  const row = cache.prepare(`
    SELECT DISTINCT p.package_code, p.primary_barcode, i.name AS primary_name,
      c.name AS case_name, c.box_code AS case_code, p.gross_weight_kg,
      (SELECT COUNT(*) FROM package_members count_members WHERE count_members.package_id = p.id) AS member_count,
      t.tray_code
    FROM storage_packages p
    JOIN package_members m ON m.package_id = p.id
    JOIN inventory i ON i.barcode = p.primary_barcode COLLATE NOCASE
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    WHERE p.package_code = ? COLLATE NOCASE OR m.barcode = ? COLLATE NOCASE
    LIMIT 1
  `).get(identifier, identifier)
  if (!row) return response.status(404).json({ error: 'No registered package matched that code or hardware barcode.' })
  response.json(packageSummary(row))
})

app.put('/api/trays', (request, response, next) => {
  try {
    const cabinet = normalizeTrayPart(request.body.cabinet)
    const drawer = normalizeTrayPart(request.body.drawer)
    const trayNumber = normalizeTrayPart(request.body.trayNumber)
    if (!cabinet || !drawer || !trayNumber) return response.status(400).json({ error: 'Cabinet, drawer, and tray number are required.' })
    const caseId = Number(request.body.caseId)
    if (!Number.isInteger(caseId) || !cache.prepare('SELECT id FROM hardware_cases WHERE id = ?').get(caseId)) {
      return response.status(400).json({ error: 'Select a valid tray type.' })
    }
    const code = trayCode(cabinet, drawer, trayNumber)
    const packageCodes = Array.isArray(request.body.packageCodes)
      ? [...new Set(request.body.packageCodes.map((value) => String(value).trim().toUpperCase()).filter(Boolean))]
      : []
    const packages = []
    for (const packageCode of packageCodes) {
      const packageRow = cache.prepare('SELECT id, package_code FROM storage_packages WHERE package_code = ? COLLATE NOCASE').get(packageCode)
      if (!packageRow) return response.status(400).json({ error: `Package ${packageCode} does not exist.` })
      const assignment = cache.prepare(`
        SELECT t.tray_code FROM tray_packages tp JOIN storage_trays t ON t.id = tp.tray_id
        WHERE tp.package_id = ?
      `).get(packageRow.id)
      if (assignment && assignment.tray_code.toLowerCase() !== code.toLowerCase()) {
        return response.status(409).json({ error: `Package ${packageCode} is already assigned to tray ${assignment.tray_code}.` })
      }
      packages.push(packageRow)
    }

    const updatedAt = new Date().toISOString()
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare(`
        INSERT INTO storage_trays (tray_code, cabinet, drawer, tray_number, case_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(tray_code) DO UPDATE SET cabinet = excluded.cabinet, drawer = excluded.drawer,
          tray_number = excluded.tray_number, case_id = excluded.case_id, updated_at = excluded.updated_at
      `).run(code, cabinet, drawer, trayNumber, caseId, updatedAt)
      const tray = cache.prepare('SELECT * FROM storage_trays WHERE tray_code = ? COLLATE NOCASE').get(code)
      cache.prepare('DELETE FROM tray_packages WHERE tray_id = ?').run(tray.id)
      const insert = cache.prepare('INSERT INTO tray_packages (tray_id, package_id, added_at) VALUES (?, ?, ?)')
      packages.forEach((item) => insert.run(tray.id, item.id, updatedAt))
      cache.exec('COMMIT')
      response.json(trayData(tray))
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  } catch (error) {
    next(error)
  }
})

// A shelf is an inventory cabinet + drawer (e.g. WS10:4). The raw inventory location is used,
// so hardware later moved into a tray still counts toward its original shelf (already matched).
// ADI-only hardware (ADI HMS, not in Maxim HWCDB) is included at its StockPosition shelf; items without an
// ADI barcode use the ADI hardware ID as their identifier.
function shelfHardware(cabinet, drawer, adiLocated = adiInventory.locatedRows()) {
  const rows = cache.prepare(`
    SELECT i.barcode, i.name, i.type, i.slot, p.package_code AS packageCode, c.name AS caseName,
      c.box_code AS caseCode, t.tray_code AS trayCode
    FROM inventory i
    LEFT JOIN package_members m ON m.barcode = i.barcode COLLATE NOCASE
    LEFT JOIN storage_packages p ON p.id = m.package_id
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    WHERE i.cabinet = ? COLLATE NOCASE AND i.drawer = ? COLLATE NOCASE
    ORDER BY i.slot COLLATE NOCASE, i.barcode COLLATE NOCASE
  `).all(cabinet, drawer)
  const packageOf = cache.prepare(`
    SELECT p.package_code AS packageCode, c.name AS caseName, c.box_code AS caseCode, t.tray_code AS trayCode
    FROM package_members m
    JOIN storage_packages p ON p.id = m.package_id
    LEFT JOIN hardware_cases c ON c.id = p.case_id
    LEFT JOIN tray_packages tp ON tp.package_id = p.id
    LEFT JOIN storage_trays t ON t.id = tp.tray_id
    WHERE m.barcode = ? COLLATE NOCASE LIMIT 1
  `)
  const adiRows = adiLocated
    .filter((item) => item.cabinet.toLowerCase() === cabinet.toLowerCase() && item.drawer.toLowerCase() === drawer.toLowerCase())
    .sort((a, b) => a.slot.localeCompare(b.slot, undefined, { numeric: true }) || a.barcode.localeCompare(b.barcode))
    .map((item) => ({ barcode: item.barcode, name: item.name, type: item.type, slot: item.slot, source: 'ADI', adiHardwareId: item.adiHardwareId,
      packageCode: null, caseName: null, caseCode: null, trayCode: null, ...packageOf.get(item.barcode) }))
  const unique = new Map()
  for (const row of [...rows.map((row) => ({ ...row, source: 'HWCDB', adiHardwareId: null })), ...adiRows]) {
    const key = row.barcode.toLowerCase()
    if (unique.has(key)) continue
    const status = bulkHardwareStatus(row.barcode)
    unique.set(key, { ...row, matched: Boolean(status.error), matchedReason: status.error })
  }
  return [...unique.values()]
}

function shelfParams(source, response) {
  const cabinet = String(source.cabinet ?? '').trim()
  const drawer = String(source.drawer ?? '').trim()
  if (!cabinet || !drawer) {
    response.status(400).json({ error: 'Select a shelf (cabinet and drawer).' })
    return null
  }
  return { cabinet, drawer }
}

app.get('/api/hardware-data/shelves', (_request, response) => {
  const shelves = cache.prepare(`
    SELECT i.cabinet, i.drawer, COUNT(DISTINCT LOWER(i.barcode)) AS total,
      COUNT(DISTINCT CASE WHEN m.barcode IS NULL AND d.barcode IS NULL THEN LOWER(i.barcode) END) AS unmatched
    FROM inventory i
    LEFT JOIN package_members m ON m.barcode = i.barcode COLLATE NOCASE
    LEFT JOIN hardware_physical_data d ON d.barcode = i.barcode COLLATE NOCASE
    WHERE TRIM(i.cabinet) <> '' AND TRIM(i.drawer) <> ''
    GROUP BY i.cabinet COLLATE NOCASE, i.drawer COLLATE NOCASE
  `).all()
  // Add located ADI-only hardware to its shelf, creating shelves that only hold ADI hardware.
  const byKey = new Map(shelves.map((shelf) => [`${shelf.cabinet}:${shelf.drawer}`.toLowerCase(), shelf]))
  const isMatched = cache.prepare(`
    SELECT EXISTS (SELECT 1 FROM package_members WHERE barcode = ?1 COLLATE NOCASE)
      OR EXISTS (SELECT 1 FROM hardware_physical_data WHERE barcode = ?1 COLLATE NOCASE) AS matched
  `)
  for (const item of adiInventory.locatedRows()) {
    if (!item.drawer || item.drawer === '-') continue
    const key = `${item.cabinet}:${item.drawer}`.toLowerCase()
    let shelf = byKey.get(key)
    if (!shelf) byKey.set(key, shelf = { cabinet: item.cabinet, drawer: item.drawer, total: 0, unmatched: 0 })
    shelf.total++
    if (!isMatched.get(item.barcode).matched) shelf.unmatched++
  }
  response.json([...byKey.values()].filter((shelf) => inHardwareScope(shelf.cabinet)))
})

app.get('/api/hardware-data/shelf', (request, response) => {
  const shelf = shelfParams(request.query, response)
  if (!shelf) return
  const hardware = shelfHardware(shelf.cabinet, shelf.drawer)
  if (!hardware.length) return response.status(404).json({ error: `No hardware on shelf ${shelf.cabinet}:${shelf.drawer}.` })
  response.json({ ...shelf, hardware })
})

// Matches every not-yet-matched hardware on the given shelves to the case in one transaction;
// already matched hardware is left unchanged. Body: { caseId, shelves: [{ cabinet, drawer }] }
// (a single { cabinet, drawer } is also accepted).
app.post('/api/hardware-data/shelf', (request, response, next) => {
  try {
    const selectedCase = selectedCaseFromBody(request.body, response)
    if (!selectedCase) return
    const input = Array.isArray(request.body.shelves) ? request.body.shelves : [request.body]
    if (!input.length || input.length > 100) return response.status(400).json({ error: 'Select between 1 and 100 shelves.' })
    const shelves = new Map()
    for (const item of input) {
      const shelf = shelfParams(item ?? {}, response)
      if (!shelf) return
      shelves.set(`${shelf.cabinet}:${shelf.drawer}`.toLowerCase(), shelf)
    }
    const unmatched = new Map()
    const results = []
    let skipped = 0
    for (const shelf of shelves.values()) {
      const hardware = shelfHardware(shelf.cabinet, shelf.drawer)
      if (!hardware.length) return response.status(404).json({ error: `No hardware on shelf ${shelf.cabinet}:${shelf.drawer}.` })
      let added = 0
      for (const item of hardware) {
        if (item.matched || unmatched.has(item.barcode.toLowerCase())) { skipped += item.matched ? 1 : 0; continue }
        unmatched.set(item.barcode.toLowerCase(), item.barcode)
        added++
      }
      results.push({ cabinet: shelf.cabinet, drawer: shelf.drawer, added, skipped: hardware.filter((item) => item.matched).length })
    }
    if (!unmatched.size) {
      const label = [...shelves.values()].map((shelf) => `${shelf.cabinet}:${shelf.drawer}`).join(', ')
      return response.status(409).json({ error: `Every hardware on ${shelves.size === 1 ? 'shelf' : 'shelves'} ${label} is already matched.` })
    }
    response.status(201).json({ packages: createCasePackages(selectedCase, [...unmatched.values()]), skipped, shelves: results })
  } catch (error) {
    next(error)
  }
})

app.get('/api/hardware-data/search/results', (request, response) => {
  const query = String(request.query.q ?? '').trim()
  if (!query) return response.json([])
  const matches = cache.prepare(`
    SELECT barcode, name, type, system, location, cabinet, drawer, slot
    FROM inventory
    WHERE barcode = ? COLLATE NOCASE OR name LIKE ? COLLATE NOCASE
    ORDER BY CASE WHEN barcode = ? COLLATE NOCASE THEN 0 ELSE 1 END,
             name COLLATE NOCASE,
             barcode COLLATE NOCASE
    LIMIT 50
  `).all(query, `%${query}%`, query)
  response.json(matches)
})

app.get('/api/hardware-data/:barcode', (request, response) => {
  const barcode = String(request.params.barcode ?? '').trim()
  const result = hardwareDataForBarcode(barcode)
  if (!result) return response.status(404).json({ error: 'Hardware barcode not found.' })
  response.json(result)
})

app.delete('/api/hardware-data/:barcode/package', (request, response, next) => {
  try {
    const barcode = String(request.params.barcode ?? '').trim()
    const hardware = cache.prepare('SELECT barcode FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1').get(barcode)
    if (!hardware) return response.status(404).json({ error: 'Hardware barcode not found.' })
    const packageRow = cache.prepare(`
      SELECT p.* FROM package_members m JOIN storage_packages p ON p.id = m.package_id
      WHERE m.barcode = ? COLLATE NOCASE LIMIT 1
    `).get(hardware.barcode)
    if (!packageRow) return response.status(404).json({ error: 'This hardware is not assigned to a package.' })

    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare('DELETE FROM package_members WHERE package_id = ?').run(packageRow.id)
      cache.prepare('DELETE FROM storage_packages WHERE id = ?').run(packageRow.id)
      cache.prepare('DELETE FROM hardware_physical_data WHERE barcode = ? COLLATE NOCASE').run(packageRow.primary_barcode)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
    response.json(hardwareDataForBarcode(hardware.barcode))
  } catch (error) {
    next(error)
  }
})

// Creates one package per barcode, sized from the case. Callers must validate the barcodes first.
function createCasePackages(selectedCase, barcodes) {
  const caseId = selectedCase.id
  const lengthMm = selectedCase.dim_a
  const widthMm = selectedCase.shape === 'rectangle' ? selectedCase.dim_b : selectedCase.dim_a
  const heightMm = selectedCase.dim_c
  const volumeMm3 = lengthMm * widthMm * heightMm
  const updatedAt = new Date().toISOString()
  const packages = []
  cache.exec('BEGIN IMMEDIATE')
  try {
    const savePhysicalData = cache.prepare(`
      INSERT INTO hardware_physical_data
        (barcode, case_id, weight_kg, length_mm, width_mm, height_mm, volume_mm3, updated_at)
      VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
      ON CONFLICT(barcode) DO UPDATE SET case_id = excluded.case_id, weight_kg = excluded.weight_kg,
        length_mm = excluded.length_mm, width_mm = excluded.width_mm, height_mm = excluded.height_mm,
        volume_mm3 = excluded.volume_mm3, updated_at = excluded.updated_at
    `)
    for (const barcode of barcodes) {
      const id = createStoragePackage(barcode, {
        caseId, weightKg: null, lengthMm, widthMm, heightMm, volumeMm3, updatedAt,
      })
      savePhysicalData.run(barcode, caseId, lengthMm, widthMm, heightMm, volumeMm3, updatedAt)
      packages.push({ barcode, packageCode: generatedPackageCode(id) })
    }
    cache.exec('COMMIT')
  } catch (error) {
    cache.exec('ROLLBACK')
    throw error
  }
  return packages
}

function selectedCaseFromBody(body, response) {
  const caseId = Number(body.caseId)
  if (!Number.isSafeInteger(caseId) || caseId <= 0) {
    response.status(400).json({ error: 'Select a hardware case for the batch.' })
    return null
  }
  const selectedCase = cache.prepare('SELECT * FROM hardware_cases WHERE id = ?').get(caseId)
  if (!selectedCase) {
    response.status(400).json({ error: 'Selected hardware case does not exist.' })
    return null
  }
  return selectedCase
}

app.post('/api/hardware-data/bulk', (request, response, next) => {
  try {
    const selectedCase = selectedCaseFromBody(request.body, response)
    if (!selectedCase) return
    const input = request.body.barcodes
    if (!Array.isArray(input) || input.length === 0 || input.some((value) => typeof value !== 'string' || !value.trim())) {
      return response.status(400).json({ error: 'Provide a non-empty list of hardware barcodes.' })
    }
    const barcodes = [...new Map(input.map((value) => [value.trim().toLowerCase(), value.trim()])).values()]
    const issues = []
    const hardwareRows = []
    for (const barcode of barcodes) {
      const status = bulkHardwareStatus(barcode)
      if (status.error) issues.push({ barcode: status.barcode, error: status.error })
      else hardwareRows.push({ barcode: status.barcode })
    }
    if (issues.length) {
      return response.status(409).json({ error: 'Batch not saved. Resolve these barcodes and try again.', issues })
    }
    response.status(201).json({ packages: createCasePackages(selectedCase, hardwareRows.map((row) => row.barcode)) })
  } catch (error) {
    next(error)
  }
})

app.put('/api/hardware-data/:barcode', (request, response, next) => {
  try {
    const barcode = String(request.params.barcode ?? '').trim()
    const hardware = cache.prepare('SELECT barcode FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1').get(barcode)
    if (!hardware) return response.status(404).json({ error: 'Hardware barcode not found.' })

    const existingPackage = cache.prepare(`
      SELECT p.* FROM package_members m JOIN storage_packages p ON p.id = m.package_id
      WHERE m.barcode = ? COLLATE NOCASE LIMIT 1
    `).get(hardware.barcode)

    const caseId = request.body.caseId === null || request.body.caseId === '' ? null : Number(request.body.caseId)
    if (caseId !== null && !cache.prepare('SELECT id FROM hardware_cases WHERE id = ?').get(caseId)) {
      return response.status(400).json({ error: 'Selected hardware case does not exist.' })
    }

    const optionalNumber = (value) => value === null || value === '' || value === undefined ? null : Number(value)
    const weightKg = optionalNumber(request.body.weightKg)
    const lengthMm = optionalNumber(request.body.lengthMm)
    const widthMm = optionalNumber(request.body.widthMm)
    const heightMm = optionalNumber(request.body.heightMm)
    const values = [weightKg, lengthMm, widthMm, heightMm]
    if (values.some((value) => value !== null && (!Number.isFinite(value) || value < 0))) {
      return response.status(400).json({ error: 'Weight and dimensions must be positive numbers.' })
    }

    const hasDimensions = lengthMm !== null && widthMm !== null && heightMm !== null
    const volumeMm3 = hasDimensions ? lengthMm * widthMm * heightMm : null
    const updatedAt = new Date().toISOString()
    const attachmentsSupplied = Array.isArray(request.body.attachedBarcodes)
    const attachedBarcodes = attachmentsSupplied
      ? [...new Set(request.body.attachedBarcodes.map((value) => String(value).trim()).filter(Boolean))]
      : existingPackage
        ? cache.prepare("SELECT barcode FROM package_members WHERE package_id = ? AND role = 'attached'").all(existingPackage.id).map((row) => row.barcode)
        : []
    const primaryBarcode = existingPackage?.primary_barcode ?? hardware.barcode
    const normalizedPrimary = primaryBarcode.toLowerCase()
    if (attachedBarcodes.some((value) => value.toLowerCase() === normalizedPrimary)) {
      return response.status(400).json({ error: 'Primary hardware cannot also be attached hardware.' })
    }

    const attachmentRows = []
    for (const attachedBarcode of attachedBarcodes) {
      const attached = cache.prepare('SELECT barcode FROM inventory WHERE barcode = ? COLLATE NOCASE LIMIT 1').get(attachedBarcode)
      if (!attached) return response.status(400).json({ error: `Attached hardware ${attachedBarcode} was not found.` })
      const membership = cache.prepare('SELECT package_id FROM package_members WHERE barcode = ? COLLATE NOCASE').get(attached.barcode)
      if (membership && (!existingPackage || membership.package_id !== existingPackage.id)) {
        return response.status(409).json({ error: `Hardware ${attached.barcode} already belongs to another package.` })
      }
      attachmentRows.push(attached)
    }

    cache.exec('BEGIN IMMEDIATE')
    try {
      const packageId = existingPackage
        ? existingPackage.id
        : createStoragePackage(primaryBarcode, { caseId, weightKg, lengthMm, widthMm, heightMm, volumeMm3, updatedAt })
      if (existingPackage) {
        cache.prepare(`
          UPDATE storage_packages SET case_id = ?, gross_weight_kg = ?, length_mm = ?, width_mm = ?,
            height_mm = ?, volume_mm3 = ?, updated_at = ? WHERE id = ?
        `).run(caseId, weightKg, lengthMm, widthMm, heightMm, volumeMm3, updatedAt, packageId)
      }
      if (attachmentsSupplied) {
        cache.prepare("DELETE FROM package_members WHERE package_id = ? AND role = 'attached'").run(packageId)
        const insertMember = cache.prepare(`
          INSERT INTO package_members (package_id, barcode, role, added_at) VALUES (?, ?, 'attached', ?)
        `)
        attachmentRows.forEach((attached) => insertMember.run(packageId, attached.barcode, updatedAt))
      }
      cache.prepare(`
        INSERT INTO hardware_physical_data
          (barcode, case_id, weight_kg, length_mm, width_mm, height_mm, volume_mm3, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(barcode) DO UPDATE SET case_id = excluded.case_id, weight_kg = excluded.weight_kg,
          length_mm = excluded.length_mm, width_mm = excluded.width_mm, height_mm = excluded.height_mm,
          volume_mm3 = excluded.volume_mm3, updated_at = excluded.updated_at
      `).run(primaryBarcode, caseId, weightKg, lengthMm, widthMm, heightMm, volumeMm3, updatedAt)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }

    response.json(hardwareDataForBarcode(primaryBarcode))
  } catch (error) {
    next(error)
  }
})

app.get('/api/inventory', (_request, response) => {
  response.json(getSnapshot())
})

app.get('/api/inventory/status', (_request, response) => {
  const count = cache.prepare('SELECT COUNT(*) AS count FROM inventory').get().count
  const updatedAt = cache.prepare("SELECT value FROM metadata WHERE key = 'updatedAt'").get()?.value ?? null
  response.json({ count, updatedAt, refreshing: Boolean(refreshPromise), adiCount: adiInventory.count(), adiUpdatedAt: adiInventory.updatedAt(), adiError })
})

app.post('/api/inventory/refresh', async (_request, response, next) => {
  try {
    response.json(await importAll())
  } catch (error) {
    next(error)
  }
})

app.use((error, _request, response, _next) => {
  console.error('Inventory API error:', error.message)
  response.status(500).json({ error: 'Inventory refresh failed. Check the database connection and server log.' })
})

app.listen(port, '127.0.0.1', () => {
  console.log(`Inventory API listening on http://127.0.0.1:${port}`)
  const count = cache.prepare('SELECT COUNT(*) AS count FROM inventory').get().count
  if (count === 0) {
    importInventory()
      .then((result) => console.log(`Initial inventory import complete: ${result.count} records`))
      .catch((error) => console.error('Initial inventory import failed:', error.message))
  }
  if (adiInventory.configured && adiInventory.count() === 0) {
    importAdiInventory().then((result) => result && console.log(`Initial ADI HMS import complete: ${result.count} records`))
  }
})