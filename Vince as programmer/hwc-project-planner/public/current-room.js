import { $, esc, int, downloadJson } from './ui/shared.js';
import { decodeDataset } from './lib/plan.js';
import { emptyCurrentRoomMap, validateCurrentRoomMap, inventoryByCabinet, matchingInventory, cabinetNames, halves, halfLabels, outlineCm,
  isEmptyLegacyMap, tracedOutlinesToAdd, namingOrder, expandNames, assignNames, MAP_STORAGE_KEY, DRAWING_WIDTH, DRAWING_HEIGHT } from './lib/current-room.js';

const state = {
  map: null, savedRaw: null, storageError: null, mode: 'select', selected: null, draft: null, dirty: false,
  groups: null, snapshot: null, inventoryError: null, inventoryWarning: null, drag: null, trace: null, multi: new Set(),
};
const editorDialog = $('#cabinetDialog');
const bulkDialog = $('#bulkDialog');
const svg = $('#drawing');
const colors = { ws: '#22c55e', other: '#fb923c', unknown: '#cbd5e1' };
const kindNames = { ws: 'Wafer Sort', other: 'Other department / obstacle', unknown: 'Unidentified' };

function message(text, type = 'err') {
  $('#message').innerHTML = text ? `<div class="${type}">${esc(text)}</div>` : '';
}

function readSaved() {
  try {
    state.savedRaw = localStorage.getItem(MAP_STORAGE_KEY);
    const parsed = state.savedRaw === null ? null : JSON.parse(state.savedRaw);
    state.map = parsed === null || isEmptyLegacyMap(parsed) ? emptyCurrentRoomMap() : validateCurrentRoomMap(parsed);
  } catch (err) {
    state.storageError = `Could not read the saved map: ${err.message} Import a backup or restore browser storage; existing data has not been overwritten.`;
    state.map = null;
  }
}

function commit(next) {
  validateCurrentRoomMap(next);
  const raw = JSON.stringify(next);
  if (localStorage.getItem(MAP_STORAGE_KEY) !== state.savedRaw) {
    throw new Error('The saved map changed in another tab. Copy any unsaved details if needed, then reload before editing.');
  }
  localStorage.setItem(MAP_STORAGE_KEY, raw);
  state.savedRaw = raw;
  state.map = next;
  state.storageError = null;
}

function discardPending() {
  return !state.dirty || confirm('Discard the unsaved cabinet changes?');
}

function currentCabinet() {
  return state.draft ?? state.map?.cabinets.find((c) => c.id === state.selected) ?? null;
}

/** Opens the identification dialog for one saved outline (or the drawn draft when id is null). */
function openEditor(id) {
  if (!state.map) return;
  if (editorDialog.open && !discardPending()) return;
  state.selected = id;
  if (id) state.draft = null;
  state.dirty = !!state.draft;
  renderEditor();
  renderDrawing();
  if (!editorDialog.open) editorDialog.showModal();
  editorDialog.querySelector('input[name=kind]:checked')?.focus();
}

function closeEditor() {
  state.selected = null;
  state.draft = null;
  state.dirty = false;
  if (editorDialog.open) editorDialog.close();
  render();
}

editorDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (discardPending()) closeEditor();
});

/** Ctrl / ⌘ + click adds or removes an outline from the multi-selection. */
function toggleMulti(id) {
  if (state.multi.has(id)) state.multi.delete(id);
  else state.multi.add(id);
  renderDrawing();
  renderSelectionBar();
}

function selectedCabinets() {
  return (state.map?.cabinets ?? []).filter((c) => state.multi.has(c.id));
}

function renderSelectionBar() {
  const n = state.multi.size, bar = $('#selectionBar');
  bar.hidden = !n;
  if (!n) return;
  const picked = selectedCabinets();
  bar.innerHTML = `<b>${int(n)} selected</b>
    <span class="muted">${picked.filter((c) => c.double).length} double · ${picked.filter((c) => c.kind === 'ws').length} already Wafer Sort</span>
    <button class="primary" id="bulkEdit">Edit selected…</button>
    <button id="clearSelection">Clear selection (Esc)</button>`;
  $('#bulkEdit').addEventListener('click', openBulk);
  $('#clearSelection').addEventListener('click', clearMulti);
}

function clearMulti() {
  state.multi.clear();
  renderDrawing();
  renderSelectionBar();
}

const ORDERS = { rows: 'Rows: top row first, left → right', 'rows-rtl': 'Rows: top row first, right → left', columns: 'Columns: left column first, top → bottom' };

