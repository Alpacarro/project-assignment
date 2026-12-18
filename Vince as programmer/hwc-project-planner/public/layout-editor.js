import { $, esc, int, fx, api, downloadJson } from './ui/shared.js';
import { validateLayout, buildRoom, cabinetRect, walkRoute, PLACED_FACES } from './lib/room.js';
import { decodeDataset } from './lib/plan.js';
import { CABINET_PRESETS, presetSize, rotate90, orderOutlines, newOutlineId, bulkEdit, expandNames } from './lib/layout-edit.js';

const PROJECT_ID = new URLSearchParams(location.search).get('id');
const svg = $('#plan');
const outlineDialog = $('#outlineDialog');
const bulkDialog = $('#bulkDialog');
const CATEGORY = { cabinet: 'Assignable cabinet', obstacle: 'Obstacle', unknown: 'Unidentified' };
const FILL = { cabinet: '#22c55e', obstacle: '#fdba74', unknown: '#cbd5e1' };
const FACE_NAMES = { auto: 'Automatic (nearest reachable long side)', N: 'North (top)', S: 'South (bottom)', E: 'East (right)', W: 'West (left)' };
const ORDERS = { rows: 'Rows: top row first, left → right', 'rows-rtl': 'Rows: top row first, right → left', columns: 'Columns: left column first, top → bottom', 'columns-btt': 'Columns: left column first, bottom → top' };

const state = {
  project: null, layout: null, check: null, room: null, history: [], dirty: false, mode: 'select',
  selected: null, multi: new Set(), drag: null, showLabels: true, showRoute: true, snap: 10, bulkOrder: null,
};

const message = (text, type = 'err') => ($('#message').innerHTML = text ? `<div class="${type}">${esc(text)}</div>` : '');
const snap = (v) => Math.round(v / state.snap) * state.snap;
const placed = () => state.layout.placed ?? (state.layout.placed = []);
const byId = (id) => placed().find((o) => o.id === id);

