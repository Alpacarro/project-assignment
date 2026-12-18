const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'flags.json');
const MAX_NOTE = 2000;

// barcode -> { note, flaggedAt, updatedAt, snapshot: { entry, method } }
let flags = {};

function load() {
  try {
    flags = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read flags:', err.message);
  }
}

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(flags, null, 2));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

const has = (barcode) => Object.prototype.hasOwnProperty.call(flags, barcode);

function upsert(barcode, note, snapshot) {
  const now = new Date().toISOString();
  const existing = has(barcode) ? flags[barcode] : null;
  flags[barcode] = {
    note: String(note ?? '').slice(0, MAX_NOTE),
    flaggedAt: existing?.flaggedAt ?? now,
    updatedAt: now,
    snapshot: existing?.snapshot ?? snapshot,
  };
  save();
  return flags[barcode];
}

function remove(barcode) {
  if (!has(barcode)) return false;
  delete flags[barcode];
  save();
  return true;
}

module.exports = { load, has, get: (b) => (has(b) ? flags[b] : null), all: () => flags, upsert, remove, MAX_NOTE };