function openBulk() {
  const picked = selectedCabinets();
  if (!picked.length || !state.map) return;
  bulkDialog.innerHTML = `<h2 id="bulkTitle">Edit ${int(picked.length)} selected outlines</h2>
    <form id="bulkForm">
      <fieldset class="seg-choice"><legend>Category</legend><label><input type="radio" name="kind" value="" checked><span>Keep current</span></label>${Object.entries(kindNames).map(([v, t]) =>
        `<label class="kind-${v}"><input type="radio" name="kind" value="${v}"><span>${t}</span></label>`).join('')}</fieldset>
      <label>Double cabinet <select name="double"><option value="">Keep each outline's setting</option><option value="yes">Double: two cabinets side by side</option><option value="no">Single cabinet</option></select></label>
      <label>Hardware Map names, in order (optional)
        <textarea name="names" rows="2" placeholder="e.g. WS1-20 or WS1, WS2, J, K" spellcheck="false"></textarea></label>
      <label>Naming order <select name="order">${Object.entries(ORDERS).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <div id="bulkPreview" class="name-preview"></div>
      <label>Notes (optional; leave blank to keep each outline's notes)<input name="notes" maxlength="500"></label>
      <p id="bulkError" class="err" role="alert"></p>
      <div class="form-actions"><button class="primary" type="submit">Apply to ${int(picked.length)} outlines</button>
        <button type="button" id="bulkCancel">Cancel</button><button type="button" class="danger" id="bulkDelete">Delete ${int(picked.length)} outlines</button></div>
    </form>`;
  const form = $('#bulkForm');
  // The outlines as they will be after the edit (names assigned when a name list is given).
  const result = () => {
    const kind = form.elements.kind.value, dbl = form.elements.double.value;
    let next = picked.map((c) => ({ ...c, kind: kind || c.kind, double: dbl ? dbl === 'yes' : !!c.double }));
    const ordered = namingOrder(next, form.elements.order.value);
    state.bulkOrder = new Map(ordered.map((c, i) => [c.id, i + 1]));
    const names = expandNames(form.elements.names.value);
    if (names.length) next = assignNames(ordered, names);
    const notes = form.elements.notes.value.trim();
    return { ordered, named: !!names.length, next: next.map((c) => ({ ...c, ...(notes ? { notes } : {}), name2: c.double ? (c.name2 ?? '') : '' })) };
  };
  const preview = () => {
    $('#bulkError').textContent = '';
    try {
      const { ordered, named, next } = result();
      const byId = new Map(next.map((c) => [c.id, c]));
      const slots = ordered.reduce((n, c) => n + (c.double ? 2 : 1), 0);
      $('#bulkPreview').innerHTML = `<p class="muted" style="margin:0 0 4px">Numbers on the plan show this order. ${int(ordered.length)} outlines need <b>${int(slots)}</b> names (each double cabinet takes two: ${halfLabels(ordered[0]).map((h) => h.toLowerCase()).join(' then ')} for its shape).</p>
        <ol>${ordered.map((c) => { const n = byId.get(c.id); return `<li>${esc(named ? (n.double ? `${n.name} | ${n.name2}` : n.name) : (outlineLabel(c) || 'unnamed'))}${n.double ? ' ⧉' : ''}</li>`; }).join('')}</ol>`;
    } catch (err) {
      $('#bulkPreview').innerHTML = '';
      $('#bulkError').textContent = err.message;
    }
    renderDrawing();
  };
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const { next } = result();
      const byId = new Map(next.map((c) => [c.id, c]));
      commit({ ...state.map, cabinets: state.map.cabinets.map((c) => byId.get(c.id) ?? c) });
      message(`${int(next.length)} outlines updated in this browser. Export a backup when you finish.`, 'ok');
      closeBulk(true);
    } catch (err) { $('#bulkError').textContent = err.message; }
  });
  $('#bulkCancel').addEventListener('click', () => closeBulk(false));
  $('#bulkDelete').addEventListener('click', () => {
    if (!confirm(`Delete ${picked.length} outlines? Traced outlines can be restored with “Add traced outlines”.`)) return;
    try {
      commit({ ...state.map, cabinets: state.map.cabinets.filter((c) => !state.multi.has(c.id)) });
      message(`${int(picked.length)} outlines deleted.`, 'ok');
      closeBulk(true);
    } catch (err) { $('#bulkError').textContent = err.message; }
  });
  bulkDialog.showModal();
  preview();
}