function toast(html, ms = 6000) {
  const t = $('#toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

/** Records the layout before a change (for Undo) and marks it unsaved. */
function change(mutate) {
  state.history.push(JSON.stringify(state.layout));
  if (state.history.length > 100) state.history.shift();
  mutate();
  markDirty();
  analyse();
  render();
}

/** Unsaved = different from the layout last loaded or saved (undoing back to it clears the flag). */
const markDirty = () => (state.dirty = JSON.stringify(state.layout) !== state.savedJson);

function undo() {
  const prev = state.history.pop();
  if (!prev) return;
  state.layout = JSON.parse(prev);
  markDirty();
  if (state.selected && !byId(state.selected)) state.selected = null;
  for (const id of [...state.multi]) if (!byId(id)) state.multi.delete(id);
  analyse();
  render();
}

/** Validates the edited layout and builds the room (walking routes) for the check panel and the drawing. */
function analyse() {
  state.check = validateLayout(state.layout);
  const cfg = { access: { walkSpeedMps: 1, carriageMoveSec: 0, pickSec: 0 } };
  try {
    state.room = state.check.errors.length ? null : buildRoom(state.check.layout, cfg);
  } catch (err) {
    state.room = null;
    state.check.errors.push(err.message);
  }
}

/* ------------------------------------------------------------------ drawing */

function viewBox() {
  const L = state.layout, pad = Math.max(L.room.widthMm, L.room.depthMm) * 0.02;
  let [x0, y0, x1, y1] = [0, 0, L.room.widthMm, L.room.depthMm];
  for (const w of L.walls ?? []) {
    x0 = Math.min(x0, w.xMm); y0 = Math.min(y0, w.yMm);
    x1 = Math.max(x1, w.xMm + w.widthMm); y1 = Math.max(y1, w.yMm + w.depthMm);
  }
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
}

function faceEdge(r, face, t) {
  if (face === 'N') return [r.x, r.y, r.w, t];
  if (face === 'S') return [r.x, r.y + r.h - t, r.w, t];
  if (face === 'W') return [r.x, r.y, t, r.h];
  return [r.x + r.w - t, r.y, t, r.h];
}

function render() {
  if (!state.layout) return;
  const L = state.layout, vb = viewBox(), u = Math.max(L.room.widthMm, L.room.depthMm) / 120;
  svg.setAttribute('viewBox', vb.join(' '));
  svg.classList.toggle('draw-mode', state.mode === 'draw');
  svg.classList.toggle('start-mode', state.mode === 'start');
  const room = state.room;
  const placedCab = new Map((room?.cabinets ?? []).filter((c) => c.placed).map((c) => [c.placedId, c]));
  const unreachable = new Set(room?.unreachable ?? []);
  const out = [`<rect x="0" y="0" width="${L.room.widthMm}" height="${L.room.depthMm}" fill="#fcfcfd" stroke="#334155" stroke-width="${u * 0.25}"/>`];
  for (const w of L.walls ?? []) out.push(`<rect x="${w.xMm}" y="${w.yMm}" width="${w.widthMm}" height="${w.depthMm}" fill="#94a3b8"/>`);
  for (const t of L.labels ?? []) out.push(`<text x="${t.xMm}" y="${t.yMm}" font-size="${t.sizeMm ?? u * 2}" text-anchor="middle" style="font-weight:600;fill:#475569" stroke-width="${u * 0.2}">${esc(t.text)}</text>`);
  // Shelving blocks are drawn read-only (they are edited in the layout file).
  for (const c of room?.cabinets ?? []) {
    if (c.placed) continue;
    const r = cabinetRect(room, c, room.blockById.get(c.block).parkedAisle);
    const w = r.x1 - r.x0, h = r.y1 - r.y0, fs = Math.min(w, h) * 0.32;
    const e = faceEdge({ x: r.x0, y: r.y0, w, h }, c.face, Math.min(w, h) * 0.08);
    out.push(`<g><rect x="${r.x0}" y="${r.y0}" width="${w}" height="${h}" fill="#bfdbfe" stroke="#1e3a8a" stroke-width="${u * 0.06}"/><rect x="${e[0]}" y="${e[1]}" width="${e[2]}" height="${e[3]}" fill="#1e3a8a"/>
      ${state.showLabels ? `<text x="${r.x0 + w / 2}" y="${r.y0 + h / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central" stroke-width="${fs * 0.15}">${esc(c.id)}</text>` : ''}
      <title>${esc(c.id)} · ${esc(c.blockName)} · ${esc(c.rowName)} (shelving block: edit it in the layout file)</title></g>`);
  }
  const order = state.bulkOrder;
  for (const o of placed()) {
    const r = { x: o.xMm, y: o.yMm, w: o.sizeXMm, h: o.sizeYMm };
    const cab = placedCab.get(o.id);
    const cls = ['placed', state.selected === o.id ? 'selected' : '', state.multi.has(o.id) ? 'multi' : '', o.category === 'cabinet' && unreachable.has(o.name) ? 'problem' : ''].join(' ');
    const t = Math.min(r.w, r.h) * 0.1;
    const face = cab?.face ?? (o.face !== 'auto' ? o.face : null);
    const e = face && o.category === 'cabinet' ? faceEdge(r, face, t) : null;
    const fs = Math.min(Math.min(r.w, r.h) * 0.42, Math.max(r.w, r.h) / Math.max(3, (o.name || '').length) * 0.95);
    const rot = r.h > r.w * 1.3 ? ` transform="rotate(-90 ${r.x + r.w / 2} ${r.y + r.h / 2})"` : '';
    out.push(`<g class="${cls}" data-id="${esc(o.id)}" tabindex="0" role="button" aria-label="${esc(`${CATEGORY[o.category]} ${o.name || ''}`)}">
      <rect class="body" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${FILL[o.category]}" fill-opacity="${o.category === 'cabinet' ? 0.45 : 0.6}" stroke="#475569" stroke-width="${u * 0.08}"/>
      ${e ? `<rect x="${e[0]}" y="${e[1]}" width="${e[2]}" height="${e[3]}" fill="#14532d"/>` : ''}
      ${state.showLabels && o.name ? `<text x="${r.x + r.w / 2}" y="${r.y + r.h / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central" stroke-width="${fs * 0.15}"${rot}>${esc(o.name)}</text>` : ''}
      ${order?.has(o.id) ? `<circle cx="${r.x + u}" cy="${r.y + u}" r="${u}" fill="#7c3aed"/><text x="${r.x + u}" y="${r.y + u}" font-size="${u * 1.2}" text-anchor="middle" dominant-baseline="central" style="fill:#fff" stroke-width="0">${order.get(o.id)}</text>` : ''}
      <title>${esc(CATEGORY[o.category])}${o.name ? `: ${esc(o.name)}` : ''} · ${int(o.sizeXMm)} × ${int(o.sizeYMm)} mm at (${int(o.xMm)}, ${int(o.yMm)})${cab ? ` · opened from ${cab.face} · walk ${fx(cab.walkM)} m` : ''}${o.notes ? `\n${esc(o.notes)}` : ''}</title></g>`);
  }
  const sel = state.selected && byId(state.selected);
  const selCab = sel && placedCab.get(sel.id);
  if (state.showRoute && selCab) {
    out.push(`<polyline class="route" points="${walkRoute(room, selCab).map((p) => `${p.x},${p.y}`).join(' ')}" stroke-width="${u * 0.35}" stroke-dasharray="${u} ${u * 0.6}"/>`);
  }
  const ex = L.exit;
  out.push(`<g class="start" data-start="1"><circle cx="${ex.xMm}" cy="${ex.yMm}" r="${u * 1.2}" fill="#b91c1c"/><text x="${ex.xMm}" y="${ex.yMm - u * 1.8}" font-size="${u * 1.6}" text-anchor="middle" style="fill:#b91c1c" stroke-width="${u * 0.25}">${esc(ex.label)} (start)</text><title>Every walk starts here. Drag it, or use “Set start point”.</title></g>`);
  out.push('<rect id="draft" class="draft" hidden/>');
  svg.innerHTML = out.join('');
  for (const id of ['selectMode', 'drawMode', 'startMode']) $(`#${id}`).classList.toggle('primary', `${state.mode}Mode` === id);
  $('#hint').textContent = state.mode === 'draw'
    ? 'Drag from one corner to the opposite corner to add an outline; its dialog opens when you release.'
    : state.mode === 'start' ? 'Click on a free floor area to set the start point of every walk.'
      : 'Click an outline to edit it · drag to move it · Ctrl + click to select several · arrow keys nudge the selection (Shift: ×10) · Delete removes it · Ctrl+Z undoes.';
  $('#undo').disabled = !state.history.length;
  $('#save').disabled = !state.dirty || state.check.errors.length > 0;
  $('#sub').textContent = `${state.project.name} · ${state.dirty ? 'unsaved changes' : 'saved'} · ${int(L.room.widthMm)} × ${int(L.room.depthMm)} mm`;
  renderCheck();
  renderList();
  renderSelectionBar();
}

function renderCheck() {
  const c = state.check, room = state.room;
  const cabs = placed().filter((o) => o.category === 'cabinet').length;
  const blocks = room ? room.cabinets.filter((x) => !x.placed).length : 0;
  $('#check').innerHTML = `${c.errors.length ? `<p class="check-err"><b>${c.errors.length} problem${c.errors.length === 1 ? '' : 's'} to fix before saving:</b></p><ul class="check-list">${c.errors.map((e) => `<li class="check-err">${esc(e)}</li>`).join('')}</ul>`
    : `<p class="check-ok">✓ ${int(c.cabinetCount)} assignable cabinets (${int(cabs)} placed + ${int(blocks)} in shelving blocks); every cabinet can be reached from the start point.</p>`}
    ${c.warnings.length ? `<ul class="check-list">${c.warnings.map((w) => `<li class="check-warn">${esc(w)}</li>`).join('')}</ul>` : ''}`;
}

function renderList() {
  const room = state.room;
  const cabByPlaced = new Map((room?.cabinets ?? []).filter((c) => c.placed).map((c) => [c.placedId, c]));
  const rows = placed().filter((o) => o.category === 'cabinet').map((o) => ({ o, c: cabByPlaced.get(o.id) }))
    .sort((a, b) => String(a.o.name).localeCompare(String(b.o.name), undefined, { numeric: true }));
  const others = placed().length - rows.length;
  $('#list').innerHTML = `<p class="muted">${int(rows.length)} placed cabinets · ${int(others)} obstacles / unidentified outlines${room ? ` · ${int(room.cabinets.filter((c) => !c.placed).length)} cabinets in shelving blocks` : ''}. Click a name to edit it.</p>
    <div class="cab-table"><table><thead><tr><th>Name</th><th>Type</th><th class="num">Width × depth (mm)</th><th class="num">Height</th><th>Opened from</th><th class="num">Walk (one way)</th><th class="num">Position x, y (mm)</th></tr></thead><tbody>
    ${rows.map(({ o, c }) => `<tr><td><button class="link" data-edit="${esc(o.id)}">${esc(o.name || '(no name)')}</button></td><td>${esc(o.type)}</td>
      <td class="num">${c ? `${int(c.dims.widthMm)} × ${int(c.dims.depthMm)}` : `${int(o.sizeXMm)} × ${int(o.sizeYMm)}`}</td><td class="num">${o.heightMm ? int(o.heightMm) : '—'}</td>
      <td>${c ? esc(c.face) + (o.face === 'auto' ? ' (auto)' : '') : '<span class="check-err">not reachable</span>'}</td><td class="num">${c ? `${fx(c.walkM)} m` : '—'}</td><td class="num">${int(o.xMm)}, ${int(o.yMm)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function renderSelectionBar() {
  const n = state.multi.size, bar = $('#selectionBar');
  bar.hidden = !n;
  if (!n) return;
  bar.innerHTML = `<b>${int(n)} selected</b><button class="primary" id="bulkEdit">Edit selected…</button><button id="clearSel">Clear selection (Esc)</button>`;
  $('#bulkEdit').onclick = openBulk;
  $('#clearSel').onclick = () => { state.multi.clear(); render(); };
}

/* ------------------------------------------------------------------ single outline dialog */

const presetOptions = (sel = '') => `<option value="">— keep the size —</option>${CABINET_PRESETS.map((p) => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(p.label)}: ${p.widthMm} × ${p.depthMm}${p.heightMm ? ` × ${p.heightMm}` : ''} mm</option>`).join('')}`;

function openOutline(id, draft = null) {
  const o = draft ?? byId(id);
  if (!o) return;
  state.selected = draft ? null : id;
  render();
  const cab = state.room?.cabinets.find((c) => c.placedId === o.id);
  outlineDialog.innerHTML = `<h2 id="outlineTitle">${draft ? 'New outline' : `Edit ${esc(o.name || CATEGORY[o.category].toLowerCase())}`}</h2>
    ${cab ? `<p class="muted">Opened from the ${esc(cab.face)} side · walk ${fx(cab.walkM)} m one way from ${esc(state.layout.exit.label.toLowerCase())}.</p>` : ''}
    ${o.notes ? `<p class="muted">${esc(o.notes)}</p>` : ''}
    <form id="outlineForm">
      <fieldset class="seg-choice"><legend>Category</legend>${Object.entries(CATEGORY).map(([v, t]) => `<label class="kind-${v}"><input type="radio" name="category" value="${v}"${o.category === v ? ' checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>
      <label><span id="nameLabel">Name</span><input name="name" list="cabinetNames" maxlength="120" value="${esc(o.name)}" autocomplete="off"></label>
      <label>Cabinet type<input name="type" maxlength="120" value="${esc(o.type ?? '')}"></label>
      <label>Use the dimensions of<select name="preset">${presetOptions()}</select></label>
      <div class="dims">
        <label>x (mm)<input name="xMm" type="number" step="1" value="${Math.round(o.xMm)}"></label>
        <label>y (mm)<input name="yMm" type="number" step="1" value="${Math.round(o.yMm)}"></label>
        <label>Size along x<input name="sizeXMm" type="number" min="10" step="1" value="${Math.round(o.sizeXMm)}"></label>
        <label>Size along y<input name="sizeYMm" type="number" min="10" step="1" value="${Math.round(o.sizeYMm)}"></label>
      </div>
      <div class="dims">
        <label>Height (mm)<input name="heightMm" type="number" min="0" step="1" value="${o.heightMm ?? ''}" placeholder="unknown"></label>
        <label style="grid-column: span 3">Opened from<select name="face">${PLACED_FACES.map((f) => `<option value="${f}"${(o.face ?? 'auto') === f ? ' selected' : ''}>${FACE_NAMES[f]}</option>`).join('')}</select></label>
      </div>
      <div class="row-buttons"><button type="button" id="rotate">Rotate 90°</button>${draft ? '' : '<button type="button" id="duplicate">Duplicate next to it</button>'}</div>
      <label>Notes<textarea name="notes" rows="2" maxlength="500">${esc(o.notes ?? '')}</textarea></label>
      <p id="outlineError" class="err" role="alert"></p>
      <div class="form-actions"><button class="primary" type="submit">${draft ? 'Add' : 'Apply'}</button><button type="button" id="cancelOutline">Cancel</button>${draft ? '' : '<button type="button" class="danger" id="deleteOutline">Delete</button>'}</div>
    </form>`;
  const form = $('#outlineForm');
  const read = () => {
    const num = (k) => Number(form.elements[k].value);
    const h = form.elements.heightMm.value.trim();
    return { ...o, category: form.elements.category.value, name: form.elements.name.value.trim(), type: form.elements.type.value.trim(),
      xMm: num('xMm'), yMm: num('yMm'), sizeXMm: num('sizeXMm'), sizeYMm: num('sizeYMm'), heightMm: h ? Number(h) : null,
      face: form.elements.face.value, notes: form.elements.notes.value.trim() };
  };
  const setDims = (n) => { for (const k of ['xMm', 'yMm', 'sizeXMm', 'sizeYMm']) form.elements[k].value = Math.round(n[k]); form.elements.face.value = n.face; };
  const updateName = () => ($('#nameLabel').textContent = form.elements.category.value === 'cabinet' ? 'Cabinet name (required, unique)' : 'Name / description (optional)');
  form.addEventListener('change', updateName);
  updateName();
  form.elements.preset.addEventListener('change', () => {
    const p = CABINET_PRESETS.find((x) => x.id === form.elements.preset.value);
    if (!p) return;
    const cur = read();
    const face = cur.face !== 'auto' ? cur.face : cab?.face ?? (cur.sizeYMm > cur.sizeXMm ? 'E' : 'N');
    const s = presetSize(p, face);
    form.elements.sizeXMm.value = s.sizeXMm;
    form.elements.sizeYMm.value = s.sizeYMm;
    form.elements.heightMm.value = p.heightMm ?? '';
    form.elements.type.value = p.type;
    form.elements.category.value = 'cabinet';
    updateName();
  });
  $('#rotate').onclick = () => setDims(rotate90(read()));
  $('#duplicate')?.addEventListener('click', () => {
    const cur = read();
    const along = cur.sizeXMm >= cur.sizeYMm;
    const copy = { ...cur, id: newOutlineId(placed()), name: '', xMm: cur.xMm + (along ? cur.sizeXMm : 0), yMm: cur.yMm + (along ? 0 : cur.sizeYMm) };
    outlineDialog.close();
    openOutline(null, copy);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const n = read();
    if (![n.xMm, n.yMm, n.sizeXMm, n.sizeYMm].every(Number.isFinite) || n.sizeXMm < 10 || n.sizeYMm < 10) return ($('#outlineError').textContent = 'Enter a position and a size of at least 10 mm.');
    if (n.category === 'cabinet' && !n.name) return ($('#outlineError').textContent = 'An assignable cabinet needs a name.');
    const clash = n.category === 'cabinet' && placed().find((x) => x.id !== n.id && x.category === 'cabinet' && x.name.toUpperCase() === n.name.toUpperCase());
    if (clash) return ($('#outlineError').textContent = `The name ${n.name} is already used by another cabinet.`);
    change(() => {
      if (draft) placed().push(n);
      else state.layout.placed = placed().map((x) => (x.id === n.id ? n : x));
    });
    state.selected = n.id;
    outlineDialog.close();
    render();
  });
  $('#cancelOutline').onclick = () => outlineDialog.close();
  $('#deleteOutline')?.addEventListener('click', () => {
    if (!confirm(`Delete ${o.name || 'this outline'}?`)) return;
    change(() => (state.layout.placed = placed().filter((x) => x.id !== o.id)));
    state.selected = null;
    outlineDialog.close();
    render();
  });
  outlineDialog.showModal();
}

/* ------------------------------------------------------------------ bulk dialog */

function openBulk() {
  const ids = [...state.multi];
  if (!ids.length) return;
  bulkDialog.innerHTML = `<h2 id="bulkTitle">Edit ${int(ids.length)} selected outlines</h2>
    <form id="bulkForm">
      <fieldset class="seg-choice"><legend>Category</legend><label><input type="radio" name="category" value="" checked><span>Keep</span></label>${Object.entries(CATEGORY).map(([v, t]) => `<label class="kind-${v}"><input type="radio" name="category" value="${v}"><span>${t}</span></label>`).join('')}</fieldset>
      <label>Names, in order (optional)<textarea name="names" rows="2" placeholder="e.g. WS1-20 or WS1, WS2, J, K" spellcheck="false"></textarea></label>
      <label>Naming order<select name="order">${Object.entries(ORDERS).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <div id="bulkPreview" class="name-preview"></div>
      <label>Use the dimensions of<select name="preset">${presetOptions()}</select></label>
      <div class="dims">
        <label>Opened from<select name="face"><option value="">Keep</option>${PLACED_FACES.map((f) => `<option value="${f}">${f === 'auto' ? 'Automatic' : f}</option>`).join('')}</select></label>
        <label>Height (mm)<input name="heightMm" type="number" min="0" placeholder="keep"></label>
        <label>Move x (mm)<input name="dx" type="number" value="0"></label>
        <label>Move y (mm)<input name="dy" type="number" value="0"></label>
      </div>
      <label>Cabinet type (optional)<input name="type" maxlength="120" placeholder="keep"></label>
      <p id="bulkError" class="err" role="alert"></p>
      <div class="form-actions"><button class="primary" type="submit">Apply to ${int(ids.length)}</button><button type="button" id="bulkCancel">Cancel</button><button type="button" class="danger" id="bulkDelete">Delete ${int(ids.length)}</button></div>
    </form>`;
  const form = $('#bulkForm');
  const opts = () => ({ category: form.elements.category.value, face: form.elements.face.value, heightMm: form.elements.heightMm.value === '' ? null : form.elements.heightMm.value,
    type: form.elements.type.value.trim(), preset: form.elements.preset.value, names: form.elements.names.value, order: form.elements.order.value,
    dx: Number(form.elements.dx.value) || 0, dy: Number(form.elements.dy.value) || 0 });
  const preview = () => {
    $('#bulkError').textContent = '';
    const picked = placed().filter((o) => state.multi.has(o.id));
    const ordered = orderOutlines(picked, form.elements.order.value);
    state.bulkOrder = new Map(ordered.map((o, i) => [o.id, i + 1]));
    let names = [];
    try { names = expandNames(form.elements.names.value); } catch (err) { $('#bulkError').textContent = err.message; }
    $('#bulkPreview').innerHTML = `<p class="muted" style="margin:0 0 4px">Numbers on the plan show this order. ${int(ordered.length)} outlines need ${int(ordered.length)} names${names.length ? `; ${int(names.length)} given` : ''}.</p>
      <ol>${ordered.map((o, i) => `<li>${esc(names[i] ?? o.name ?? '')}</li>`).join('')}</ol>`;
    render();
  };
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const next = bulkEdit(placed(), ids, opts());
      const names = next.filter((o) => o.category === 'cabinet').map((o) => o.name.toUpperCase());
      const dup = names.find((n, i) => n && names.indexOf(n) !== i);
      if (dup) throw new Error(`The name ${dup} would be used twice.`);
      change(() => (state.layout.placed = next));
      closeBulk(true);
    } catch (err) { $('#bulkError').textContent = err.message; }
  });
  $('#bulkCancel').onclick = () => closeBulk(false);
  $('#bulkDelete').onclick = () => {
    if (!confirm(`Delete ${ids.length} outlines?`)) return;
    change(() => (state.layout.placed = placed().filter((o) => !state.multi.has(o.id))));
    closeBulk(true);
  };
  bulkDialog.showModal();
  preview();
}

