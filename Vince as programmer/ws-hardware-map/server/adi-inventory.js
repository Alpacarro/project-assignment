import sql from 'mssql'

// Latest status at any site decides whether the item is still in Thailand: cards that moved to another
// site (or are in transfer, in transit, on hold or scrapped) are left out, as are correlation wafers.
export const ADI_EXCLUDED_STATUSES = ['TGXFER', 'TGINTRAN', 'TGHOLD', 'TGSCRAP']
export const ADI_EXCLUDED_TYPES = ['CORR WAFER']

export const ADI_INVENTORY_QUERY = `
WITH AdthInventory AS (
  SELECT hi.*, ROW_NUMBER() OVER (PARTITION BY hi.HardwareId ORDER BY hi.ChangedDate DESC) AS rn
  FROM dbo.HWInventory hi
  WHERE hi.Source = 'ADTH' AND hi.TestType = 'PRB'
    AND ISNULL(RTRIM(hi.Type), '') NOT IN (${ADI_EXCLUDED_TYPES.map((type) => `'${type}'`).join(', ')})
), LatestStatus AS (
  SELECT hs.HardwareId, RTRIM(hs.Source) AS Source, RTRIM(hs.Status) AS Status, hs.ChangedDate,
    ROW_NUMBER() OVER (PARTITION BY hs.HardwareId ORDER BY hs.ChangedDate DESC) AS rn
  FROM dbo.HWStatus hs
  WHERE hs.HardwareId IN (SELECT HardwareId FROM AdthInventory)
)
SELECT RTRIM(hi.HardwareId) AS HardwareId,
  RTRIM(ISNULL(hi.Barcode, '')) AS Barcode,
  RTRIM(ISNULL(hi.PSpecs, '')) AS PSpecs,
  RTRIM(ISNULL(hi.HWName, '')) AS HWName,
  RTRIM(ISNULL(hi.Type, '')) AS Type,
  RTRIM(ISNULL(hi.Tester, '')) AS Tester,
  RTRIM(ISNULL(hi.StockPosition, '')) AS StockPosition,
  ls.Status, ls.ChangedDate
FROM AdthInventory hi
JOIN LatestStatus ls ON ls.HardwareId = hi.HardwareId AND ls.rn = 1
WHERE hi.rn = 1 AND ls.Source = 'ADTH'
  AND ls.Status NOT IN (${ADI_EXCLUDED_STATUSES.map((status) => `'${status}'`).join(', ')})
  AND ISNULL(RTRIM(hi.InvtStatus), '') <> 'SCRAP'
ORDER BY hi.HardwareId
`

/**
 * Cabinet location from ADI StockPosition. Recognised formats (anything else stays unlocated):
 *   B1L1-WS50/1/3 → WS50, shelf 1, slot 3     B1L1-CW4/9 → CW4, shelf 9, no slot
 *   WS49:1:1 / WS53:3 (older format)
 *   B1L1-NEW/2, B1L1-NEW:9, NEW:9, B1L1-NEW1 → NEW, shelf 2 / 9 / 1;  B1L1-NEW, B1L1- NEW → NEW, no shelf
 * Shelves map to Maxim drawers; a missing shelf or slot is "-", as in Maxim HWCDB.
 */
export function parseStockPosition(value) {
  const text = String(value ?? '').trim()
  const newShelf = text.match(/^(?:B\d+L\d+-\s*)?NEW\s*(?:[/:]\s*)?(\d+)?$/i)
  if (newShelf) return { cabinet: 'NEW', drawer: newShelf[1] ? String(Number(newShelf[1])) : '-', slot: '-' }
  const match = text.match(/^B\d+L\d+-\s*(WS|CW)(\d+)\/([0-9]+[A-Z]?)(?:\/([0-9]+))?(?![\w/])/i)
    ?? text.match(/^(WS|CW)(\d+)\s*:\s*([0-9]+[A-Z]?)(?:\s*:\s*([0-9]+))?(?![\w:])/i)
  if (!match) return null
  return { cabinet: `${match[1].toUpperCase()}${Number(match[2])}`, drawer: match[3].toUpperCase(), slot: match[4] ?? '-' }
}

/** ADI names are often only "(#4) (FM)"; prefix the program spec so rows stay identifiable. */
export function adiDisplayName(pspecs, hwName) {
  const spec = String(pspecs ?? '').trim()
  const name = String(hwName ?? '').replace(/\s+/g, ' ').trim()
  if (!spec) return name
  if (!name || name.toUpperCase() === spec.toUpperCase()) return spec
  return name.toUpperCase().includes(spec.toUpperCase()) ? name : `${spec} ${name}`
}

