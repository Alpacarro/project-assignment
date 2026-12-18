export const TRAY_CASE_NAMES = ['MIKE', 'SLIMJIM', 'CARGO']
const SURVEY_CABINET = /^(WS([1-9]|[1-6]\d|7[0-4])|[JKLO])$/
const SHELF_KEY = /^[A-Z0-9:-]{1,12}$/
const POSITIONS = new Set(['', 'F', 'B'])

export const isSurveyCabinet = (value) => typeof value === 'string' && SURVEY_CABINET.test(value)
export const isTrayCaseName = (name) => TRAY_CASE_NAMES.includes(String(name ?? '').trim().toUpperCase())

export function createShelfCaseSchema(cache) {
  cache.exec(`
    CREATE TABLE IF NOT EXISTS shelf_surveys (
      cabinet TEXT NOT NULL,
      shelf TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (cabinet, shelf)
    );
    CREATE TABLE IF NOT EXISTS shelf_case_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cabinet TEXT NOT NULL,
      shelf TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT '',
      case_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      parent_id INTEGER,
      note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS shelf_case_entries_shelf ON shelf_case_entries (cabinet, shelf);
  `)
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 })
}

function optionalQuantity(value, label) {
  // Quantities are not collected yet; omitted values are stored as 1 so counts can be added later.
  if (value === undefined || value === null) return 1
  if (!Number.isSafeInteger(value) || value < 1 || value > 9999) throw badRequest(`${label} must be a whole number from 1 to 9999.`)
  return value
}

function note(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > 300) throw badRequest('Notes must be text up to 300 characters.')
  return value.trim()
}

export function parseShelfLocation(cabinetValue, shelfValue) {
  const cabinet = String(cabinetValue ?? '').trim().toUpperCase()
  const shelf = String(shelfValue ?? '').trim().toUpperCase()
  if (!isSurveyCabinet(cabinet)) throw badRequest('Cabinet must be WS1-WS74, J, K, L or O.')
  if (!SHELF_KEY.test(shelf)) throw badRequest('Shelf must be 1-12 letters, numbers, ":" or "-".')
  return { cabinet, shelf }
}

export function validateShelfPayload(body, caseById) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.entries)) throw badRequest('Shelf entries are required.')
  if (body.completed !== undefined && typeof body.completed !== 'boolean') throw badRequest('Completed must be true or false.')
  if (body.entries.length > 200) throw badRequest('A shelf can have up to 200 case entries.')
  const readCase = (value, label) => {
    const found = Number.isSafeInteger(value) ? caseById(value) : null
    if (!found) throw badRequest(`${label} case type was not found.`)
    return found
  }
  const seen = new Set()
  const entries = body.entries.map((entry, index) => {
    const label = `Entry ${index + 1}`
    if (!entry || typeof entry !== 'object') throw badRequest(`${label} is invalid.`)
    const found = readCase(entry.caseId, label)
    const position = entry.position ?? ''
    if (!POSITIONS.has(position)) throw badRequest(`${label} position must be whole shelf, front or back.`)
    // Several tray boxes of one type may share a shelf with different contents; other case types are listed once.
    if (!isTrayCaseName(found.name)) {
      if (seen.has(`${position}:${found.id}`)) throw badRequest(`${label} repeats ${found.name} on the same shelf.`)
      seen.add(`${position}:${found.id}`)
    }
    const contents = entry.contents ?? []
    if (!Array.isArray(contents) || contents.length > 50) throw badRequest(`${label} tray contents are invalid.`)
    if (contents.length > 0 && !isTrayCaseName(found.name)) throw badRequest(`${label} is not a tray box, so it cannot contain cases.`)
    const innerSeen = new Set()
    return {
      caseId: found.id, position, quantity: optionalQuantity(entry.quantity, `${label} quantity`), note: note(entry.note),
      contents: contents.map((inner, innerIndex) => {
        const innerLabel = `${label} tray item ${innerIndex + 1}`
        if (!inner || typeof inner !== 'object') throw badRequest(`${innerLabel} is invalid.`)
        const innerCase = readCase(inner.caseId, innerLabel)
        if (isTrayCaseName(innerCase.name)) throw badRequest(`${innerLabel} cannot be another tray box.`)
        if (innerSeen.has(innerCase.id)) throw badRequest(`${innerLabel} repeats ${innerCase.name} in the same tray.`)
        innerSeen.add(innerCase.id)
        return { caseId: innerCase.id, quantity: optionalQuantity(inner.quantity, `${innerLabel} quantity`), note: note(inner.note) }
      }),
    }
  })
  return { completed: body.completed ?? false, note: note(body.note), entries }
}