function closeBulk(clear) {
  state.bulkOrder = null;
  if (clear) state.multi.clear();
  if (bulkDialog.open) bulkDialog.close();
  render();
}
bulkDialog.addEventListener('cancel', (event) => { event.preventDefault(); closeBulk(false); });

function outlineLabel(c) {
  if (c.kind === 'ws') return c.double ? `${c.name} | ${c.name2 ?? ''}` : c.name;
  return c.name;
}

function renderDrawing() {
  svg.classList.toggle('draw-mode', state.mode === 'draw');
  const shape = (c) => {
    const title = `${kindNames[c.kind]}: ${outlineLabel(c) || 'unnamed'}${c.double ? ' (double cabinet)' : ''}`;
    const fs = Math.max(9, Math.min(15, Math.min(c.width, c.height) * (c.double ? 0.42 : 0.5)));
    const text = (x, y, w, h, t) => t ? `<text x="${x + w / 2}" y="${y + h / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central"
      ${h > w ? `transform="rotate(-90 ${x + w / 2} ${y + h / 2})"` : ''}>${esc(t)}</text>` : '';
    const parts = c.double ? halves(c) : [c];
    const names = c.kind === 'ws' ? (c.double ? [c.name, c.name2] : [c.name]) : [c.name];
    return `<g class="outline-group"><rect class="outline${c.id === state.selected && !state.draft ? ' selected' : ''}${state.multi.has(c.id) ? ' multi' : ''}"
      data-id="${esc(c.id)}" x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}"
      fill="${colors[c.kind]}" fill-opacity=".35" stroke="${colors[c.kind]}" tabindex="0" role="button"
      aria-label="${esc(title)}"><title>${esc(title)}</title></rect>
      ${c.double ? (() => { const [, b] = parts; return c.width >= c.height
        ? `<line class="divider" x1="${b.x}" y1="${c.y}" x2="${b.x}" y2="${c.y + c.height}"></line>`
        : `<line class="divider" x1="${c.x}" y1="${b.y}" x2="${c.x + c.width}" y2="${b.y}"></line>`; })() : ''}
      ${state.showLabels ? parts.map((p, k) => text(p.x, p.y, p.width, p.height, names[k])).join('') : ''}
      ${state.bulkOrder?.has(c.id) ? `<circle class="order-dot" cx="${c.x + 9}" cy="${c.y + 9}" r="9"></circle><text class="order-num" x="${c.x + 9}" y="${c.y + 9}" font-size="11" text-anchor="middle" dominant-baseline="central">${state.bulkOrder.get(c.id)}</text>` : ''}</g>`;
  };
  svg.innerHTML = `<image href="current-room-plan.png" width="${DRAWING_WIDTH}" height="${DRAWING_HEIGHT}"></image>
    ${(state.map?.cabinets ?? []).map(shape).join('')}
    ${state.draft ? `<rect class="draft" x="${state.draft.x}" y="${state.draft.y}" width="${state.draft.width}" height="${state.draft.height}"></rect>` : ''}
    <rect id="dragOutline" class="draft" hidden></rect>`;
  $('#drawMode').classList.toggle('primary', state.mode === 'draw');
  $('#selectMode').classList.toggle('primary', state.mode === 'select');
  $('#drawingHint').textContent = state.mode === 'draw'
    ? 'Drag from one corner to the opposite corner; the identification dialog opens when you release.'
    : 'Click an outline to identify it. Ctrl + click (⌘ + click on Mac) to select several, then “Edit selected…”.';
  const missing = state.trace && state.map ? tracedOutlinesToAdd(state.map, state.trace).length : 0;
  $('#addTraced').disabled = !missing;
  $('#addTraced').textContent = missing ? `Add ${missing} traced outlines` : 'All traced outlines added';
}