function closeBulk(clear) {
  state.bulkOrder = null;
  if (clear) state.multi.clear();
  if (bulkDialog.open) bulkDialog.close();
  render();
}
bulkDialog.addEventListener('cancel', (e) => { e.preventDefault(); closeBulk(false); });

/* ------------------------------------------------------------------ pointer */

function toRoom(event) {
  const p = svg.createSVGPoint();
  p.x = event.clientX;
  p.y = event.clientY;
  const q = p.matrixTransform(svg.getScreenCTM().inverse());
  return { x: q.x, y: q.y };
}

svg.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !state.layout) return;
  const pt = toRoom(event);
  if (state.mode === 'start') {
    change(() => Object.assign(state.layout.exit, { xMm: snap(pt.x), yMm: snap(pt.y), inside: true }));
    state.mode = 'select';
    return render();
  }
  if (state.mode === 'draw') {
    state.drag = { kind: 'draw', start: { x: snap(pt.x), y: snap(pt.y) }, pointer: event.pointerId };
    svg.setPointerCapture(event.pointerId);
    return;
  }
  const g = event.target.closest('[data-id]');
  const start = event.target.closest('[data-start]');
  if (event.ctrlKey || event.metaKey) return;
  if (g || start) {
    const ids = g ? (state.multi.has(g.dataset.id) ? [...state.multi] : [g.dataset.id]) : [];
    state.drag = { kind: g ? 'move' : 'start', ids, origin: pt, from: ids.map((id) => ({ id, x: byId(id).xMm, y: byId(id).yMm })), exit: { ...state.layout.exit }, moved: false, pointer: event.pointerId, before: JSON.stringify(state.layout) };
    svg.setPointerCapture(event.pointerId);
  }
});

