// Small-hardware shelves: shelves used only for small hardware. Every hardware on a marked shelf counts as
// the small size class unless it was registered before (it has a package or saved physical data). Tray
// types and counts entered per shelf give the average number of small hardware per tray.
import { caseHeightCategory } from '../src/case-sizing.ts'

const shelfKey = (cabinet, drawer) => `${String(cabinet).trim()}:${String(drawer).trim()}`.toUpperCase()
const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0

// Planner IDs for the assumed units built from small-hardware shelves, far above real case and package IDs.
export const ASSUMED_SMALL_CASE_ID = 900_000_000
export const ASSUMED_PACKAGE_ID_START = 900_000_001

/**
 * Average size of the small class: every registered package whose case is in the Small class (up to 100 mm tall,
 * cylinders included), measured package dimensions first, otherwise its case dimensions (cylinder: diameter ×
 * diameter × thickness). Rows: `{ name, shape, dimA, dimB, dimC, lengthMm, widthMm, heightMm }`.
 */
export function averageSmallSize(rows) {
  const sizes = []
  for (const row of rows) {
    if (caseHeightCategory({ name: row.name, shape: row.shape, dimC: row.dimC }) !== 'small') continue
    const measured = [row.lengthMm, row.widthMm, row.heightMm]
    const dims = measured.every(positive) ? measured : [row.dimA, row.shape === 'cylinder' ? row.dimA : row.dimB, row.dimC]
    if (dims.every(positive)) sizes.push(dims)
  }
  if (!sizes.length) return null
  const mean = (k) => sizes.reduce((sum, d) => sum + d[k], 0) / sizes.length
  return { packages: sizes.length, lengthMm: mean(0), widthMm: mean(1), heightMm: mean(2), volumeMm3: mean(0) * mean(1) * mean(2) }
}

/**
 * Planner units for small-hardware shelves. `shelves`: `[{ cabinet, drawer, small: [{ barcode, slot }], trays: [{ caseId, count }] }]`.
 * A shelf with trays becomes one package per tray (the tray case, so the whole tray moves at once), its small
 * hardware split evenly over the trays in slot order. A shelf without trays gives each small hardware its own
 * package of the assumed average small size, so the planner can put it into trays.
 */
export function plannerSmallUnits(shelves, average, updatedAt = new Date().toISOString()) {
  const packages = []
  let nextId = ASSUMED_PACKAGE_ID_START
  const assumedCase = average ? {
    id: ASSUMED_SMALL_CASE_ID, name: 'Small hardware (average)', boxCode: 'AVG-S', shape: 'rectangle',
    dimA: average.lengthMm, dimB: average.widthMm, dimC: average.heightMm, volumeMm3: average.volumeMm3,
    photoUrl: null, updatedAt, assumed: true,
  } : null
  const member = (shelf, item, role) => ({ barcode: item.barcode, role, cabinet: shelf.cabinet, drawer: shelf.drawer, slot: item.slot ?? null })
  for (const shelf of shelves) {
    const items = [...shelf.small].sort((a, b) => String(a.slot ?? '').localeCompare(String(b.slot ?? ''), undefined, { numeric: true }) || a.barcode.localeCompare(b.barcode))
    const trays = shelf.trays.flatMap((tray) => Array.from({ length: tray.count }, () => tray.caseId))
    const label = `${shelf.cabinet}:${shelf.drawer}`
    if (trays.length) {
      const used = Math.min(trays.length, items.length)
      let start = 0
      for (let t = 0; t < used; t++) {
        const size = Math.floor(items.length / used) + (t < items.length % used ? 1 : 0)
        const inside = items.slice(start, start + size)
        start += size
        packages.push({
          id: nextId++, packageCode: `SMALL-${label}-T${t + 1}`, primaryBarcode: inside[0].barcode, caseId: trays[t],
          weightKg: null, lengthMm: null, widthMm: null, heightMm: null, updatedAt,
          members: inside.map((item, k) => member(shelf, item, k ? 'attached' : 'primary')), tray: null, assumed: 'small-shelf tray',
        })
      }
    } else if (assumedCase) {
      for (const item of items) {
        packages.push({
          id: nextId++, packageCode: `SMALL-${label}-${item.barcode}`, primaryBarcode: item.barcode, caseId: assumedCase.id,
          weightKg: null, lengthMm: null, widthMm: null, heightMm: null, updatedAt,
          members: [member(shelf, item, 'primary')], tray: null, assumed: 'small-shelf average size',
        })
      }
    }
  }
  return { cases: assumedCase && packages.some((p) => p.caseId === assumedCase.id) ? [assumedCase] : [], packages }
}