function renderEditor() {
  const c = currentCabinet();
  if (!state.map || !c) {
    $('#editor').innerHTML = '';
    $('#inventory').innerHTML = '';
    return;
  }
  const size = outlineCm(c);
  const [halfA, halfB] = halfLabels(c);
  $('#editor').innerHTML = `<h2 id="editorTitle">${state.draft ? 'New outline' : `Identify ${esc(outlineLabel(c) || 'outline')}`}</h2>
    <p class="muted">${Math.round(size.width)} × ${Math.round(size.height)} cm${c.notes ? ` · ${esc(c.notes)}` : ''}</p>
    <form id="cabinetForm">
      <fieldset class="seg-choice"><legend>Category</legend>${Object.entries(kindNames).map(([v, title]) =>
        `<label class="kind-${v}"><input type="radio" name="kind" value="${v}"${c.kind === v ? ' checked' : ''}><span>${title}</span></label>`).join('')}</fieldset>
      <label class="chk-row"><input type="checkbox" name="double"${c.double ? ' checked' : ''}> Double cabinet: two cabinets side by side, drawn as one outline</label>
      <label><span id="nameLabel">Name</span><input name="name" list="cabinetNames" maxlength="120" value="${esc(c.name)}" autocomplete="off"></label>
      <label id="name2Row"><span id="name2Label">${halfB}: Hardware Map cabinet name (required)</span><input name="name2" list="cabinetNames" maxlength="120" value="${esc(c.name2 ?? '')}" autocomplete="off"></label>
      <label>Notes (optional)<textarea name="notes" rows="2" maxlength="500">${esc(c.notes)}</textarea></label>
      <p id="editorError" class="err" role="alert"></p>
      <div class="form-actions"><button class="primary" type="submit">Save cabinet</button>
      <button type="button" id="cancelEdit">Cancel</button>${state.draft ? '' : '<button type="button" class="danger" id="deleteCabinet">Delete outline</button>'}</div>
    </form>`;
  const form = $('#cabinetForm');
  const updatePreview = () => {
    const ws = form.elements.kind.value === 'ws', dbl = form.elements.double.checked;
    $('#nameLabel').textContent = ws ? `${dbl ? `${halfA}: ` : ''}Hardware Map cabinet name (required)` : 'Name / description (optional)';
    $('#name2Row').hidden = !(ws && dbl);
    renderInventory({ ...c, kind: form.elements.kind.value, name: form.elements.name.value, double: dbl, name2: form.elements.name2.value });
  };
  form.addEventListener('input', () => { state.dirty = true; updatePreview(); });
  form.addEventListener('change', () => { state.dirty = true; updatePreview(); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const updated = { ...c, kind: form.elements.kind.value, name: form.elements.name.value.trim(), notes: form.elements.notes.value.trim(),
      double: form.elements.double.checked, name2: form.elements.double.checked ? form.elements.name2.value.trim() : '' };
    const cabinets = state.draft ? [...state.map.cabinets, updated] : state.map.cabinets.map((x) => x.id === updated.id ? updated : x);
    try {
      commit({ ...state.map, cabinets });
      message(`Saved ${outlineLabel(updated) || kindNames[updated.kind]} in this browser. Export a backup when you finish.`, 'ok');
      closeEditor();
    } catch (err) { message(`Could not save cabinet: ${err.message}`); $('#editorError').textContent = err.message; }
  });
  $('#cancelEdit').addEventListener('click', () => { if (discardPending()) closeEditor(); });
  $('#deleteCabinet')?.addEventListener('click', () => {
    if (!confirm(`Delete the outline for "${outlineLabel(c) || 'unnamed'}"?`)) return;
    try {
      commit({ ...state.map, cabinets: state.map.cabinets.filter((x) => x.id !== c.id) });
      state.multi.delete(c.id);
      message('Outline deleted.', 'ok');
      closeEditor();
    } catch (err) { message(`Could not delete outline: ${err.message}`); }
  });
  updatePreview();
}

function renderInventory(c) {
  if (!state.groups) {
    $('#inventory').innerHTML = `<h3>Inventory preview</h3><p class="${state.inventoryError ? 'warn' : 'muted'}">${esc(state.inventoryError ?? 'Loading the planner inventory snapshot…')}</p>`;
    return;
  }
  if (c.kind !== 'ws') {
    $('#inventory').innerHTML = '';
    return;
  }
  const names = cabinetNames(c);
  const matches = matchingInventory(c, state.groups);
  const ordered = matches.slice().sort((a, b) => String(a.cab).localeCompare(String(b.cab), undefined, { numeric: true }) ||
    String(a.dr).localeCompare(String(b.dr), undefined, { numeric: true }) ||
    String(a.slot).localeCompare(String(b.slot), undefined, { numeric: true }) || String(a.b).localeCompare(String(b.b)));
  const perName = names.map((n) => `<b>${esc(n)}</b>: ${int(state.groups.get(n)?.length ?? 0)}`).join(' · ');
  $('#inventory').innerHTML = `<h3>Inventory preview</h3>
    <p>${names.length ? `${int(matches.length)} records match exactly (${perName}).` : 'Enter a Hardware Map cabinet name.'}</p>
    <p class="muted">Snapshot: ${esc(state.snapshot)}</p>
    ${state.inventoryWarning ? `<p class="warn">${esc(state.inventoryWarning)}</p>` : ''}
    ${matches.length ? `<div class="inventory-preview"><table><thead><tr><th>Cabinet / level / slot</th><th>Barcode / hardware</th></tr></thead><tbody>
      ${ordered.slice(0, 100).map((it) => `<tr><td>${esc(it.cab)} / ${esc(it.dr || 'Unknown')} / ${esc(it.slot || 'Unknown')}</td><td>${esc(it.b)}<br>${esc(it.name)}</td></tr>`).join('')}
      </tbody></table></div>${matches.length > 100 ? '<p class="muted">Showing the first 100 records; the count includes all matches.</p>' : ''}` : ''}`;
}