svg.addEventListener('pointermove', (event) => {
  const pt = toRoom(event);
  $('#pointer').textContent = `Pointer at x ${int(pt.x)} mm, y ${int(pt.y)} mm`;
  const d = state.drag;
  if (!d || d.pointer !== event.pointerId) return;
  if (d.kind === 'draw') {
    const r = $('#draft'), e = { x: snap(pt.x), y: snap(pt.y) };
    r.removeAttribute('hidden');
    for (const [k, v] of Object.entries({ x: Math.min(d.start.x, e.x), y: Math.min(d.start.y, e.y), width: Math.abs(e.x - d.start.x), height: Math.abs(e.y - d.start.y) })) r.setAttribute(k, v);
    return;
  }
  const dx = snap(pt.x - d.origin.x), dy = snap(pt.y - d.origin.y);
  if (!d.moved && Math.hypot(pt.x - d.origin.x, pt.y - d.origin.y) < state.snap * 2 + 20) return;
  d.moved = true;
  if (d.kind === 'start') Object.assign(state.layout.exit, { xMm: d.exit.xMm + dx, yMm: d.exit.yMm + dy, inside: true });
  else for (const f of d.from) Object.assign(byId(f.id), { xMm: f.x + dx, yMm: f.y + dy });
  render();
});

