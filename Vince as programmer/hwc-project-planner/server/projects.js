import { readFile, writeFile, readdir, rename, unlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validateLayout } from '../public/lib/room.js';
import { parseScope, DEFAULT_SCOPE } from '../public/lib/scope.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function slug(name) {
  const s = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${s || 'project'}-${randomBytes(3).toString('hex')}`;
}

function checkName(name) {
  const n = String(name ?? '').trim();
  if (!n) throw new HttpError(400, 'The project needs a name.');
  if (n.length > 120) throw new HttpError(400, 'The project name is too long (max 120 characters).');
  return n;
}

function checkLayout(layout) {
  const v = validateLayout(layout);
  if (v.errors.length) throw new HttpError(400, 'The layout file is not valid.', v.errors);
  // Store the file as uploaded (not the normalised copy) so a download gives back the same file.
  return { layout, warnings: v.warnings, cabinetCount: v.cabinetCount };
}

function checkScope(scope) {
  const s = String(scope ?? '').trim();
  const p = parseScope(s);
  if (p.empty) throw new HttpError(400, 'List at least one source cabinet (for example WS1-74, J, K).');
  if (p.errors.length) throw new HttpError(400, 'The source cabinet list is not valid.', p.errors);
  return s;
}

function checkSettings(settings) {
  if (settings == null) return {};
  if (!isObj(settings)) throw new HttpError(400, 'settings must be an object.');
  return settings;
}

/** Position on the home page: projects with a lower order come first; projects without one follow. */
function checkOrder(order) {
  if (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 9999) throw new HttpError(400, 'order must be a whole number from 0 to 9999.');
  return order;
}

const CONDITIONS = new Set(['', 'good', 'minor', 'damaged']);
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const optNum = (v, name, { int = false, min = 0, max = Infinity } = {}) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new HttpError(400, `Observation ${name} is not valid.`);
  return n;
};

/** Operator pilot observations: measured times, blocking cases moved, case condition and feedback. */
export function checkObservations(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'observations must be a list.');
  if (list.length > 5000) throw new HttpError(400, 'Too many observations (max 5000).');
  return list.map((o) => {
    if (!isObj(o)) throw new HttpError(400, 'Each observation must be an object.');
    const condition = text(o.condition, 10);
    if (!CONDITIONS.has(condition)) throw new HttpError(400, 'Observation condition must be good, minor or damaged.');
    return {
      id: text(o.id, 40) || randomBytes(6).toString('hex'),
      date: text(o.date, 30),
      operator: text(o.operator, 60),
      algo: text(o.algo, 20),
      barcode: text(o.barcode, 80),
      cabinet: text(o.cabinet, 40),
      retrievalSec: optNum(o.retrievalSec, 'retrieval time', { max: 36000 }),
      returnSec: optNum(o.returnSec, 'return time', { max: 36000 }),
      blockersMoved: optNum(o.blockersMoved, 'blocking cases moved', { int: true, max: 1000 }),
      condition,
      difficulty: optNum(o.difficulty, 'difficulty', { int: true, min: 1, max: 5 }),
      notes: text(o.notes, 1000),
    };
  });
}

/** Projects live as one JSON file each in `dir`, so they can be backed up or copied by hand. */
export class ProjectStore {
  constructor(dir, seedLayoutFile) {
    this.dir = dir;
    this.seedLayoutFile = seedLayoutFile;
  }

  file(id) {
    if (!ID_RE.test(id)) throw new HttpError(404, 'Project not found.');
    return path.join(this.dir, `${id}.json`);
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
    const list = await this.list();
    if (list.length) return;
    const layout = JSON.parse(await readFile(this.seedLayoutFile, 'utf8'));
    await this.create({
      id: 'new-hwc-room',
      name: 'New HWC room (WS1–WS80)',
      description: 'The new Hardware Control room from the drawing: 80 mobile cabinets, stocked from WS1–WS74 and J, K, L, O.',
      layout,
      scope: DEFAULT_SCOPE,
      settings: {},
    });
  }

  async write(project) {
    const f = this.file(project.id);
    const tmp = `${f}.tmp`;
    await writeFile(tmp, JSON.stringify(project, null, 2));
    await rename(tmp, f);
  }

  async get(id) {
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8'));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err.code === 'ENOENT') throw new HttpError(404, 'Project not found.');
      throw err;
    }
  }

  async list() {
    const files = (await readdir(this.dir)).filter((f) => f.endsWith('.json'));
    const out = [];
    for (const f of files) {
      try {
        const p = JSON.parse(await readFile(path.join(this.dir, f), 'utf8'));
        const v = validateLayout(p.layout);
        out.push({
          id: p.id,
          name: p.name,
          description: p.description ?? '',
          scope: p.scope,
          layoutName: p.layout?.name ?? '',
          cabinetCount: v.cabinetCount,
          order: Number.isFinite(p.order) ? p.order : null,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        });
      } catch {
        // A hand-edited file that no longer parses is skipped rather than breaking the list.
      }
    }
    // Projects with a home-page order come first (lowest first), then the rest by creation time.
    const rank = (p) => (p.order ?? Infinity);
    return out.sort((a, b) => rank(a) - rank(b) || String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  async create(body) {
    if (!isObj(body)) throw new HttpError(400, 'Expected a JSON object.');
    const now = new Date().toISOString();
    let layout = body.layout;
    let settings = body.settings;
    if (body.copyFrom) {
      const src = await this.get(String(body.copyFrom));
      layout ??= src.layout;
      settings ??= src.settings;
    }
    if (layout == null) throw new HttpError(400, 'Upload a layout file or choose a project to copy the layout from.');
    const checked = checkLayout(layout);
    const project = {
      id: body.id && ID_RE.test(body.id) ? body.id : slug(body.name),
      name: checkName(body.name),
      description: String(body.description ?? '').trim(),
      scope: checkScope(body.scope ?? DEFAULT_SCOPE),
      layout: checked.layout,
      settings: checkSettings(settings),
      ...(body.order !== undefined && body.order !== null ? { order: checkOrder(body.order) } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.write(project);
    return { project, warnings: checked.warnings };
  }

  async update(id, body) {
    if (!isObj(body)) throw new HttpError(400, 'Expected a JSON object.');
    const p = await this.get(id);
    let warnings = [];
    if (body.name !== undefined) p.name = checkName(body.name);
    if (body.description !== undefined) p.description = String(body.description ?? '').trim();
    if (body.scope !== undefined) p.scope = checkScope(body.scope);
    if (body.settings !== undefined) p.settings = checkSettings(body.settings);
    if (body.order !== undefined) {
      if (body.order === null) delete p.order;
      else p.order = checkOrder(body.order);
    }
    if (body.observations !== undefined) p.observations = checkObservations(body.observations);
    if (body.layout !== undefined) {
      const checked = checkLayout(body.layout);
      p.layout = checked.layout;
      warnings = checked.warnings;
    }
    p.updatedAt = new Date().toISOString();
    await this.write(p);
    return { project: p, warnings };
  }

  async remove(id) {
    const list = await this.list();
    if (!list.some((p) => p.id === id)) throw new HttpError(404, 'Project not found.');
    if (list.length <= 1) throw new HttpError(400, 'This is the only project; create another one before deleting it.');
    await unlink(this.file(id));
  }
}