function renderList() {
  const cabinets = state.map?.cabinets ?? [];
  const counts = Object.fromEntries(Object.keys(kindNames).map((k) => [k, cabinets.filter((c) => c.kind === k).length]));
  const named = cabinets.reduce((n, c) => n + cabinetNames(c).length, 0);
  const doubles = cabinets.filter((c) => c.double).length;
  $('#summary').innerHTML = `<p>${int(cabinets.length)} outlines: ${counts.ws} Wafer Sort (${int(named)} Hardware Map cabinets named) · ${counts.other} other / obstacles · ${counts.unknown} unidentified · ${doubles} marked as double cabinets.</p>`;
  $('#cabinetList').innerHTML = cabinets.length ? `<div class="map-list">${cabinets.map((c, i) =>
    `<button data-map-id="${esc(c.id)}" class="kind-${c.kind}">${esc(outlineLabel(c) || `${kindNames[c.kind]} ${i + 1}`)}${c.double ? ' ⧉' : ''}</button>`).join('')}</div>` : '<p class="muted">No outlines saved yet.</p>';
  $('#cabinetList').querySelectorAll('[data-map-id]').forEach((button) => button.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey) return toggleMulti(button.dataset.mapId);
    openEditor(button.dataset.mapId);
  }));
}

function render() {
  renderDrawing();
  renderList();
  renderSelectionBar();
}

function point(event) {
  const p = svg.createSVGPoint();
  p.x = event.clientX;
  p.y = event.clientY;
  const transform = svg.getScreenCTM();
  if (!transform) throw new Error('The drawing is not currently visible.');
  const q = p.matrixTransform(transform.inverse());
  return { x: Math.max(0, Math.min(DRAWING_WIDTH, q.x)), y: Math.max(0, Math.min(DRAWING_HEIGHT, q.y)) };
}

svg.addEventListener('pointerdown', (event) => {
  if (state.mode !== 'draw' || !state.map || event.button !== 0) return;
  if (!discardPending()) return;
  try {
    const start = point(event);
    state.drag = { start, pointer: event.pointerId };
    svg.setPointerCapture(event.pointerId);
    const outline = $('#dragOutline');
    outline.removeAttribute('hidden');
    for (const [k, v] of Object.entries({ x: start.x, y: start.y, width: 0, height: 0 })) outline.setAttribute(k, v);
  } catch (err) { message(`Could not start outline: ${err.message}`); }
});
svg.addEventListener('pointermove', (event) => {
  if (!state.drag || state.drag.pointer !== event.pointerId) return;
  const end = point(event), start = state.drag.start, outline = $('#dragOutline');
  for (const [k, v] of Object.entries({ x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) })) outline.setAttribute(k, v);
});
svg.addEventListener('pointerup', (event) => {
  if (!state.drag || state.drag.pointer !== event.pointerId) return;
  const end = point(event), start = state.drag.start;
  state.drag = null;
  $('#dragOutline').setAttribute('hidden', '');
  const width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y);
  if (width < 3 || height < 3) { message('Drag a larger rectangle around the cabinet or obstacle.'); return; }
  state.draft = { id: crypto.randomUUID(), kind: 'unknown', name: '', name2: '', double: false, notes: '', x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width, height };
  message('');
  openEditor(null);
});
svg.addEventListener('pointercancel', () => { state.drag = null; $('#dragOutline')?.setAttribute('hidden', ''); });
svg.addEventListener('click', (event) => {
  if (state.mode !== 'select') return;
  const rect = event.target.closest('[data-id]');
  if (!rect) return;
  if (event.ctrlKey || event.metaKey) toggleMulti(rect.dataset.id);
  else openEditor(rect.dataset.id);
});
svg.addEventListener('keydown', (event) => {
  if (state.mode !== 'select' || !['Enter', ' '].includes(event.key)) return;
  const rect = event.target.closest('[data-id]');
  if (!rect) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) toggleMulti(rect.dataset.id);
  else openEditor(rect.dataset.id);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.multi.size && !editorDialog.open && !bulkDialog.open) clearMulti();
});