svg.addEventListener('pointerup', (event) => {
  const d = state.drag;
  if (!d || d.pointer !== event.pointerId) return;
  state.drag = null;
  if (d.kind === 'draw') {
    const pt = toRoom(event), e = { x: snap(pt.x), y: snap(pt.y) };
    const w = Math.abs(e.x - d.start.x), h = Math.abs(e.y - d.start.y);
    $('#draft').setAttribute('hidden', '');
    if (w < 50 || h < 50) return message('Drag a larger rectangle (at least 50 × 50 mm).');
    message('');
    return openOutline(null, { id: newOutlineId(placed()), category: 'cabinet', name: '', type: '', xMm: Math.min(d.start.x, e.x), yMm: Math.min(d.start.y, e.y), sizeXMm: w, sizeYMm: h, heightMm: null, face: 'auto', notes: '' });
  }
  if (d.moved) {
    state.history.push(d.before);
    markDirty();
    analyse();
    return render();
  }
  if (d.kind === 'move' && d.ids.length === 1) openOutline(d.ids[0]);
});

svg.addEventListener('click', (event) => {
  if (!(event.ctrlKey || event.metaKey) || state.mode !== 'select') return;
  const g = event.target.closest('[data-id]');
  if (!g) return;
  if (state.multi.has(g.dataset.id)) state.multi.delete(g.dataset.id);
  else state.multi.add(g.dataset.id);
  render();
});

