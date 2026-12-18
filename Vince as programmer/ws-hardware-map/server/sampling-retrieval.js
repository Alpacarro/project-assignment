export function parseRetrievalExport(body, now = new Date()) {
  if (!body || !Array.isArray(body.hardware)) throw new Error('Retrieval Lookup returned an invalid hardware export.')
  const counts = {}
  for (const row of body.hardware) {
    const barcode = typeof row.BARCODE === 'string' ? row.BARCODE.trim().toUpperCase() : ''
    const count = row.retrievals?.last_year
    if (!barcode || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('Retrieval Lookup export contains an invalid barcode or last-year count.')
    }
    if (Object.hasOwn(counts, barcode) && counts[barcode] !== count) throw new Error(`Conflicting retrieval counts for ${barcode}.`)
    Object.defineProperty(counts, barcode, { value: count, enumerable: true, configurable: true })
  }
  const start = new Date(now)
  start.setFullYear(start.getFullYear() - 1)
  return { version: 1, loadedAt: now.toISOString(), periodStart: start.toISOString(), counts }
}

export function registerSamplingRetrieval(app, cache, sourceUrl) {
  const metadataKey = 'samplingRetrievalV1'
  let inFlight = null
  app.get('/api/sampling/retrieval', (_request, response) => {
    try {
      const saved = cache.prepare('SELECT value FROM metadata WHERE key = ?').get(metadataKey)
      response.json({ snapshot: saved ? JSON.parse(saved.value) : null })
    } catch (error) {
      console.error('Unable to read sampling retrieval snapshot:', error)
      response.status(500).json({ error: 'Unable to read saved retrieval snapshot. Reload from Retrieval Lookup.' })
    }
  })
  app.post('/api/sampling/retrieval/refresh', async (_request, response) => {
    try {
      if (!inFlight) {
        inFlight = (async () => {
          const result = await fetch(`${sourceUrl.replace(/\/$/, '')}/api/hardware/export/data`, { signal: AbortSignal.timeout(300_000) })
          if (!result.ok) throw new Error(`Retrieval Lookup returned HTTP ${result.status}.`)
          const snapshot = parseRetrievalExport(await result.json())
          cache.prepare(`INSERT INTO metadata (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(metadataKey, JSON.stringify(snapshot))
          return snapshot
        })().finally(() => { inFlight = null })
      }
      response.json({ snapshot: await inFlight })
    } catch (error) {
      console.error('Sampling retrieval refresh failed:', error)
      response.status(502).json({ error: `Unable to load Retrieval Lookup: ${error.message} Any previous snapshot was retained.` })
    }
  })
}