$('#drawMode').addEventListener('click', () => { state.mode = 'draw'; renderDrawing(); });
$('#selectMode').addEventListener('click', () => { state.mode = 'select'; renderDrawing(); });
$('#showLabels').addEventListener('change', (event) => { state.showLabels = event.target.checked; renderDrawing(); });
$('#addTraced').addEventListener('click', () => addTraced(true));

/** Adds the outlines traced from the PDF that are not on the map yet; existing identifications are kept. */
function addTraced(ask) {
  if (!state.map || !state.trace) return;
  const add = tracedOutlinesToAdd(state.map, state.trace);
  if (!add.length) return;
  if (ask && !discardPending()) return;
  try {
    commit({ ...state.map, cabinets: [...state.map.cabinets, ...add] });
    state.draft = null;
    state.dirty = false;
    message(`${add.length} outlines traced from the PDF were added as unidentified (pillars as obstacles). Standard 117 × 60 cm cabinets start as double cabinets; untick “Double cabinet” for single ones such as J, K, L, O and WS65–WS68.`, 'ok');
    render();
  } catch (err) { message(`Could not add the traced outlines: ${err.message}`); }
}

async function loadTrace() {
  try {
    const res = await fetch('current-room-trace.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.trace = await res.json();
    // A fresh (or empty) map starts with the traced outlines.
    if (state.map && !state.map.cabinets.length) addTraced(false);
    else renderDrawing();
  } catch (err) { message(`Could not load the traced outlines: ${err.message}`); }
}
$('#zoom').addEventListener('input', (event) => {
  svg.style.width = `${event.target.value}%`;
  $('#zoomValue').textContent = `${event.target.value}%`;
});
$('#exportMap').addEventListener('click', () => {
  if (!state.map) return message('Cannot export: the saved map could not be read.');
  if (state.dirty && !confirm('Export the saved map without the unsaved cabinet changes?')) return;
  downloadJson(state.map, 'current-room-map.json');
});
$('#importMap').addEventListener('change', async (event) => {
  const input = event.target, file = input.files[0];
  if (!file) return;
  try {
    const imported = validateCurrentRoomMap(JSON.parse(await file.text()));
    if (!discardPending()) return;
    if (state.savedRaw !== null && !confirm('Replace the saved current-room map with this backup? Export the existing map first if needed.')) return;
    commit(imported);
    state.selected = null;
    state.draft = null;
    state.dirty = false;
    message('Map imported and saved in this browser.', 'ok');
    render();
  } catch (err) { message(`Could not import map: ${err.message}`); }
  finally { input.value = ''; }
});
window.addEventListener('beforeunload', (event) => {
  if (state.dirty) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('storage', (event) => {
  if (event.key === MAP_STORAGE_KEY && event.newValue !== state.savedRaw) {
    message('The saved map changed in another tab. Reload this page before making further changes.');
  }
});

async function loadInventory() {
  try {
    const res = await fetch('/api/dataset');
    if (!res.ok) {
      const body = await res.json();
      throw new Error(body.error ?? `HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!Array.isArray(data.items)) throw new Error('The inventory snapshot has no item list.');
    state.groups = inventoryByCabinet(decodeDataset(data));
    state.snapshot = data.generatedAt ? new Date(data.generatedAt).toLocaleString() : 'timestamp unavailable';
    state.inventoryWarning = res.headers.get('X-Data-Warning') ? decodeURIComponent(res.headers.get('X-Data-Warning')) : null;
    $('#cabinetNames').innerHTML = [...state.groups.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((name) => `<option value="${esc(name)}"></option>`).join('');
  } catch (err) {
    state.inventoryError = `Inventory preview unavailable: ${err.message}. Existing outlines can still be edited.`;
  }
  const c = currentCabinet(), form = $('#cabinetForm');
  if (c && form) renderInventory({ ...c, kind: form.elements.kind.value, name: form.elements.name.value });
}

readSaved();
if (state.storageError) message(state.storageError);
state.showLabels = true;
render();
loadTrace();
loadInventory();