svg.addEventListener('keydown', (event) => {
  const g = event.target.closest('[data-id]');
  if (g && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openOutline(g.dataset.id); }
});

document.addEventListener('keydown', (event) => {
  if (outlineDialog.open || bulkDialog.open || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); return undo(); }
  if (event.key === 'Escape') { state.multi.clear(); state.selected = null; state.mode = 'select'; return render(); }
  const ids = state.multi.size ? [...state.multi] : state.selected ? [state.selected] : [];
  if (!ids.length) return;
  const step = (event.shiftKey ? 10 : 1) * Math.max(10, state.snap);
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (move) {
    event.preventDefault();
    change(() => ids.forEach((id) => { const o = byId(id); o.xMm += move[0]; o.yMm += move[1]; }));
  } else if (event.key === 'Delete' && confirm(`Delete ${ids.length} outline${ids.length === 1 ? '' : 's'}?`)) {
    change(() => (state.layout.placed = placed().filter((o) => !ids.includes(o.id))));
    state.selected = null;
    state.multi.clear();
    render();
  }
});

$('#list').addEventListener('click', (event) => {
  const b = event.target.closest('[data-edit]');
  if (b) openOutline(b.dataset.edit);
});

/* ------------------------------------------------------------------ toolbar */

$('#selectMode').onclick = () => { state.mode = 'select'; render(); };
$('#drawMode').onclick = () => { state.mode = 'draw'; render(); };
$('#startMode').onclick = () => { state.mode = 'start'; render(); };
$('#showLabels').onchange = (e) => { state.showLabels = e.target.checked; render(); };
$('#showRoute').onchange = (e) => { state.showRoute = e.target.checked; render(); };
$('#snap').onchange = (e) => (state.snap = Number(e.target.value));
$('#zoom').oninput = (e) => { svg.style.width = `${e.target.value}%`; $('#zoomValue').textContent = `${e.target.value}%`; };
$('#undo').onclick = undo;
$('#download').onclick = () => downloadJson(state.layout, `${state.project.id}-layout.json`);
$('#save').onclick = async () => {
  if (state.check.errors.length) return message('Fix the problems listed under “Check” before saving.');
  try {
    const current = await api(`/api/projects/${encodeURIComponent(PROJECT_ID)}`);
    if (current.updatedAt !== state.project.updatedAt && !confirm('The project was changed elsewhere since this editor opened. Save this layout over it anyway?')) return;
    const { project, warnings } = await api(`/api/projects/${encodeURIComponent(PROJECT_ID)}`, { method: 'PUT', body: { layout: state.layout } });
    state.project = project;
    state.savedJson = JSON.stringify(state.layout);
    state.dirty = false;
    new BroadcastChannel('hwc-planner').postMessage({ type: 'layout-saved', id: PROJECT_ID });
    message('');
    toast(`Layout saved to <b>${esc(project.name)}</b>. The project window recalculates the plan.${warnings.length ? ` ${warnings.length} warning(s) remain.` : ''}`);
    render();
  } catch (err) {
    message(`Could not save: ${err.message}${err.details ? ` — ${err.details.join(' ')}` : ''}`);
  }
};
window.addEventListener('beforeunload', (event) => {
  if (state.dirty) { event.preventDefault(); event.returnValue = ''; }
});

async function loadNames() {
  try {
    const res = await fetch('/api/dataset');
    if (!res.ok) return;
    const names = [...new Set(decodeDataset(await res.json()).map((it) => it.cab).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    $('#cabinetNames').innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
  } catch { /* names are only suggestions */ }
}

async function init() {
  if (!PROJECT_ID) return message('No project given. Open the editor from a project window.');
  $('#backLink').href = `project.html?id=${encodeURIComponent(PROJECT_ID)}`;
  try {
    state.project = await api(`/api/projects/${encodeURIComponent(PROJECT_ID)}`);
  } catch (err) {
    return message(`Could not load the project: ${err.message}`);
  }
  document.title = `Room layout · ${state.project.name}`;
  $('#title').textContent = `Room layout · ${state.project.name}`;
  state.layout = structuredClone(state.project.layout);
  state.layout.placed ??= [];
  state.layout.walls ??= [];
  state.layout.labels ??= [];
  state.layout.blocks ??= [];
  state.savedJson = JSON.stringify(state.layout);
  analyse();
  render();
  loadNames();
}
init();