/** Average hardware per tray and the tray volume share of one item, from small items and tray groups. */
export function trayEstimate(smallCount, trays) {
  const trayCount = trays.reduce((sum, tray) => sum + tray.count, 0)
  const trayVolumeMm3 = trays.reduce((sum, tray) => sum + tray.count * (tray.volumeMm3 ?? 0), 0)
  return {
    trayCount,
    averagePerTray: trayCount && smallCount ? smallCount / trayCount : null,
    volumePerItemMm3: trayCount && smallCount && trayVolumeMm3 ? trayVolumeMm3 / smallCount : null,
  }
}

/**
 * `shelfHardware(cabinet, drawer)` returns the hardware on a shelf as rows with `barcode`, `matched` and
 * `matchedReason` (Maxim HWCDB and ADI-only hardware, unique by barcode).
 */
export function createSmallShelves(cache, shelfHardware, autoShelves = () => []) {
  cache.exec(`
    CREATE TABLE IF NOT EXISTS small_shelves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shelf_key TEXT NOT NULL UNIQUE,
      cabinet TEXT NOT NULL,
      drawer TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS small_shelf_trays (
      shelf_id INTEGER NOT NULL,
      case_id INTEGER NOT NULL,
      tray_count INTEGER NOT NULL CHECK(tray_count > 0),
      PRIMARY KEY(shelf_id, case_id)
    );
  `)

  const traysOf = cache.prepare(`
    SELECT t.case_id AS caseId, t.tray_count AS count, c.name AS caseName, c.box_code AS caseCode, c.volume_mm3 AS volumeMm3
    FROM small_shelf_trays t LEFT JOIN hardware_cases c ON c.id = t.case_id
    WHERE t.shelf_id = ? ORDER BY c.box_code COLLATE NOCASE
  `)

  function describe(shelf, withHardware = false) {
    const hardware = shelfHardware(shelf.cabinet, shelf.drawer)
    const small = hardware.filter((row) => !row.matched)
    const trays = shelf.id == null ? [] : traysOf.all(shelf.id)
    return {
      cabinet: shelf.cabinet, drawer: shelf.drawer, createdAt: shelf.created_at, updatedAt: shelf.updated_at, auto: !!shelf.auto,
      smallCount: small.length, registeredCount: hardware.length - small.length,
      trays, ...trayEstimate(small.length, trays),
      ...(withHardware ? { hardware: hardware.map((row) => ({ ...row, small: !row.matched })) } : {}),
    }
  }

  /** Saved shelves plus the automatic ones from `autoShelves` that were not saved (they have no trays). */
  function list() {
    const saved = cache.prepare('SELECT * FROM small_shelves').all()
    const keys = new Set(saved.map((shelf) => shelf.shelf_key))
    const auto = []
    for (const shelf of autoShelves()) {
      const k = shelfKey(shelf.cabinet, shelf.drawer)
      if (keys.has(k)) continue
      keys.add(k)
      auto.push({ id: null, shelf_key: k, cabinet: String(shelf.cabinet).trim().toUpperCase(), drawer: String(shelf.drawer).trim().toUpperCase(), created_at: null, updated_at: null, auto: true })
    }
    return [...saved, ...auto]
      .sort((a, b) => a.cabinet.localeCompare(b.cabinet, undefined, { numeric: true }) || a.drawer.localeCompare(b.drawer, undefined, { numeric: true }))
  }

  function find(cabinet, drawer) {
    return cache.prepare('SELECT * FROM small_shelves WHERE shelf_key = ?').get(shelfKey(cabinet, drawer))
  }

  /** A saved or automatic small-hardware shelf, or undefined. */
  function lookup(cabinet, drawer) {
    const k = shelfKey(cabinet, drawer)
    return find(cabinet, drawer) ?? list().find((shelf) => shelf.shelf_key === k)
  }

  /** Barcode (upper case) → small-class details, for annotating the inventory snapshot. */
  function membership() {
    const result = new Map()
    for (const shelf of list()) {
      const small = shelfHardware(shelf.cabinet, shelf.drawer).filter((row) => !row.matched)
      const info = trayEstimate(small.length, shelf.id == null ? [] : traysOf.all(shelf.id))
      const details = {
        sizeClass: 'small', smallShelf: `${shelf.cabinet}:${shelf.drawer}`,
        smallAveragePerTray: info.averagePerTray, smallVolumePerItemMm3: info.volumePerItemMm3,
      }
      for (const row of small) {
        if (!result.has(row.barcode.toUpperCase())) result.set(row.barcode.toUpperCase(), details)
      }
    }
    return result
  }

  function mark(shelves) {
    const now = new Date().toISOString()
    const insert = cache.prepare(`
      INSERT INTO small_shelves (shelf_key, cabinet, drawer, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(shelf_key) DO NOTHING
    `)
    cache.exec('BEGIN IMMEDIATE')
    try {
      for (const shelf of shelves) insert.run(shelfKey(shelf.cabinet, shelf.drawer), shelf.cabinet, shelf.drawer, now, now)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  }

  function unmark(shelf) {
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare('DELETE FROM small_shelf_trays WHERE shelf_id = ?').run(shelf.id)
      cache.prepare('DELETE FROM small_shelves WHERE id = ?').run(shelf.id)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  }

  function setTrays(shelf, trays) {
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare('DELETE FROM small_shelf_trays WHERE shelf_id = ?').run(shelf.id)
      const insert = cache.prepare('INSERT INTO small_shelf_trays (shelf_id, case_id, tray_count) VALUES (?, ?, ?)')
      for (const tray of trays) insert.run(shelf.id, tray.caseId, tray.count)
      cache.prepare('UPDATE small_shelves SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), shelf.id)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  }

  /** Marks the shelf (if needed) and replaces its tray list in one transaction. */
  function saveShelf(shelf, trays) {
    const now = new Date().toISOString()
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare(`
        INSERT INTO small_shelves (shelf_key, cabinet, drawer, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(shelf_key) DO UPDATE SET updated_at = excluded.updated_at
      `).run(shelfKey(shelf.cabinet, shelf.drawer), shelf.cabinet, shelf.drawer, now, now)
      const id = find(shelf.cabinet, shelf.drawer).id
      cache.prepare('DELETE FROM small_shelf_trays WHERE shelf_id = ?').run(id)
      const insert = cache.prepare('INSERT INTO small_shelf_trays (shelf_id, case_id, tray_count) VALUES (?, ?, ?)')
      for (const tray of trays) insert.run(id, tray.caseId, tray.count)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      throw error
    }
  }

  /** Small hardware and trays of every marked shelf, in the shape `plannerSmallUnits` expects. */
  function plannerShelves() {
    return list().map((shelf) => ({
      cabinet: shelf.cabinet, drawer: shelf.drawer,
      small: shelfHardware(shelf.cabinet, shelf.drawer).filter((row) => !row.matched).map((row) => ({ barcode: row.barcode, slot: row.slot })),
      trays: shelf.id == null ? [] : traysOf.all(shelf.id).map((tray) => ({ caseId: tray.caseId, count: tray.count })),
    }))
  }

  return { list, find, lookup, describe, membership, mark, unmark, setTrays, saveShelf, plannerShelves }
}

function shelfFrom(source) {
  const cabinet = String(source?.cabinet ?? '').trim().toUpperCase()
  const drawer = String(source?.drawer ?? '').trim()
  return cabinet && drawer ? { cabinet, drawer } : null
}

export function registerSmallShelves(app, cache, smallShelves, shelfHardware, averageSize = () => null, autoRule = 'an automatic rule') {
  app.get('/api/small-shelves', (_request, response) => {
    response.json(smallShelves.list().map((shelf) => smallShelves.describe(shelf)))
  })

  app.get('/api/small-shelves/average-size', (_request, response) => {
    response.json(averageSize())
  })

  // Body: { cabinet, drawer, trays: [{ caseId, count }] }. Marks the shelf as small-hardware only (if needed) and
  // replaces its trays; rows of the same tray type are added together. An empty tray list is allowed.
  app.put('/api/small-shelves/shelf', (request, response, next) => {
    try {
      const shelf = shelfFrom(request.body)
      if (!shelf) return response.status(400).json({ error: 'Select a shelf (cabinet and drawer).' })
      if (!shelfHardware(shelf.cabinet, shelf.drawer).length) return response.status(404).json({ error: `No hardware on shelf ${shelf.cabinet}:${shelf.drawer}.` })
      const input = Array.isArray(request.body.trays) ? request.body.trays : null
      if (!input || input.length > 200) return response.status(400).json({ error: 'Provide the tray list (up to 200 rows).' })
      const trays = new Map()
      for (const tray of input) {
        const caseId = Number(tray?.caseId)
        const count = Number(tray?.count)
        if (!Number.isSafeInteger(caseId) || caseId <= 0 || !cache.prepare('SELECT 1 FROM hardware_cases WHERE id = ?').get(caseId)) {
          return response.status(400).json({ error: 'Every tray needs an existing tray type.' })
        }
        if (!Number.isSafeInteger(count) || count <= 0 || count > 10_000) return response.status(400).json({ error: 'Tray counts must be whole numbers from 1 to 10000.' })
        trays.set(caseId, { caseId, count: (trays.get(caseId)?.count ?? 0) + count })
      }
      if ([...trays.values()].some((tray) => tray.count > 10_000)) return response.status(400).json({ error: 'A tray type can have at most 10000 trays on one shelf.' })
      smallShelves.saveShelf(shelf, [...trays.values()])
      response.json(smallShelves.describe(smallShelves.find(shelf.cabinet, shelf.drawer), true))
    } catch (error) {
      next(error)
    }
  })

  app.get('/api/small-shelves/shelf', (request, response) => {
    const shelf = shelfFrom(request.query)
    if (!shelf) return response.status(400).json({ error: 'Select a shelf (cabinet and drawer).' })
    const saved = smallShelves.lookup(shelf.cabinet, shelf.drawer)
    if (!saved) return response.status(404).json({ error: `${shelf.cabinet}:${shelf.drawer} is not marked as a small-hardware shelf.` })
    response.json(smallShelves.describe(saved, true))
  })

  // Body: { shelves: [{ cabinet, drawer }] }. Shelves already marked stay unchanged.
  app.post('/api/small-shelves', (request, response, next) => {
    try {
      const input = Array.isArray(request.body?.shelves) ? request.body.shelves : []
      if (!input.length || input.length > 200) return response.status(400).json({ error: 'Select between 1 and 200 shelves.' })
      const shelves = new Map()
      for (const item of input) {
        const shelf = shelfFrom(item)
        if (!shelf) return response.status(400).json({ error: 'Every shelf needs a cabinet and a drawer.' })
        if (!shelfHardware(shelf.cabinet, shelf.drawer).length) return response.status(404).json({ error: `No hardware on shelf ${shelf.cabinet}:${shelf.drawer}.` })
        shelves.set(shelfKey(shelf.cabinet, shelf.drawer), shelf)
      }
      smallShelves.mark([...shelves.values()])
      response.status(201).json([...shelves.values()].map((shelf) => smallShelves.describe(smallShelves.find(shelf.cabinet, shelf.drawer))))
    } catch (error) {
      next(error)
    }
  })

  // Body: { cabinet, drawer, trays: [{ caseId, count }] } replaces the shelf's tray list.
  app.put('/api/small-shelves/trays', (request, response, next) => {
    try {
      const shelf = shelfFrom(request.body)
      if (!shelf) return response.status(400).json({ error: 'Select a shelf (cabinet and drawer).' })
      const saved = smallShelves.find(shelf.cabinet, shelf.drawer)
      if (!saved) return response.status(404).json({ error: `${shelf.cabinet}:${shelf.drawer} is not marked as a small-hardware shelf.` })
      const input = Array.isArray(request.body.trays) ? request.body.trays : null
      if (!input) return response.status(400).json({ error: 'Provide the tray list.' })
      const trays = new Map()
      for (const tray of input) {
        const caseId = Number(tray?.caseId)
        const count = Number(tray?.count)
        if (!Number.isSafeInteger(caseId) || caseId <= 0 || !cache.prepare('SELECT 1 FROM hardware_cases WHERE id = ?').get(caseId)) {
          return response.status(400).json({ error: 'Every tray needs an existing tray type.' })
        }
        if (!Number.isSafeInteger(count) || count <= 0 || count > 10_000) return response.status(400).json({ error: 'Tray counts must be whole numbers from 1 to 10000.' })
        if (trays.has(caseId)) return response.status(400).json({ error: 'Each tray type can only be listed once per shelf; add the counts together.' })
        trays.set(caseId, { caseId, count })
      }
      smallShelves.setTrays(saved, [...trays.values()])
      response.json(smallShelves.describe(smallShelves.find(shelf.cabinet, shelf.drawer)))
    } catch (error) {
      next(error)
    }
  })

  app.delete('/api/small-shelves', (request, response, next) => {
    try {
      const shelf = shelfFrom(request.query)
      if (!shelf) return response.status(400).json({ error: 'Select a shelf (cabinet and drawer).' })
      const saved = smallShelves.find(shelf.cabinet, shelf.drawer)
      if (!saved) {
        const auto = smallShelves.lookup(shelf.cabinet, shelf.drawer)?.auto
        return response.status(auto ? 409 : 404).json({ error: auto
          ? `${shelf.cabinet}:${shelf.drawer} is a small-hardware shelf automatically (${autoRule}), so it cannot be unmarked.`
          : `${shelf.cabinet}:${shelf.drawer} is not marked as a small-hardware shelf.` })
      }
      smallShelves.unmark(saved)
      response.json({ removed: true, auto: !!smallShelves.lookup(shelf.cabinet, shelf.drawer)?.auto })
    } catch (error) {
      next(error)
    }
  })
}