function readShelfCases(cache) {
  const surveys = cache.prepare('SELECT cabinet, shelf, completed, note, updated_at FROM shelf_surveys ORDER BY cabinet, shelf').all()
  const rows = cache.prepare(`
    SELECT e.id, e.cabinet, e.shelf, e.position, e.case_id, e.quantity, e.parent_id, e.note,
      c.name AS case_name, c.box_code AS case_code, c.shape, c.dim_a, c.dim_b, c.dim_c, c.volume_mm3
    FROM shelf_case_entries e JOIN hardware_cases c ON c.id = e.case_id
    ORDER BY e.cabinet, e.shelf, e.sort_order, e.id
  `).all()
  const toEntry = (row) => ({
    id: row.id, cabinet: row.cabinet, shelf: row.shelf, position: row.position, caseId: row.case_id,
    caseName: row.case_name, caseCode: row.case_code, isTray: isTrayCaseName(row.case_name), quantity: row.quantity, note: row.note,
    shape: row.shape, dimA: row.dim_a, dimB: row.dim_b, dimC: row.dim_c, volumeMm3: row.volume_mm3, contents: [],
  })
  const parents = new Map()
  const entries = []
  for (const row of rows.filter((item) => item.parent_id === null)) {
    const entry = toEntry(row)
    parents.set(row.id, entry)
    entries.push(entry)
  }
  for (const row of rows.filter((item) => item.parent_id !== null)) {
    const { contents: _contents, ...inner } = toEntry(row)
    parents.get(row.parent_id)?.contents.push(inner)
  }
  return {
    trayCaseNames: TRAY_CASE_NAMES,
    surveys: surveys.map((row) => ({ cabinet: row.cabinet, shelf: row.shelf, completed: row.completed === 1, note: row.note, updatedAt: row.updated_at })),
    entries,
  }
}

export function registerShelfCases(app, cache) {
  createShelfCaseSchema(cache)
  const caseById = (id) => cache.prepare('SELECT id, name FROM hardware_cases WHERE id = ?').get(id)

  app.get('/api/shelf-cases', (_request, response) => {
    response.json(readShelfCases(cache))
  })

  app.put('/api/shelf-cases/:cabinet/:shelf', (request, response) => {
    let location
    let payload
    try {
      location = parseShelfLocation(request.params.cabinet, request.params.shelf)
      payload = validateShelfPayload(request.body, caseById)
    } catch (error) {
      return response.status(error.status ?? 400).json({ error: error.message })
    }
    const { cabinet, shelf } = location
    const now = new Date().toISOString()
    const insert = cache.prepare(`INSERT INTO shelf_case_entries (cabinet, shelf, position, case_id, quantity, parent_id, note, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare('DELETE FROM shelf_case_entries WHERE cabinet = ? AND shelf = ?').run(cabinet, shelf)
      cache.prepare(`INSERT INTO shelf_surveys (cabinet, shelf, completed, note, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cabinet, shelf) DO UPDATE SET completed = excluded.completed, note = excluded.note, updated_at = excluded.updated_at`)
        .run(cabinet, shelf, payload.completed ? 1 : 0, payload.note, now)
      payload.entries.forEach((entry, index) => {
        const parent = insert.run(cabinet, shelf, entry.position, entry.caseId, entry.quantity, null, entry.note, index)
        entry.contents.forEach((inner, innerIndex) => {
          insert.run(cabinet, shelf, entry.position, inner.caseId, inner.quantity, Number(parent.lastInsertRowid), inner.note, innerIndex)
        })
      })
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      console.error('Unable to save shelf cases:', error)
      return response.status(500).json({ error: 'Unable to save shelf cases.' })
    }
    const data = readShelfCases(cache)
    response.json({
      survey: data.surveys.find((item) => item.cabinet === cabinet && item.shelf === shelf),
      entries: data.entries.filter((item) => item.cabinet === cabinet && item.shelf === shelf),
    })
  })

  app.delete('/api/shelf-cases/:cabinet/:shelf', (request, response) => {
    let location
    try { location = parseShelfLocation(request.params.cabinet, request.params.shelf) } catch (error) {
      return response.status(400).json({ error: error.message })
    }
    cache.exec('BEGIN IMMEDIATE')
    try {
      cache.prepare('DELETE FROM shelf_case_entries WHERE cabinet = ? AND shelf = ?').run(location.cabinet, location.shelf)
      cache.prepare('DELETE FROM shelf_surveys WHERE cabinet = ? AND shelf = ?').run(location.cabinet, location.shelf)
      cache.exec('COMMIT')
    } catch (error) {
      cache.exec('ROLLBACK')
      console.error('Unable to clear shelf cases:', error)
      return response.status(500).json({ error: 'Unable to clear shelf cases.' })
    }
    response.status(204).end()
  })
}

export function shelfCaseUsage(cache, caseId) {
  return cache.prepare('SELECT COUNT(*) AS count FROM shelf_case_entries WHERE case_id = ?').get(caseId).count
}