/** Identifier used for packages of ADI-only hardware: the barcode, or the ADI hardware ID when the barcode is blank. */
export const adiIdentifier = (row) => String(row.barcode ?? '').trim() || String(row.hardware_id ?? '').trim()

export function createAdiInventory(cache, env = process.env) {
  cache.exec(`
    CREATE TABLE IF NOT EXISTS adi_inventory (
      hardware_id TEXT PRIMARY KEY,
      barcode TEXT NOT NULL,
      pspecs TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      tester TEXT NOT NULL,
      status TEXT NOT NULL,
      status_changed TEXT,
      stock_position TEXT NOT NULL
    );
  `)
  const configured = Boolean(env.ADI_DB_HOST && env.ADI_DB_USER && env.ADI_DB_PASSWORD)
  let poolPromise = null

  function connect() {
    poolPromise ??= new sql.ConnectionPool({
      server: env.ADI_DB_HOST,
      port: Number(env.ADI_DB_PORT) || 1433,
      user: env.ADI_DB_USER,
      password: env.ADI_DB_PASSWORD,
      database: env.ADI_DB_NAME || 'SQL_HMS_CENTRAL',
      options: { encrypt: true, trustServerCertificate: true, readOnlyIntent: true },
      requestTimeout: 120_000,
      pool: { max: 2 },
    }).connect().catch((error) => {
      poolPromise = null
      throw error
    })
    return poolPromise
  }

  function replaceRows(rows) {
    const insert = cache.prepare(`
      INSERT OR REPLACE INTO adi_inventory (hardware_id, barcode, pspecs, name, type, tester, status, status_changed, stock_position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const updatedAt = new Date().toISOString()
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.exec('DELETE FROM adi_inventory')
      for (const row of rows) {
        insert.run(
          String(row.HardwareId), String(row.Barcode ?? ''), String(row.PSpecs ?? ''), String(row.HWName ?? ''),
          String(row.Type ?? ''), String(row.Tester ?? ''), String(row.Status ?? ''),
          row.ChangedDate instanceof Date ? row.ChangedDate.toISOString() : row.ChangedDate ?? null,
          String(row.StockPosition ?? ''),
        )
      }
      cache.prepare(`
        INSERT INTO metadata (key, value) VALUES ('adiUpdatedAt', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(updatedAt)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
    return { count: rows.length, updatedAt }
  }

  async function importAdi() {
    if (!configured) throw new Error('ADI HMS settings (ADI_DB_HOST, ADI_DB_USER, ADI_DB_PASSWORD) are missing')
    const pool = await connect()
    const result = await pool.request().query(ADI_INVENTORY_QUERY)
    return replaceRows(result.recordset)
  }

  /**
   * ADI hardware in the Hardware database shape, located from StockPosition when it is in a recognised
   * format. Items whose barcode is
   * already in the Maxim HWCDB inventory are skipped, so each physical item is listed once.
   */
  function snapshotRows() {
    return cache.prepare(`
      SELECT a.rowid, a.hardware_id, a.barcode, a.pspecs, a.name, a.type, a.tester, a.status, a.stock_position,
        p.package_code AS packageCode, m.role AS packageRole, c.name AS caseName, c.box_code AS caseCode,
        p.gross_weight_kg AS grossWeightKg, p.length_mm AS lengthMm, p.width_mm AS widthMm, p.height_mm AS heightMm,
        p.volume_mm3 AS volumeMm3, t.tray_code AS trayCode, tc.name AS trayCaseName, tc.box_code AS trayCaseCode
      FROM adi_inventory a
      LEFT JOIN package_members m ON m.barcode = (CASE WHEN TRIM(a.barcode) <> '' THEN TRIM(a.barcode) ELSE TRIM(a.hardware_id) END) COLLATE NOCASE
      LEFT JOIN storage_packages p ON p.id = m.package_id
      LEFT JOIN hardware_cases c ON c.id = p.case_id
      LEFT JOIN tray_packages tp ON tp.package_id = p.id
      LEFT JOIN storage_trays t ON t.id = tp.tray_id
      LEFT JOIN hardware_cases tc ON tc.id = t.case_id
      WHERE a.barcode = '' OR NOT EXISTS (SELECT 1 FROM inventory i WHERE i.barcode = a.barcode COLLATE NOCASE)
      ORDER BY a.hardware_id
    `).all().map((row) => {
      const position = parseStockPosition(row.stock_position)
      return {
        id: -row.rowid,
        barcode: row.barcode,
        name: adiDisplayName(row.pspecs, row.name),
        type: row.type,
        system: row.tester,
        location: row.status,
        cabinet: position?.cabinet ?? '',
        drawer: position?.drawer ?? '',
        slot: position?.slot ?? '',
        site: 'THAILAND',
        wsFt: 'PRB',
        source: 'ADI',
        adiHardwareId: row.hardware_id,
        adiStockPosition: row.stock_position,
        packageCode: row.packageCode ?? null, packageRole: row.packageRole ?? null, caseName: row.caseName ?? null, caseCode: row.caseCode ?? null,
        grossWeightKg: row.grossWeightKg ?? null, lengthMm: row.lengthMm ?? null, widthMm: row.widthMm ?? null, heightMm: row.heightMm ?? null,
        volumeMm3: row.volumeMm3 ?? null, trayCode: row.trayCode ?? null, trayCaseName: row.trayCaseName ?? null, trayCaseCode: row.trayCaseCode ?? null,
      }
    })
  }

  /**
   * ADI-only items (not in the Maxim HWCDB inventory) with a recognised StockPosition, for shelf matching.
   * `barcode` is the identifier used for packages: the ADI barcode, or the ADI hardware ID when there is none.
   */
  function locatedRows() {
    return cache.prepare(`
      SELECT a.hardware_id, a.barcode, a.pspecs, a.name, a.type, a.stock_position
      FROM adi_inventory a
      WHERE a.barcode = '' OR NOT EXISTS (SELECT 1 FROM inventory i WHERE i.barcode = a.barcode COLLATE NOCASE)
      ORDER BY a.hardware_id
    `).all().flatMap((row) => {
      const position = parseStockPosition(row.stock_position)
      if (!position) return []
      return [{
        barcode: adiIdentifier(row), adiHardwareId: row.hardware_id, name: adiDisplayName(row.pspecs, row.name), type: row.type,
        cabinet: position.cabinet, drawer: position.drawer, slot: position.slot, stockPosition: row.stock_position,
      }]
    })
  }

  /** The package identifier of an ADI-only item matching `value` (its barcode or hardware ID), or null. */
  function identifierFor(value) {
    const key = String(value ?? '').trim()
    if (!key) return null
    const row = cache.prepare(`
      SELECT hardware_id, barcode FROM adi_inventory
      WHERE (barcode = ? COLLATE NOCASE OR hardware_id = ? COLLATE NOCASE)
        AND (barcode = '' OR NOT EXISTS (SELECT 1 FROM inventory i WHERE i.barcode = adi_inventory.barcode COLLATE NOCASE))
      LIMIT 1
    `).get(key, key)
    return row ? adiIdentifier(row) : null
  }

  /** ADI items whose barcode or ADI hardware ID equals one of `identifiers` (case-insensitive). */
  function findByIdentifiers(identifiers) {
    const lookup = cache.prepare(`
      SELECT hardware_id, barcode, pspecs, name, type, tester, status, stock_position FROM adi_inventory
      WHERE barcode = ? COLLATE NOCASE OR hardware_id = ? COLLATE NOCASE LIMIT 1
    `)
    const found = new Map()
    for (const identifier of identifiers) {
      const key = String(identifier ?? '').trim()
      if (!key) continue
      const row = lookup.get(key, key)
      if (!row) continue
      const position = parseStockPosition(row.stock_position)
      found.set(key.toUpperCase(), {
        hardwareId: row.hardware_id, barcode: row.barcode, name: adiDisplayName(row.pspecs, row.name), type: row.type,
        status: row.status, stockPosition: row.stock_position,
        cabinet: position?.cabinet ?? null, drawer: position?.drawer ?? null, slot: position?.slot ?? null,
      })
    }
    return found
  }

  function updatedAt() {
    return cache.prepare("SELECT value FROM metadata WHERE key = 'adiUpdatedAt'").get()?.value ?? null
  }

  function count() {
    return cache.prepare('SELECT COUNT(*) AS count FROM adi_inventory').get().count
  }

  return { configured, importAdi, replaceRows, snapshotRows, locatedRows, identifierFor, findByIdentifiers, updatedAt, count }
}
