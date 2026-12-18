import { CLASSES } from './lib/classify.js';
import { decodeDataset, runPlan } from './lib/plan.js';
import { blockGeometry, cabinetRect, toXY, walkRoute } from './lib/room.js';
import { allowedBands, LANDMARK_LABELS } from './lib/ergonomics.js';
import { WINDOWS } from './lib/frequency.js';
import { NOT_PLACED, assignmentCoverage } from './lib/assign.js';
import { DEFAULTS } from './lib/config.js';
import { STANDARD_SCOPE } from './lib/standard-set.js';
import { $, esc, fx, int, api, busy, openProjectDialog, setupHelp, yieldToBrowser } from './ui/shared.js';
import { tex, eq, legend } from './ui/math.js';
import { analyzeCases, caseDimensions, caseHeightCategory, heightCategoryCode, heightCategoryLabel, heightCategoryRank, CASE_CATEGORIES } from './lib/cases.js';
import { analyzePackedShelves, SOURCE_CABINETS, trayRole } from './lib/packed-shelves.js';
import { handlingIndicators, observationSummary, unitTimes, TIME_BANDS } from './lib/handling.js';
import { analyzeSpareCapacity } from './lib/spare-capacity.js';

// One window = one project: the workspace is opened as project.html?id=<project id>.
const PROJECT_ID = new URLSearchParams(location.search).get('id');
setupHelp();
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const CLS_COLOR = { L: '#c2410c', M: '#2563eb', T: '#059669' };
const CAT_COLOR = { S: '#059669', D: '#7c3aed', C: '#0891b2', L: '#c2410c', XL: '#7f1d1d' };
const handlingBadge = (cat) => cat ? `<span class="pill" style="background:${CAT_COLOR[cat]};color:#fff" title="${CASE_CATEGORIES[cat]}">${cat}</span>` : '<span class="muted">—</span>';
const heightBadge = (c) => {
  const category = caseHeightCategory(c);
  if (category === null) return '<span class="muted">Unclassified</span>';
  const code = heightCategoryCode(category);
  return `<span class="pill" style="background:#2563eb;color:#fff" title="${esc(heightCategoryLabel(category))}">${esc(code)}</span>`;
};
const PALETTE = ['#2563eb', '#c2410c', '#059669', '#7c3aed', '#db2777', '#0891b2', '#ca8a04', '#4d7c0f', '#9333ea', '#be123c', '#0f766e', '#a16207', '#475569', '#16a34a'];

const state = {
  ds: null,
  items: null,
  P: null,
  project: null,
  planError: null,
  tab: 'floor',
  algorithmTab: 'classes',
  algo: 'frequency',
  color: 'heat',
  sel: null,
  query: '',
  hardwareQuery: '',
  hardwareCabinet: '',
  hardwarePage: 1,
  hardwareSearchFocus: null,
  retrievalQuery: '',
  retrievalPage: 1,
  retrievalSort: 'score',
  retrievalSearchFocus: null,
  caseData: null,
  caseAnalysis: null,
  caseWarning: null,
  casesTab: 'catalog',
  casePage: 1,
  caseQuery: '',
  caseSort: 'name',
  caseSearchFocus: null,
  occupancyView: 'cabinet',
  occupancyPage: 1,
  packedAnalysis: null,
  packedView: 'shelves',
  packedPage: 1,
  packedQuery: '',
  packedShelf: null,
  compare: null,
  spare: null,
  spareAlgo: 'frequency',
  warning: null,
};

const label = (c) => state.P?.cfg.classes[c].label ?? c;
const pill = (c) => `<span class="pill ${c}">${esc(label(c))}</span>`;
const nCab = () => state.P.room.cabinets.length;
const ALGOS = [
  ['asis', '0 · As stored now', '0 · As stored'],
  ['frequency', '1 · Frequency based', '1 · Frequency'],
  ['family', '2 · Family based', '2 · Family'],
  ['fitall', '3 · Fit-all (no overflow)', '3 · Fit-all'],
  ['space', '3 · Space-saving (families & case types together)', '3 · Space-saving'],
];
const algoList = () => ALGOS.filter(([k]) => state.P?.results[k])
  .map((entry) => state.P.measured && entry[0] === 'fitall' ? ['fitall', '3 · Fit-all / minimum overflow', entry[2]] : entry);
// Algorithms 1 and 2 share the Step 3 capacity plan; algorithm 3 has its own layout, statuses and rules.
const algoCap = (algo) => state.P.results[algo]?.capacity ?? state.P.capacity;
const statusOf = (algo, i) => state.P.results[algo]?.status?.[i] ?? state.P.status[i];
const algoCfg = (algo) => state.P.results[algo]?.cfg ?? state.P.cfg;
const liFmt = (li) => (li == null ? 'n/a' : Number.isFinite(li) ? fx(li, 2) : '∞');
/** Pill for a staircase / lift-assist shelf, empty for a normal floor shelf. */
function accessPill(sh, algo = state.algo) {
  const cfg = algoCfg(algo);
  if (cfg.planning.volumeOnly) return '<span class="pill grey">Space only · lifting deferred</span>&nbsp;';
  if (sh.assist) {
    const outside = (sh.cls !== 'T' || cfg.classes.T.maxKg > 2) && (sh.Vr ?? sh.V) > 175;
    return `<span class="pill ${outside ? 'danger' : 'assist'}" title="Fails the lifting rules (${esc(sh.reasons.join('; '))}). Use a second person or a lift aid${sh.fromStep ? ', from the step' : ''}.">🤝 lift assist +${fx(cfg.fitAll.assistSec, 0)} s${outside ? ' · outside NIOSH range' : ''}</span>&nbsp;`;
  }
  if (sh.stair) return `<span class="pill stair" title="Reached from the staircase: +${fx(cfg.stair.penaltySec, 0)} s per retrieval">🪜 stair +${fx(cfg.stair.penaltySec, 0)} s</span>&nbsp;`;
  return '';
}
// Retrieval-score windows as equations (R = retrieval count over the period in the superscript).
const WINDOW_TEX = {
  blend: '0.7 \\, R_i^{\\text{1y}} + 0.3 \\, \\frac{R_i^{\\text{3y}}}{3}',
  last_year: 'R_i^{\\text{1y}}',
  last_month: '12 \\, R_i^{\\text{1m}}',
  avg3: '\\frac{R_i^{\\text{3y}}}{3}',
  avg5: '\\frac{R_i^{\\text{5y}}}{5}',
  all_time: 'R_i^{\\text{all}}',
};

/* ------------------------------------------------------------------ data */

async function loadProject() {
  state.project = await api(`/api/projects/${encodeURIComponent(PROJECT_ID)}`);
  api('/api/projects').then((list) => { state.projectList = list; }).catch(() => {});
  renderHeader();
}

async function loadData(refresh = false) {
  busy(refresh ? 'Re-reading Hardware Map + Retrieval Lookup (can take ~1 min)…' : 'Loading data…');
  try {
    const [res] = await Promise.all([
      fetch(`/api/dataset${refresh ? '?refresh=1' : ''}`),
      loadCaseData(refresh),
    ]);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    const w = res.headers.get('X-Data-Warning');
    state.warning = w ? decodeURIComponent(w) : null;
    state.ds = body;
    state.items = decodeDataset(body);
    if (state.project) recompute();
  } catch (err) {
    $('#main').innerHTML = `<div class="card warn">Could not load data: ${esc(err.message)}<br>Make sure the Hardware Map (:5173) and Retrieval Lookup (:4000) are running, then press “Refresh data”.</div>`;
  } finally {
    busy(null);
  }
}

async function loadCaseData(refresh = false) {
  try {
    const res = await fetch(`/api/case-data${refresh ? '?refresh=1' : ''}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    state.caseData = body;
    const warning = res.headers.get('X-Data-Warning');
    state.caseWarning = warning ? decodeURIComponent(warning) : null;
  } catch (err) {
    state.caseWarning = `Case data unavailable: ${err.message}${state.caseData ? ' Showing the previously loaded case snapshot.' : ''}`;
  }
}

/** Barcodes linked to a measured case: in the whole Hardware Map snapshot and in this project's source cabinets. */
function caseMatchStats() {
  const linked = new Set();
  for (const p of state.caseData?.packages ?? []) {
    if (p.caseId == null) continue;
    for (const m of p.members) linked.add(String(m.barcode).trim().toUpperCase());
  }
  const scoped = (state.P?.items ?? state.items ?? []).filter((it) => linked.has(String(it.b ?? '').trim().toUpperCase())).length;
  return { all: linked.size, scoped };
}

let caseRefreshRunning = false;
async function refreshMatchedCases() {
  if (caseRefreshRunning) return;
  caseRefreshRunning = true;
  const button = $('#btnRefreshCases');
  button.disabled = true;
  const before = state.caseData ? caseMatchStats() : null;
  const beforeAt = state.caseData?.generatedAt;
  busy('Fetching the newest matched cases from WS Hardware Map…');
  try {
    await loadCaseData(true);
    await yieldToBrowser();
    if (state.items) recompute();
    const after = caseMatchStats();
    const delta = (a, b) => (b == null ? '' : ` (${a - b >= 0 ? '+' : ''}${int(a - b)})`);
    const failed = state.caseWarning && state.caseData?.generatedAt === beforeAt;
    toast(failed
      ? `<b>Case refresh failed.</b><br>${esc(state.caseWarning)}`
      : `<b>Matched cases refreshed.</b><br>${int(after.scoped)} barcodes in this project's source cabinets now have a matched case${delta(after.scoped, before?.scoped)}.<br>
        ${int(after.all)} matched barcodes in WS Hardware Map${delta(after.all, before?.all)}. Plan recalculated.`);
  } finally {
    busy(null);
    button.disabled = false;
    caseRefreshRunning = false;
  }
}

function toast(html, ms = 9000) {
  const t = $('#toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

function recompute() {
  try {
    state.P = runPlan(state.items, state.project, state.caseData);
    state.planError = null;
  } catch (err) {
    state.P = null;
    state.planError = err.message;
    renderStatus();
    $('#main').innerHTML = `<div class="card warn"><b>This project can’t be planned yet.</b><br>${esc(err.message)}<br><br>
      <button data-open="project">Edit project</button> <button data-open="settings">Parameters</button></div>`;
    return;
  }
  state.famInfo = new Map(state.P.results.family.families.map((f) => [f.key, f]));
  state.compare = null;
  state.spare = null;
  state.caseAnalysis = state.caseData ? analyzeCases(state.caseData, state.P) : null;
  state.packedAnalysis = state.caseData ? analyzePackedShelves(state.items, state.P.items, state.caseData) : null;
  if (state.P.results.asis && state.asisProject !== state.project?.id) { state.algo = 'asis'; state.asisProject = state.project?.id; }
  if (!state.P.results[state.algo]) state.algo = 'frequency';
  renderStatus();
  render();
}

function renderHeader() {
  const p = state.project;
  document.title = `${p.name} · HWC Planner`;
  $('#projectName').textContent = p.name;
}

function renderStatus() {
  const { ds, P, project } = state;
  const t = ds?.generatedAt ? new Date(ds.generatedAt).toLocaleString() : '—';
  const scope = `source cabinets ${esc(project?.scope ?? '')}`;
  const S = P?.standardSet;
  $('#dataStatus').innerHTML = P
    ? `${S ? `Standard comparison set: ${int(S.count)} hardware with a matched, measured case from ${esc(S.scope)}, all statuses · ${int(P.active.length)} storage units`
      : `${int(P.items.length)} hardware records from ${scope} · ${int(P.active.length)} active ${P.measured ? 'storage units (box-aware)' : 'items'} after status filter`} · ${nCab()} cabinets in “${esc(P.layout.name)}” · snapshot ${esc(t)}` +
      (P.layoutWarnings.length ? ` · <span style="color:#b45309">${P.layoutWarnings.length} layout warning(s)</span>` : '') +
      (state.warning ? ` · <span style="color:#b45309">${esc(state.warning)}</span>` : '')
    : `${scope} · snapshot ${esc(t)}`;
}

/* ------------------------------------------------------------------ helpers */

function cabinetHeat(res) {
  const f = state.P.f;
  return res.shelves.reduce((s, sh) => s + sh.items.reduce((a, it) => a + f[it], 0), 0);
}
function cabinetCount(res) {
  return res.shelves.reduce((s, sh) => s + sh.items.length, 0);
}
function dominantPlatform(res) {
  const m = new Map();
  for (const sh of res.shelves) for (const it of sh.items) m.set(state.P.plat[it], (m.get(state.P.plat[it]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
function platformColors() {
  const P = state.P;
  const counts = new Map();
  P.active.forEach((i) => counts.set(P.plat[i], (counts.get(P.plat[i]) ?? 0) + 1));
  const order = [...counts].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  return new Map(order.map((p, i) => [p, PALETTE[i % PALETTE.length]]));
}
function heatColor(t) {
  const stops = [[241, 245, 249], [253, 230, 138], [249, 115, 22], [185, 28, 28]];
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const u = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * u));
  return `rgb(${c.join(',')})`;
}
function profileColors() {
  return new Map(algoCap(state.algo).mix.map((m, i) => [m.profile.id, PALETTE[i % PALETTE.length]]));
}

function classRule(n) {
  const C = state.P.classification;
  if (n < C.largeBelow) return `fewer than ${C.largeBelow} → Large`;
  if (n < C.tinyFrom) return `${C.largeBelow}–${C.tinyFrom - 1} → Mid-size`;
  return `${C.tinyFrom} or more → Tiny`;
}

function classReason(i) {
  const P = state.P;
  if (P.measured) {
    const u = P.measured.byItem[i];
    return `${esc(u.source)}${u.samples ? ` (${u.samples} independent packages)` : ''}: ${u.dims.map((v) => fx(v, 1)).join(' × ')} mm;
      ${(u.dims.reduce((a, b) => a * b, 1) / 1e6).toFixed(3)} L storage envelope → ${esc(label(u.cls))}.
      Box ${esc(u.package?.packageCode ?? u.id)} contains ${u.members.length} scoped barcode(s), uses one slot, and is ranked by summed active retrievals.
      ${u.estimated ? '<b>Estimated dimensions: verify before moving.</b>' : ''}
      ${P.rowTrial ? `<b>${esc(u.rowSource)}</b>${u.trialAssumedTray ? `; grouped outer tray with ${u.trialContents.length} inner packages` : ''}${u.nestingConflict ? '; <b>inner dimensions exceed assumed tray envelope</b>' : ''}` : ''}
      ${u.blocked ? `<b>${esc(u.blocked)}</b>` : ''}
      ${u.matched ? `Weight ${fx(u.kg, 1)} kg — ${esc(u.kgSource)}.` : ''}`;
  }
  const r = P.classification.result[i];
  const it = P.items[i];
  if (r.src === 'shelf') return `Old shelf ${esc(it.cab)} / level ${esc(it.dr)} holds ${r.count} items (${classRule(r.count)}).`;
  if (r.src === 'type+system' || r.src === 'type') {
    const grp = r.src === 'type' ? `“${esc(it.type)}”` : `“${esc(it.type)}” on ${esc(it.system)}`;
    return `${esc(r.why)}, so the size is inferred: ${pct(r.share)} of ${r.votes} ${grp} items on reliable shelves are ${esc(label(r.cls))}.`;
  }
  return `${esc(r.why)} and no comparable items, so Mid-size is assumed.`;
}

function placement(algo, i) {
  const R = state.P.results[algo];
  const c = R.loc.cab[i];
  if (c === NOT_PLACED) return null;
  const cab = R.cabinets[c];
  return { cab, shelf: cab.shelves[R.loc.shelf[i]], slot: R.loc.slot[i], rank: R.loc.rank[i], room: state.P.room.cabinets[c] };
}

function placementText(algo, i) {
  const p = placement(algo, i);
  if (!p) return statusOf(algo, i) === 'overflow' ? 'OVERFLOW' : 'EXCLUDED';
  if (algo === 'asis') return `${p.cab.id}/${p.shelf.code || '—'}`;
  return `${p.cab.id} · L${p.shelf.level} · slot ${p.slot}`;
}

const liText = (li) => state.P.cfg.planning.volumeOnly ? 'not assessed (space-only)' : (li == null ? 'n/a: < 2 kg above the NIOSH range, so the reach rule applies' : fx(li, 2));

function placementReason(algo, i) {
  const P = state.P;
  const it = P.items[i];
  const c = P.cls[i];
  const cap = algoCap(algo);
  const cfg = algoCfg(algo);
  const status = statusOf(algo, i);
  if (P.matchedPack && !P.measured.byItem[i].matched) return `Not in this project: ${esc(P.measured.byItem[i].unmatched)} Only hardware with a matched case type (known size) is packed here.`;
  if (status === 'excluded') return `Not placed: status “${esc(it.status)}” is excluded in Settings.`;
  if (algo === 'asis') {
    if (status === 'overflow') return `Not placed: its recorded cabinet ${esc(it.cab || '—')} is not in this room layout.`;
    const p = placement(algo, i), u = P.measured?.byItem[i], rep = u?.rep ?? i;
    return `Kept at its Hardware Map location: ${esc(p.cab.id)}/${esc(p.shelf.code || '—')} (recorded cabinet ${esc(it.cab)}, drawer ${esc(it.dr || '—')}).
      ${u && u.members.length > 1 ? `It shares box ${esc(u.package?.packageCode ?? u.id)} with ${u.members.length - 1} other barcode(s); the box is counted once, on the shelf of ${esc(P.items[rep].b)} (${esc(P.items[rep].cab)}/${esc(P.items[rep].dr || '—')}).` : ''}
      ${esc(p.cab.id)} is #${p.room.accessRank}/${nCab()} by access time (${fx(p.room.accessSec)} s round trip: ${fx(p.room.walkM)} m walk, ${p.room.moves} carriage move${p.room.moves === 1 ? '' : 's'}, ${fx(p.room.pickSec)} s picking).
      ${p.shelf.noLevel ? 'The drawer code has no level number, so it is timed at the level nearest elbow height.' : `Level ${esc(p.shelf.physical)} of the existing cabinet (levels built from the floor, each opening fitting its tallest measured box): surface ${int(p.shelf.surfaceMm)} mm, opening ${int(p.shelf.clearMm)} mm, hand height ${fx(p.shelf.V)} cm${p.shelf.assist ? ' — needs a lift assist' : p.shelf.stair ? ' — reached from the step' : ''}.`}`;
  }
  if (P.measured) {
    const u = P.measured.byItem[i];
    if (u.blocked) return `Not placed (overflow): ${esc(u.blocked)}`;
    if (status === 'overflow' && P.matchedPack) return `Not placed (overflow): ${u.liftBlocked ? esc(u.liftBlocked) : `no shelf space was left in the room's ${nCab()} cabinets`} (box ${u.dims.map((v) => fx(v, 1)).join(' × ')} mm, ${fx(u.kg, 1)} kg).`;
    if (status === 'overflow') return P.rowTrial
      ? `Not placed (overflow): the greedy shortest-edge-out trial found no permitted row width/depth and cabinet height. ${esc(u.rowSource)}. Dimensions are ${u.dims.map((v) => fx(v, 1)).join(' × ')} mm, ${esc(u.source)}. This is not a proof of optimal packing.`
      : `Not placed (overflow): the conservative ${label(c)} box grid and allowed shelf profiles do not have enough slots. This box competes as one storage unit; its summed retrieval score is ${fx(P.f[u.rep], 2)}/yr.`;
    const p = placement(algo, i);
    return `Box ${esc(u.package?.packageCode ?? u.id)} shares one slot across ${u.members.length} barcode(s).
      ${esc(u.source)}; ${u.dims.map((v) => fx(v, 1)).join(' × ')} mm.
      ${algo === 'family' ? `Family ordering uses the representative barcode ${esc(P.items[u.rep].b)} and its family ${esc(P.fam[u.rep])}.` : algo === 'space' ? `Space-saving: retrieval scores are ignored; boxes are packed to leave the least empty shelf space, keeping the same case type and family ${esc(P.fam[u.rep])} together where that costs no space.` : 'Boxes are ranked by summed retrieval scores.'}
      Assigned to ${esc(p.cab.id)} / shelf ${p.shelf.level} / slot ${p.slot}; opening ${p.shelf.clearMm} mm.
      ${P.rowTrial ? `Row ${P.results[algo].position[i].row}; shortest facing edge ${fx(P.results[algo].position[i].widthMm, 1)} mm, depth ${fx(P.results[algo].position[i].depthMm, 1)} mm. ${esc(u.rowSource)}.` : ''}
      ${P.matchedPack ? `Weight ${fx(u.kg, 1)} kg (${esc(u.kgSource)}). ${matchedPositionText(P.results[algo].position[i])}` : ''}
      ${P.cfg.planning.volumeOnly ? '<b>Space-only proposal: weight, reach and lifting safety are not assessed.</b>' : p.shelf.assist ? '<b>Lift assistance required; this shelf fails the configured lifting check.</b>' : p.shelf.stair ? 'Reached from the configured step.' : 'Passes the configured class lifting model.'}
      ${u.estimated ? '<b>Estimated fit: verify dimensions before moving.</b>' : P.matchedPack ? 'Matched case dimensions fit the shelf footprint and opening.' : P.rowTrial ? 'Measured external dimensions satisfy row constraints.' : 'Measured dimensions fit the conservative class cell.'}
      ${u.nestingConflict ? '<b>Inner dimensions exceed assumed outer tray envelope; verify tray type and orientation before moving.</b>' : ''}`;
  }
  if (status === 'overflow') {
    const cut = cap.housed[c].length ? P.value[cap.housed[c][cap.housed[c].length - 1]] : null;
    return `Not placed (overflow). The ${algo === 'fitall' ? 'fit-all layout has' : 'lifting limits allow'} ${cap.shelves[c]} ${label(c)} shelves × ${P.cap[c]} items = ${int(cap.slots[c])} slots, and ${int(P.demand[c].length)} active ${label(c)} items compete for them. Items are housed by value = 1 + retrieval score; this item scores ${fx(P.value[i], 2)}, below the cut-off ${fx(cut, 2)}.`;
  }
  const p = placement(algo, i);
  const sh = p.shelf;
  const shelfTxt = `level ${sh.level} (surface ${sh.surfaceMm} mm, hand height ${fx(sh.V)} cm, lifting index ${sh.assist ? liFmt(sh.li) : liText(sh.li)}), slot ${p.slot}`;
  const stairTxt = sh.stair
    ? ` <b>This is a staircase shelf</b>: the floor-reachable ${label(c)} shelves (${int(cap.floorSlots[c])} slots) hold the more-retrieved items, so this item is reached from the ${fx(cfg.stair.stepCm, 0)} cm step and each retrieval takes ${fx(cfg.stair.penaltySec, 0)} s longer.`
    : sh.assist
      ? ` <b>This is a lift-assist shelf</b>: it fails the lifting rules (${esc(sh.reasons.join('; '))}), so it needs a second person or a lift aid${sh.fromStep ? ' from the step' : ''} and each retrieval takes ${fx(cfg.fitAll.assistSec, 0)} s longer. The ${int(cap.floorSlots[c] + cap.stairSlots[c])} safe ${label(c)} slots hold the more-retrieved items; this is one of the ${int(cap.assistHoused[c].length)} least-retrieved ones.`
      : '';
  if (algo === 'frequency' || algo === 'fitall') {
    const pre = algo === 'fitall' ? `Fit-all layout (every active item housed). ` : '';
    return `${pre}Rank #${p.rank} of ${int(cap.housed[c].length)} ${label(c)} items by retrieval score (${fx(P.f[i], 2)}/yr). Cabinets are filled in order of access time; ${p.cab.id} is #${p.room.accessRank}/${nCab()} (${fx(p.room.accessSec)} s round trip: ${fx(p.room.walkM)} m walk, ${p.room.moves} carriage move${p.room.moves === 1 ? '' : 's'}, ${fx(p.room.pickSec)} s picking). Inside the cabinet the hottest ${label(c)} group gets the safest shelf closest to elbow height (${fx(P.goldenCm)} cm) → ${shelfTxt}.${stairTxt}`;
  }
  const f = state.famInfo.get(P.fam[i]);
  return `Family <b>${esc(P.fam[i])}</b> (platform ${esc(f.platform)}, ${f.n} housed items, ${fx(f.heat)} retrievals/yr) is #${f.rank} of ${int(state.famInfo.size)} in family order (busier platforms first, then busier families). The ${label(c)} stream reached ${p.cab.id} at path step ${p.cab.why.step}/${nCab()}. Profile ${p.cab.profileCode} was picked there to keep the Large/Mid/Tiny streams within ${p.cab.why.spread} families of each other → ${shelfTxt}.${stairTxt}`;
}

/* ------------------------------------------------------------------ render */

function matchedPositionText(pos) {
  const blk = pos.blockers ? ` <b>${pos.blockers} blocking case${pos.blockers > 1 ? 's' : ''}</b> must be taken out and put back to reach it.` : '';
  if (pos.inTray) {
    return `Stored inside tray <b>T${pos.inTray.no} (${esc(pos.inTray.type)})</b>, layer ${pos.inTray.layer} (${fx(pos.inTray.zMm, 0)} mm above the tray floor),
      at ${fx(pos.inTray.xMm, 0)} mm across and ${fx(pos.inTray.yMm, 0)} mm back inside the tray; footprint ${fx(pos.widthMm, 0)} × ${fx(pos.depthMm, 0)} mm, ${fx(pos.heightMm, 0)} mm tall.
      The tray stands with its short side to the aisle and its long side along the cabinet depth.${blk}`;
  }
  return `Shelf position from the front-left corner: x ${fx(pos.xMm, 0)} mm, y ${fx(pos.yMm, 0)} mm into the depth;
    footprint ${fx(pos.widthMm, 0)} mm wide × ${fx(pos.depthMm, 0)} mm deep, ${fx(pos.heightMm, 0)} mm tall.
    ${pos.stack ? `In cylinder stack <b>S${pos.stack.no}</b>, case ${pos.stack.layer} of ${pos.stack.layers} from the bottom (${fx(pos.stack.zMm, 0)} mm above the shelf). ` : ''}
    ${pos.behind ? '<b>Stored behind another case</b> (remove the front case to reach it).' : 'Front access.'}${blk}`;
}

const m3 = (mm3) => `${fx(mm3 / 1e9, 2)} m³`;

function requiredSpaceKpi(s) {
  if (s.requiredAllMm3 == null) return '';
  return `<div class="kpi" title="Combined case volume of all active hardware units with matched, valid dimensions; overflow is included, unmatched units are excluded"><b>${fx(s.requiredAllMm3 / 1e9, 2)} m³</b><span>required space · combined hardware</span></div>`;
}

/** Storage-volume KPIs for matched-case packing. */
function spaceKpis(s) {
  return `${requiredSpaceKpi(s)}
    <div class="kpi" title="Shelf space allocated (gaps included) compared with available cabinet volume"><b>${fx(s.usedMm3 / 1e9, 2)} / ${fx(s.availableMm3 / 1e9, 2)} m³</b><span>used / available · ${pct(s.usedMm3 / s.availableMm3, 1)}</span></div>
    <div class="kpi" title="Combined box volume compared with shelf space used; gaps count as used"><b>${fx(s.filledMm3 / 1e9, 2)} / ${fx(s.usedMm3 / 1e9, 2)} m³</b><span>boxes / used · ${pct(s.usedMm3 ? s.filledMm3 / s.usedMm3 : 0, 1)}</span></div>
    <div class="kpi" title="Unfilled allocated shelf volume compared with combined box volume"><b>${fx((s.usedMm3 - s.filledMm3) / 1e9, 2)} / ${fx(s.filledMm3 / 1e9, 2)} m³</b><span>wasted / boxes · ${pct(s.filledMm3 ? (s.usedMm3 - s.filledMm3) / s.filledMm3 : 0, 1)}</span></div>`;
}

function render() {
  if (!state.P) return;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  const fn = { floor: renderFloor, analysis: renderAnalysis, spare: renderSpare, algorithms: renderAlgorithmTabs, find: renderFind, retrievals: renderRetrievals, hardware: renderHardwareList, cases: renderCases }[state.tab];
  const planStatus = state.caseWarning && state.P.measured && !['hardware', 'cases'].includes(state.tab) ? `<p class="warn">${esc(state.caseWarning)}</p>` : '';
  $('#main').innerHTML = `${fn()}${planStatus}`;
  if (state.tab === 'find') {
    const inp = $('#q');
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
  if (state.tab === 'hardware' && state.hardwareSearchFocus) {
    const inp = $('#hardwareQuery');
    inp.focus();
    inp.setSelectionRange(state.hardwareSearchFocus.start, state.hardwareSearchFocus.end);
    state.hardwareSearchFocus = null;
  }
  if (state.tab === 'cases' && state.caseSearchFocus) {
    const inp = $('#caseQuery');
    inp.focus();
    inp.setSelectionRange(state.caseSearchFocus.start, state.caseSearchFocus.end);
    state.caseSearchFocus = null;
  }
  if (state.tab === 'retrievals' && state.retrievalSearchFocus) {
    const inp = $('#retrievalQuery');
    inp.focus();
    inp.setSelectionRange(state.retrievalSearchFocus.start, state.retrievalSearchFocus.end);
    state.retrievalSearchFocus = null;
  }
}

function renderAlgorithmTabs() {
  const sections = [
    ['classes', '1 · Size classes', renderClasses],
    ['lifting', '2 · Lifting & shelves', renderLifting],
    ['capacity', '3 · Capacity', renderCapacity],
    ['algorithms', '4 · Algorithms', renderAlgorithms],
    ['cases', '5 · Case categorization', renderCaseMethod],
    ...(state.P.measured?.occupancy && !state.P.rowTrial ? [['volume', '6 · Volume & occupancy', renderVolumeEvidence]] : []),
    ...(state.packedAnalysis ? [['packed', '7 · Current HWC packed shelves', renderPackedShelves]] : []),
  ];
  const section = sections.find(([key]) => key === state.algorithmTab) ?? sections[0];
  state.algorithmTab = section[0];
  return `<nav class="tabs algorithm-subtabs" aria-label="Algorithm sections">
    ${sections.map(([key, title]) => `<button data-algorithm-tab="${key}" class="${key === state.algorithmTab ? 'active' : ''}" aria-pressed="${key === state.algorithmTab}">${esc(title)}</button>`).join('')}
  </nav>
  <section aria-label="${esc(section[1])}">${section[2]()}</section>`;
}

function caseNotice() {
  return `${state.caseWarning ? `<p class="warn">${esc(state.caseWarning)}</p>` : ''}
    <div class="case-refresh-bar"><span class="muted">${state.caseData ? `Case snapshot: ${esc(new Date(state.caseData.generatedAt).toLocaleString())}.` : 'No case snapshot loaded.'}
    Inventory/retrieval snapshot: ${esc(new Date(state.ds.generatedAt).toLocaleString())}.</span>
    <button class="primary" data-refresh-cases>Refresh case data</button></div>`;
}

function renderCaseMethod() {
  const P = state.P;
  if (P.measured) return `<div class="card"><h2>Catalog case classes</h2>
    <p>Catalog classes match WS Hardware Map, checked in this order: <b>Tray box</b> (Mike, Slimjim, Cargo; other cases go inside), <b>D class</b> (D-series names), <b>Small</b> (height up to 100 mm, the former H1–H2, flat cylinders included), <b>Cylindrical</b> (cylinders thicker than 100 mm), then <b>H3, H4, …</b> in 50 mm bands. Missing or invalid heights are unclassified. Base dimensions do not affect the label. These catalog labels do not determine the planning class, placement or lifting rules below.</p></div>${renderMeasuredClasses()}`;
  return `<div class="card"><h2>Case categorization and measured-size evidence</h2>
    ${caseNotice()}
    <p class="warn">Analysis only: these measurements and estimates do not change the current size classes, shelf profiles, lifting weights, capacities or cabinet placements.</p>
    <h3>1. Dimensions and case categories</h3>
    <p>Use recorded millimetres, not dimensions inferred from item counts. Rectangles use A × B as the base and C as height.
    Cylinders use diameter × diameter as a conservative bounding footprint and C as height. Only rotate the base 90°; do not tip or stack cases.</p>
    <p>Catalog classes match WS Hardware Map, checked in this order: <b>Tray box</b> (Mike, Slimjim, Cargo; other cases go inside), <b>D class</b> (D-series names), <b>Small</b> (height up to 100 mm, the former H1–H2, flat cylinders included), <b>Cylindrical</b> (cylinders thicker than 100 mm), then <b>H3, H4, …</b> in 50 mm bands. Missing or invalid heights are unclassified. Base dimensions do not affect this label. Height categories are descriptive and do not determine the planning class or placement.</p>
    <p>For this project's ${fx(P.cfg.cabinet.widthMm, 0)} × ${fx(P.cfg.cabinet.depthMm, 0)} mm shelf, ideal grid count =
    max(floor(width / A) × floor(depth / B), floor(width / B) × floor(depth / A)).
    Fewer than ${P.cfg.classify.largeBelow} cases → Large; ${P.cfg.classify.largeBelow} to ${P.classification.tinyFrom - 1} → Mid-size;
    ${P.classification.tinyFrom} or more → Tiny. These reuse the current density boundaries so measured and density-based categories can be compared.</p>
    <p>Invalid dimensions stay uncategorized. A zero grid count or excessive upright height is marked not fitting.
    A category does not guarantee its configured shelf opening is tall enough; that check is reported separately.
    This is a uniform grid estimate for one case type, not mixed-case packing or verified capacity. It excludes handling gaps, load limits and trays.</p>
    <h3>2. Barcode links and shared boxes</h3>
    <p>Match barcodes case-insensitively. Prefer complete recorded package dimensions; use linked case dimensions only when all package dimensions are absent.
    Partially recorded or invalid package dimensions stay unknown. A case's actual cylinder volume differs from its rectangular storage envelope.</p>
    <p>A package containing several barcodes occupies one box, not one box per barcode. The equivalent storage share is
    package bounding-envelope litres ÷ all package members (including members outside this project). It is not the hardware's physical volume or dimensions.</p>
    <h3>3. Estimates for unmatched hardware</h3>
    <p>Use the median measured equivalent share from the same hardware type + tester; otherwise the same type; otherwise the same existing shelf-density class.
    Each group needs at least 3 independent measured packages from this project's scope. A package votes once per group, even when several of its members match.
    Show sample count and observed range; the range is not a confidence interval. With too few samples, leave the estimate unknown rather than inventing dimensions.</p>
    <h3>4. Shelf evidence and incomplete coverage</h3>
    <p>Show all scoped hardware, regardless of inventory status, because excluded hardware may still occupy space.
    Use a package's tray location when present; otherwise its recorded member locations. Count each located measured package once per shelf.
    Packages with conflicting or missing shelf locations are not included in shelf volume totals. Unmatched hardware is not treated as zero volume.
    These totals describe the measured subset only; they do not prove free space or shelf capacity. Extra matches will improve evidence after refreshing case data.</p>
    <button data-show-cases>View hardware case data</button>
  </div>`;
}

function renderCases() {
  const A = state.caseAnalysis;
  const q = state.caseQuery.trim().toLowerCase();
  const matches = (values) => !q || values.some((v) => String(v ?? '').toLowerCase().includes(q));
  const dims = (d) => d ? `${d.map((v) => fx(v, 0)).join(' × ')} mm` : 'Unknown';
  const volume = (v) => v == null ? 'Unknown' : `${fx(v, 2)} L`;
  let head = '', rows = [];
  if (A && state.casesTab === 'catalog') {
    head = '<th>Case code / name</th><th>Shape</th><th>Base A × B × height C</th><th>Case volume</th><th>Storage envelope</th><th>Ideal cases / shelf</th><th>Case category</th><th>Planning class</th><th>Fit check</th><th>Project boxes</th><th>Photo</th>';
    const env = (c) => c.dims ? c.dims.reduce((a, b) => a * b, 1) : Infinity;
    const catRank = (c) => heightCategoryRank(caseHeightCategory(c));
    const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
    const sorters = {
      name: byName,
      code: (a, b) => String(a.boxCode).localeCompare(String(b.boxCode), undefined, { numeric: true }) || byName(a, b),
      category: (a, b) => catRank(a) - catRank(b) || env(a) - env(b) || byName(a, b),
      envAsc: (a, b) => env(a) - env(b) || byName(a, b),
      envDesc: (a, b) => (env(a) === Infinity) - (env(b) === Infinity) || env(b) - env(a) || byName(a, b),
      shape: (a, b) => String(a.shape).localeCompare(String(b.shape)) || env(a) - env(b) || byName(a, b),
      boxes: (a, b) => b.projectPackages - a.projectPackages || byName(a, b),
    };
    rows = A.cases.filter((c) => matches([c.boxCode, c.name, c.shape, c.cls, heightCategoryLabel(caseHeightCategory(c))]))
      .sort(sorters[state.caseSort] ?? sorters.name).map((c) => `<tr>
      <td>${esc(c.boxCode)} · ${esc(c.name)}</td><td>${esc(c.shape)}</td><td>${dims(c.dims)}</td>
      <td>${volume(c.dims ? (c.shape === 'cylinder' ? Math.PI / 4 : 1) * c.dims.reduce((a, b) => a * b, 1) / 1e6 : null)}</td>
      <td>${volume(c.dims ? c.dims.reduce((a, b) => a * b, 1) / 1e6 : null)}</td>
      <td>${c.grid ?? 'Unknown'}</td><td>${esc(heightCategoryLabel(caseHeightCategory(c)))}</td><td>${c.cls ? pill(c.cls) : 'Uncategorized'}</td><td>${esc(c.reason)}</td>
      <td>${int(c.projectPackages)}</td><td>${c.photoUrl ? 'Available in WS Hardware Map' : '<span class="pill danger">Missing photo</span>'}</td></tr>`);
  } else if (A && state.casesTab === 'packages') {
    head = '<th>Package</th><th>Case</th><th>Project barcodes</th><th>All members</th><th>Dimensions</th><th>Envelope</th><th>Equivalent share / barcode</th><th>Evidence</th><th>Recorded weight</th><th>Current shelf</th>';
    rows = A.packages.filter((p) => matches([p.packageCode, p.case?.boxCode, p.case?.name, ...p.matched.map((it) => it.b)])).map((p) => `<tr>
      <td>${esc(p.packageCode ?? p.id)}</td><td>${esc(p.case ? `${p.case.boxCode} · ${p.case.name}` : p.caseId == null ? 'No linked case' : 'Linked case missing')}</td>
      <td>${p.matched.map((it) => `<button class="hardware-item-link" data-find="${esc(it.b)}">${esc(it.b)}</button>`).join(', ')}</td>
      <td>${p.members.length}</td><td>${dims(p.dims)}</td><td>${volume(p.litres)}</td><td>${volume(p.share)}</td><td>${esc(p.evidence)}</td>
      <td>${p.weightKg == null ? 'Unknown' : `${fx(p.weightKg, 2)} kg (whole package)`}</td>
      <td>${p.location?.cab && p.location?.dr ? `${esc(p.location.cab)} / ${esc(p.location.dr)}${p.tray ? ` (tray ${esc(p.tray.code)})` : ''}` : 'Conflicting / missing locations'}</td></tr>`);
  } else if (A) {
    head = '<th>Current cabinet</th><th>Shelf</th><th>Hardware records</th><th>Package linked</th><th>Located + measured records</th><th>Unique measured boxes</th><th>Measured subset envelope</th><th>Measurement coverage</th>';
    rows = A.shelves.filter((s) => matches([s.cab, s.dr])).map((s) => `<tr><td>${esc(s.cab)}</td><td>${esc(s.dr)}</td>
      <td>${int(s.total)}</td><td>${int(s.linked)}</td><td>${int(s.measured)}</td><td>${int(s.packages.size)}</td>
      <td>${s.packages.size ? volume(s.litres) : 'Unknown'}</td><td>${pct(s.measured / s.total)} — ${s.total - s.measured} without located measurements</td></tr>`);
  }
  const pages = Math.max(1, Math.ceil(rows.length / 100));
  const page = Math.min(state.casePage, pages);
  return `<div class="card"><h2>Hardware cases</h2>${caseNotice()}
    ${A ? '' : '<p class="warn">No case data available.</p>'}
    <nav class="tabs algorithm-subtabs" aria-label="Hardware case views">${[['catalog', 'Case types'], ['packages', 'Linked boxes'], ['shelves', 'Shelf evidence']].map(([key, title]) =>
      `<button data-case-tab="${key}" class="${state.casesTab === key ? 'active' : ''}">${title}</button>`).join('')}</nav>
    <div class="hardware-list-controls"><label>Search case data <input id="caseQuery" value="${esc(state.caseQuery)}" placeholder="Case code/name, barcode or current shelf"></label>
      ${state.casesTab === 'catalog' ? `<label>Sort by <select id="caseSort">${[['name', 'Case name (A → Z)'], ['code', 'Case code'], ['category', 'Case class (Small, H3, …, Cylindrical, D, Tray)'], ['envAsc', 'Storage envelope (smallest → biggest)'], ['envDesc', 'Storage envelope (biggest → smallest)'], ['shape', 'Shape'], ['boxes', 'Project boxes (most first)']]
        .map(([k, t]) => `<option value="${k}"${state.caseSort === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
      ${A ? `<span>${int(rows.length)} rows</span>` : ''}</div>
    ${A ? `<div class="hardware-list-scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows.slice((page - 1) * 100, page * 100).join('') || '<tr><td>No matching case data.</td></tr>'}</tbody></table></div>
      <div class="hardware-list-pagination"><span>Page ${page} of ${pages}</span>
      <button data-case-page="${page - 1}"${page === 1 ? ' disabled' : ''}>Previous</button>
      <button data-case-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next</button></div>` : ''}
  </div>`;
}

function renderHardwareList() {
  const P = state.P;
  const q = state.hardwareQuery.trim().toLowerCase();
  const filter = state.hardwareCabinet;
  const rows = P.items.flatMap((it) => {
    const p = placement(state.algo, it.i);
    const status = p ? 'housed' : statusOf(state.algo, it.i);
    if (filter === 'overflow' || filter === 'excluded') {
      if (status !== filter) return [];
    } else if (filter && p?.cab.id !== filter) return [];
    if (q && ![it.b, it.name, it.type, it.system, P.fam[it.i], it.cab, it.dr, it.slot, p?.cab.id]
      .some((value) => String(value ?? '').toLowerCase().includes(q))) return [];
    return [{ it, p, status }];
  });
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(state.hardwarePage, pages);
  const current = rows.slice((page - 1) * pageSize, page * pageSize);
  const cabinets = [...P.room.cabinets].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return `<div class="card">
    <h2>Hardware to store in this project</h2>
    ${state.caseWarning ? `<p class="warn">${esc(state.caseWarning)}</p>` : ''}
    <div class="hardware-list-controls">
      <div>${algoList().map(([key, title]) => `<button data-algo="${key}" class="${state.algo === key ? 'primary' : ''}">${esc(title)}</button>`).join(' ')}</div>
      <label>Planned cabinet <select id="hardwareCabinet">
        <option value="">All cabinets and statuses</option>
        <option value="overflow"${filter === 'overflow' ? ' selected' : ''}>Unassigned / overflow</option>
        <option value="excluded"${filter === 'excluded' ? ' selected' : ''}>${P.matchedPack ? 'Not matched / excluded' : 'Excluded by parameters'}</option>
        ${cabinets.map((cab) => `<option value="${esc(cab.id)}"${filter === cab.id ? ' selected' : ''}>${esc(cab.id)}</option>`).join('')}
      </select></label>
      <label>Search hardware <input id="hardwareQuery" value="${esc(state.hardwareQuery)}" placeholder="Barcode, name, type, tester, family or location"></label>
      <label class="chk"><input type="checkbox" id="hardwareEvidence"${state.hardwareEvidence ? ' checked' : ''}> Show size evidence</label>
      <span>${int(rows.length)} of ${int(P.items.length)} project records</span>
    </div>
    <div class="hardware-list-scroll"><table class="hardware-list-table"><thead><tr>
      <th>Barcode</th><th>Hardware name</th><th>Type</th><th>Tester / system</th><th>Family</th><th>Size</th><th>Inventory status</th><th>Old cabinet / level / slot</th><th>Planned cabinet</th><th>Planned shelf</th><th>Planned slot</th><th>Placement status</th><th>Equivalent storage share</th>${state.hardwareEvidence ? '<th>Size evidence</th>' : ''}
    </tr></thead><tbody>${current.length ? current.map(({ it, p, status }) => {
      const e = state.caseAnalysis?.estimates[it.i];
      return `<tr>
      <td><button class="hardware-item-link" data-find="${esc(it.b)}">${esc(it.b)}</button></td><td>${esc(it.name)}</td><td>${esc(it.type)}</td><td>${esc(it.system)}</td><td>${esc(P.fam[it.i])}</td><td>${pill(P.cls[it.i])}</td><td>${esc(it.status)}</td>
      <td>${[it.cab, it.dr, it.slot].map((value) => esc(value || '—')).join(' / ')}</td>
      <td>${p ? `<button class="hardware-item-link" data-cab="${p.cab.idx}" data-algo-go="${state.algo}">${esc(p.cab.id)}</button>` : '—'}</td>
      <td>${p ? `${esc(p.shelf.level)}${P.rowTrial ? ` / row ${P.results[state.algo].position[it.i].row}` : ''}` : '—'}</td><td>${p ? esc(p.slot) : '—'}</td>
      <td>${p ? 'Assigned' : status === 'overflow' ? '<span class="pill danger">Unassigned / overflow</span>' : P.matchedPack && !P.measured.byItem[it.i].matched ? '<span class="pill grey">Not matched (size unknown)</span>' : '<span class="pill grey">Excluded by parameters</span>'}</td>
      <td>${e?.share != null ? `${fx(e.share, 2)} L / barcode${e.estimated ? ' (estimate)' : ''}` : 'Unknown'}</td>
      ${state.hardwareEvidence ? `<td>${P.measured ? classReason(it.i) : `${esc(e?.source ?? 'Case data unavailable')}${e?.estimated && e.samples ? `<br>${e.samples} boxes; observed range ${fx(e.min, 2)}–${fx(e.max, 2)} L` : ''}`}</td>` : ''}
    </tr>`;
    }).join('') : `<tr><td colspan="${state.hardwareEvidence ? 14 : 13}">No hardware matches these filters.</td></tr>`}</tbody></table></div>
    <div class="hardware-list-pagination"><span>Page ${page} of ${pages}</span>
      <button data-hardware-page="${page - 1}"${page === 1 ? ' disabled' : ''}>Previous</button>
      <button data-hardware-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next</button>
    </div>
  </div>`;
}

function renderRetrievals() {
  const P = state.P;
  const query = state.retrievalQuery.trim().toLowerCase();
  const scoreOf = (item) => P.itemF[item.i] ?? P.f[item.i] ?? 0;
  const sortValue = (item) => state.retrievalSort === 'score' ? scoreOf(item) : item.r[state.retrievalSort] ?? -1;
  const matches = (item) => {
    const linkedCase = caseOf(item.i);
    return !query || [item.b, item.name, item.type, item.system, item.cab, item.dr, item.status, linkedCase?.name, linkedCase?.boxCode]
      .some((value) => String(value ?? '').toLowerCase().includes(query));
  };
  const rows = P.items.filter(matches).sort((a, b) => sortValue(b) - sortValue(a) || a.b.localeCompare(b.b, undefined, { numeric: true }));
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(state.retrievalPage, pages);
  const current = rows.slice((page - 1) * pageSize, page * pageSize);
  const count = (value) => value == null ? '—' : int(value);
  const windowLabel = WINDOWS[P.cfg.frequency.window]?.label ?? P.cfg.frequency.window;
  return `<div class="card">
    <h2>Retrievals used by this plan</h2>
    <div class="hardware-list-controls">
      <label>Search records <input id="retrievalQuery" value="${esc(state.retrievalQuery)}" placeholder="Barcode, name, type, tester or source location"></label>
      <label>Sort by <select id="retrievalSort">${[['score', 'Calculated score'], ['m', 'Last month'], ['y', 'Last year'], ['y3', 'Last 3 years'], ['y5', 'Last 5 years'], ['all', 'All time']]
        .map(([key, title]) => `<option value="${key}"${state.retrievalSort === key ? ' selected' : ''}>${title}</option>`).join('')}</select></label>
      <span>${int(rows.length)} of ${int(P.items.length)} project records</span>
    </div>
    <div class="hardware-list-scroll"><table><thead><tr>
      <th>Barcode</th><th>Hardware name</th><th>Case type</th><th>Type</th><th>Tester / system</th><th>Source cabinet / level</th><th>Status</th>
      <th class="num">Last month</th><th class="num">Last year</th><th class="num">3 years</th><th class="num">5 years</th><th class="num">All time</th>
      <th class="num">Barcode score</th><th class="num">Storage-unit score</th>
    </tr></thead><tbody>${current.length ? current.map((item) => {
      const unit = P.measured?.byItem[item.i];
      const unitScore = unit ? P.f[unit.rep] : P.f[item.i];
      const linkedCase = caseOf(item.i);
      return `<tr><td><button class="hardware-item-link" data-find="${esc(item.b)}">${esc(item.b)}</button></td>
        <td>${esc(item.name)}</td><td>${linkedCase ? `${esc(linkedCase.name)}${linkedCase.boxCode ? ` (${esc(linkedCase.boxCode)})` : ''}` : '—'}</td>
        <td>${esc(item.type)}</td><td>${esc(item.system)}</td>
        <td>${esc(item.cab)} / ${esc(item.dr || '—')}</td><td>${esc(item.status)}</td>
        <td class="num">${count(item.r.m)}</td><td class="num">${count(item.r.y)}</td><td class="num">${count(item.r.y3)}</td>
        <td class="num">${count(item.r.y5)}</td><td class="num">${count(item.r.all)}</td>
        <td class="num">${fx(scoreOf(item), 2)}</td><td class="num">${fx(unitScore, 2)}</td></tr>`;
    }).join('') : '<tr><td colspan="14">No retrieval records match this search.</td></tr>'}</tbody></table></div>
    <div class="hardware-list-pagination"><span>Page ${page} of ${pages}</span>
      <button data-retrieval-page="${page - 1}"${page === 1 ? ' disabled' : ''}>Previous</button>
      <button data-retrieval-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next</button>
    </div>
  </div>`;
}

/* ---- analysis */

/** Horizontal grouped bar chart (SVG). groups: [{ label, values: [number|null] }], series: [{ label, color }]. */
function barChart({ title, groups, series, fmt = (v) => fx(v), note = '' }) {
  const rowH = 16, gap = 10, labelW = 190, chartW = 360, pad = 8;
  const max = Math.max(1e-9, ...groups.flatMap((g) => g.values.filter((v) => v != null)));
  const groupH = series.length * rowH + gap;
  const h = groups.length * groupH + pad * 2;
  const bars = groups.map((g, gi) => {
    const y0 = pad + gi * groupH;
    return `<text x="${labelW - 8}" y="${y0 + (series.length * rowH) / 2 + 4}" font-size="11" text-anchor="end" fill="#0f172a">${esc(g.label)}</text>` +
      g.values.map((v, si) => {
        const y = y0 + si * rowH, w = v == null ? 0 : Math.max(1, (v / max) * chartW);
        return `<g><title>${esc(`${g.label} · ${series[si].label}: ${v == null ? 'n/a' : fmt(v)}`)}</title>
          <rect x="${labelW}" y="${y + 2}" width="${w}" height="${rowH - 4}" fill="${series[si].color}" rx="2"/>
          <text x="${labelW + w + 4}" y="${y + rowH - 4}" font-size="10" fill="#334155">${v == null ? 'n/a' : esc(fmt(v))}</text></g>`;
      }).join('');
  }).join('');
  return `<div class="chart"><h4 style="margin:6px 0 2px">${esc(title)}</h4>
    <svg viewBox="0 0 ${labelW + chartW + 90} ${h}" width="100%" style="max-width:680px" role="img" aria-label="${esc(title)}">${bars}</svg>
    ${series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div>` : ''}
    ${note ? `<p class="muted" style="margin:2px 0 0">${note}</p>` : ''}</div>`;
}

const SERIES = ['#2563eb', '#c2410c', '#059669', '#7c3aed'];

function analysisIndicators(P, algo) {
  const R = P.results[algo];
  const excluded = new Set(P.cfg.statusExclude.map((s) => s.toUpperCase()));
  const eligible = P.measured ? P.measured.eligible : (it) => !excluded.has(it.status.toUpperCase());
  return { h: handlingIndicators(P, algo), m: R.metrics, coverage: assignmentCoverage(P.items, R.loc, eligible),
    overflow: Object.values((R.capacity ?? P.capacity).overflow).reduce((s, a) => s + a.length, 0) };
}

function renderAnalysis() {
  const P = state.P, algo = state.algo;
  const { h, m, coverage, overflow } = analysisIndicators(P, algo);
  const algos = algoList();
  const all = algos.map(([k, t]) => ({ k, t, ...analysisIndicators(P, k) }));
  const title = algos.find(([k]) => k === algo)?.[1] ?? algo;
  const d = h.difficulties;
  const prm = h.params;
  const stackMode = P.matchedPack && P.cfg.planning.cylinderStack;
  return `<div class="card">
    <div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0 12px 0 0">Analysis</h2>
      <div class="seg">${algos.map(([k, t]) => `<button data-algo="${k}" class="${algo === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>

    <h3>1 · Cases stored and shelf space occupied</h3>
    <div class="kpis">
      <div class="kpi"><b>${int(h.casesStored)}</b><span>cases (storage units) stored</span></div>
      ${placedKpi(P, algo, coverage)}
      <div class="kpi"><b>${int(h.cabinetsUsed)} / ${nCab()}</b><span>cabinets used</span></div>
      <div class="kpi"><b>${int(h.shelvesUsed)}</b><span>shelves used${h.shelvesTotal !== h.shelvesUsed ? ` of ${int(h.shelvesTotal)} planned` : ''}</span></div>
      ${h.floorAreaFilled != null ? `<div class="kpi" title="Case footprints divided by the floor area of the shelves in use"><b>${pct(h.floorAreaFilled, 1)}</b><span>of used shelf floor area covered by cases</span></div>` : ''}
      ${h.slotsFilled != null ? `<div class="kpi" title="Housed items divided by the slots of all planned shelves. Slots belong to one size class, so free slots of one class cannot take overflow of another."><b>${pct(h.slotsFilled, 1)}</b><span>of planned shelf slots filled (all size classes)</span></div>` : ''}
      <div class="kpi"><b>${int(overflow)}</b><span>${algo === 'asis' ? 'storage units recorded outside this room’s cabinets' : `overflow ${P.measured ? 'storage units' : 'items'}`}</span></div>
      ${h.space ? spaceKpis(h.space) : ''}
    </div>

    <h3>2 · Retrieval and return time</h3>
    <div class="kpis">
      <div class="kpi"><b>${fx(h.retrievalSec)} s</b><span>per retrieval (retrieval-weighted)</span></div>
      <div class="kpi"><b>${fx(h.returnSec)} s</b><span>per return (retrieval-weighted)</span></div>
      <div class="kpi"><b>${int(h.retrievalHoursPerYear)} + ${int(h.returnHoursPerYear)} h</b><span>retrieval + return per year = ${int(h.totalHoursPerYear)} h</span></div>
      <div class="kpi"><b>${fx(h.retrievalsPerYear, 0)}</b><span>retrievals per year (score)</span></div>
      ${h.blockersModeled ? `<div class="kpi"><b>${fx(h.blockerHoursPerYear, 1)} h</b><span>of it moving blocking cases</span></div>` : ''}
    </div>
    ${barChart({ title: 'Share of retrievals by retrieval time', series: [{ label: 'retrievals', color: SERIES[0] }],
      groups: h.timeHist.map((b, k) => ({ label: k === 0 ? `≤ ${b.max} s` : Number.isFinite(b.max) ? `${TIME_BANDS[k - 1]}–${b.max} s` : `> ${TIME_BANDS[k - 1]} s`, values: [h.retrievalsPerYear ? b.retrievals / h.retrievalsPerYear : 0] })),
      fmt: (v) => pct(v, 1) })}

    <h3>3 · Blocking cases moved</h3>
    ${h.blockersModeled ? `<div class="kpis">
      <div class="kpi"><b>${int(h.blockerMovesPerYear)}</b><span>blocking cases moved per year (retrieval + return)</span></div>
      <div class="kpi"><b>${fx(h.meanBlockersPerRetrieval, 2)}</b><span>blocking cases per retrieval (mean)</span></div>
      <div class="kpi"><b>${int(h.casesBlocked)}</b><span>cases with something above / in front</span></div>
      <div class="kpi"><b>${pct(h.blockedRetrievalShare, 1)}</b><span>of retrievals need a case moved</span></div>
      <div class="kpi"><b>${int(h.maxBlockers)}</b><span>most cases moved for one retrieval</span></div>
    </div>
    ${barChart({ title: 'Cases and retrievals by number of blocking cases', series: [{ label: 'cases', color: SERIES[0] }, { label: 'retrievals / yr', color: SERIES[1] }],
      groups: h.blockerHist.map((b) => ({ label: `${b.label} blocking`, values: [b.cases, b.retrievals] })), fmt: (v) => fx(v, 0) })}`
      : '<p class="muted">Not modeled for this planning mode.</p>'}

    <h3>4 · Handling difficulties, case condition and operator feedback</h3>
    <table><thead><tr><th>Modeled handling situation</th><th class="num">Cases</th></tr></thead><tbody>
      <tr><td>🪜 On staircase shelves (above normal reach)</td><td class="num">${int(d.stair)}</td></tr>
      <tr><td>🤝 Need a lift assist (fails reach or NIOSH lifting)</td><td class="num">${int(d.assist)}</td></tr>
      <tr><td>Stored behind another case (multi-row shelf)</td><td class="num">${int(d.rearRow)}</td></tr>
      <tr><td>Underneath other cases in a cylinder stack</td><td class="num">${int(d.stackedUnder)}</td></tr>
      <tr><td>Under a higher layer inside a tray box</td><td class="num">${int(d.trayUnder)}</td></tr>
    </tbody></table>
    ${observationSection()}

    <h3>5 · Other KPIs</h3>
    <div class="kpis">
      <div class="kpi"><b>${fx(m.weightedSec)} s</b><span>access time without blocking cases</span></div>
      <div class="kpi"><b>${int(m.operatorHoursPerYear)} h</b><span>retrieval walking + handling / yr (no returns)</span></div>
      <div class="kpi"><b>${fx(m.meanCabinetsPerFamily, 2)}</b><span>cabinets per family</span></div>
      <div class="kpi"><b>${pct(m.pctFamiliesOneCabinet)}</b><span>families in one cabinet</span></div>
      <div class="kpi"><b>${pct(m.pctFamiliesOneFace)}</b><span>families on one face</span></div>
      <div class="kpi"><b>${pct(m.pctItemsWithFamilyCore)}</b><span>items with their family's main cabinet</span></div>
      <div class="kpi"><b>${pct(m.stairShareOfRetrievals, 1)}</b><span>of retrievals from staircase shelves</span></div>
      <div class="kpi"><b>${pct(m.assistShareOfRetrievals, 2)}</b><span>of retrievals need a lift assist</span></div>
    </div>

    <h3>6 · Algorithm comparison</h3>
    <div class="hardware-list-scroll"><table><thead><tr><th>Algorithm</th><th class="num">Barcodes assigned</th><th class="num">Cases stored</th><th class="num">Overflow</th><th class="num">Cabinets</th><th class="num">Shelves</th>
      <th class="num">Retrieval s</th><th class="num">Return s</th><th class="num">Retrieval + return h/yr</th><th class="num">Blocking moves/yr</th><th class="num">Cabinets / family</th><th class="num">Families on one face</th></tr></thead><tbody>
      ${all.map((x) => `<tr${x.k === algo ? ' style="font-weight:600"' : ''}><td>${esc(x.t)}</td><td class="num">${int(x.coverage.assigned)}</td><td class="num">${int(x.h.casesStored)}</td><td class="num">${int(x.overflow)}</td>
        <td class="num">${int(x.h.cabinetsUsed)}</td><td class="num">${int(x.h.shelvesUsed)}</td><td class="num">${fx(x.h.retrievalSec)}</td><td class="num">${fx(x.h.returnSec)}</td><td class="num">${int(x.h.totalHoursPerYear)}</td>
        <td class="num">${x.h.blockersModeled ? int(x.h.blockerMovesPerYear) : 'n/a'}</td><td class="num">${fx(x.m.meanCabinetsPerFamily, 2)}</td><td class="num">${pct(x.m.pctFamiliesOneFace)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="grid2">
      ${barChart({ title: 'Retrieval and return time per access (s)', series: [{ label: 'retrieval', color: SERIES[0] }, { label: 'return', color: SERIES[1] }],
        groups: all.map((x) => ({ label: x.t, values: [x.h.retrievalSec, x.h.returnSec] })), fmt: (v) => `${fx(v)} s` })}
      ${barChart({ title: 'Operator hours per year', series: [{ label: 'retrieval', color: SERIES[0] }, { label: 'return', color: SERIES[1] }],
        groups: all.map((x) => ({ label: x.t, values: [x.h.retrievalHoursPerYear, x.h.returnHoursPerYear] })), fmt: (v) => `${fx(v, 0)} h` })}
      ${barChart({ title: 'Cases stored and overflow', series: [{ label: 'stored', color: SERIES[2] }, { label: 'overflow', color: SERIES[1] }],
        groups: all.map((x) => ({ label: x.t, values: [x.h.casesStored, x.overflow] })), fmt: (v) => int(v) })}
      ${barChart({ title: 'Cabinets and shelves used', series: [{ label: 'cabinets', color: SERIES[3] }, { label: 'shelves', color: SERIES[0] }],
        groups: all.map((x) => ({ label: x.t, values: [x.h.cabinetsUsed, x.h.shelvesUsed] })), fmt: (v) => int(v) })}
      ${barChart({ title: 'Blocking cases moved per year', series: [{ label: 'moves / yr', color: SERIES[1] }],
        groups: all.map((x) => ({ label: x.t, values: [x.h.blockersModeled ? x.h.blockerMovesPerYear : null] })), fmt: (v) => int(v), note: all.some((x) => !x.h.blockersModeled) ? 'n/a = not modeled for this planning mode.' : '' })}
    </div>

    <h3>7 · Compare with the other projects</h3>
    <select data-compare-with>${`<option value="">All projects</option>${(state.projectList ?? []).filter((p) => p.id !== state.project.id).map((p) => `<option value="${esc(p.id)}"${state.compareWith === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}`}</select>
    <button class="primary" data-compare-projects>${state.compare ? 'Recalculate comparison' : 'Compare'}</button>
    ${state.compare ? compareSection() : ''}
  </div>`;
}

const MODE_TITLE = { niosh: 'NIOSH applied', space: 'NIOSH ignored' };

function renderSpare() {
  const P = state.P;
  if (!P.matchedPack || !state.caseData) return `<div class="card"><h2>Spare capacity</h2><p class="muted">Available for matched-case packing projects.</p></div>`;
  state.spare ??= analyzeSpareCapacity(P, state.caseData);
  const S = state.spare;
  const titles = new Map(algoList().map(([k, , short]) => [k, short]));
  if (!S.policies.includes(state.spareAlgo)) state.spareAlgo = S.policies[0];
  const algo = state.spareAlgo;
  const mm = (d) => d.map((v) => Math.round(v)).join(' × ');
  const caseCell = ({ rep }) => `${esc(rep.name)} <span class="muted">${mm(rep.dims)} mm · ${fx(rep.kg, 1)} kg${rep.inTray ? ' · in tray' : ''}${rep.stack ? ' · stacked' : ''}</span>`;
  const n = (v) => (v ? int(v) : '<span class="muted">0</span>');
  const classLabel = (c) => `<span class="pill" style="background:#2563eb;color:#fff" title="${esc(c.label)}">${esc(c.code)}</span>`;
  const chart = (mode) => barChart({ title: MODE_TITLE[mode], series: S.policies.map((k, i) => ({ label: titles.get(k) ?? k, color: SERIES[i] })),
    groups: S.classes.map((c) => ({ label: c.code, values: S.policies.map((k) => c.results[k][mode].total) })), fmt: (v) => int(v) });
  return `<div class="card">
    <h2>Spare capacity</h2>
    <h3>New boxes that still fit</h3>
    <div class="hardware-list-scroll"><table class="spare-table"><thead>
      <tr><th rowspan="2">Class</th><th rowspan="2">Typical case</th>${S.policies.map((k) => `<th colspan="2" class="group">${esc(titles.get(k) ?? k)}</th>`).join('')}</tr>
      <tr>${S.policies.map(() => `<th class="num">NIOSH</th><th class="num">No NIOSH</th>`).join('')}</tr>
    </thead><tbody>
      ${S.classes.map((c) => `<tr><td>${classLabel(c)}</td><td>${caseCell(c)}</td>
        ${S.policies.map((k) => `<td class="num">${n(c.results[k].niosh.total)}</td><td class="num">${n(c.results[k].space.total)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div class="grid2">${chart('niosh')}${chart('space')}</div>

    <h3>Where they fit</h3>
    <div class="seg">${S.policies.map((k) => `<button data-spare-algo="${k}" class="${k === algo ? 'on' : ''}">${esc(titles.get(k) ?? k)}</button>`).join('')}</div>
    <div class="hardware-list-scroll"><table class="spare-table"><thead>
      <tr><th rowspan="2">Class</th><th rowspan="2" class="num">Stored now</th>${['niosh', 'space'].map((m) => `<th colspan="4" class="group">${MODE_TITLE[m]}</th>`).join('')}</tr>
      <tr>${['niosh', 'space'].map(() => '<th class="num">Shelf gaps</th><th class="num">New shelves</th><th class="num">Empty cabinets</th><th class="num">Total</th>').join('')}</tr>
    </thead><tbody>
      ${S.classes.map((c) => {
        const r = c.results[algo];
        return `<tr><td>${classLabel(c)}</td><td class="num">${int(r.stored)}</td>
          ${['niosh', 'space'].map((m) => `<td class="num">${n(r[m].gaps)}</td><td class="num">${n(r[m].newShelves)}</td><td class="num">${n(r[m].emptyCabinets)}</td><td class="num"><b>${n(r[m].total)}</b></td>`).join('')}</tr>`;
      }).join('')}
    </tbody></table></div>
    <p class="muted small">Each class counted on its own · ${int(S.emptyCabinets[algo])} empty cabinets</p>
  </div>`;
}

function compareSection() {
  const rows = state.compare;
  const ok = rows.filter((r) => !r.error);
  const label = (r) => `${r.name} · ${r.algoTitle}`;
  return `<div class="hardware-list-scroll" style="margin-top:8px"><table><thead><tr><th>Project</th><th>Algorithm</th><th class="num">Barcodes assigned</th><th class="num">Cases stored</th><th class="num">Overflow</th><th class="num">Cabinets</th>
    <th class="num">Shelf floor covered</th><th class="num">Space used / available (m³)</th><th class="num">Required space (m³)</th><th class="num">Boxes vs used space</th><th class="num">Wasted vs boxes</th>
    <th class="num">Retrieval s</th><th class="num">Return s</th><th class="num">Retrieval + return h/yr</th><th class="num">Step · lift assist (retrievals)</th><th class="num">Cabinets per family</th><th class="num">Blocking moves/yr</th></tr></thead><tbody>
    ${rows.map((r) => r.error ? `<tr><td>${esc(r.name)}</td><td colspan="16" class="muted">Could not be planned: ${esc(r.error)}</td></tr>`
      : `<tr${r.id === state.project.id ? ' style="font-weight:600"' : ''}><td><a class="link" href="project.html?id=${encodeURIComponent(r.id)}">${esc(r.name)}</a></td><td>${esc(r.algoTitle)}</td>
        <td class="num">${r.assigned == null ? '—' : int(r.assigned)}</td><td class="num">${int(r.casesStored)}</td><td class="num">${int(r.overflow)}</td><td class="num">${int(r.cabinetsUsed)}</td>
        <td class="num">${r.floorAreaFilled == null ? '—' : pct(r.floorAreaFilled, 1)}</td>
        <td class="num">${r.space ? `${fx(r.space.usedMm3 / 1e9, 1)} / ${fx(r.space.availableMm3 / 1e9, 1)} (${pct(r.space.usedVsAvailable, 0)})` : '—'}</td>
        <td class="num">${r.space?.requiredAllMm3 != null ? fx(r.space.requiredAllMm3 / 1e9, 1) : '—'}</td>
        <td class="num">${r.space ? pct(r.space.filledVsUsed, 1) : '—'}</td><td class="num">${r.space ? pct(r.space.wastedVsFilled, 0) : '—'}</td>
        <td class="num">${fx(r.retrievalSec)}</td><td class="num">${fx(r.returnSec)}</td><td class="num">${int(r.totalHoursPerYear)}</td>
        <td class="num">${r.heightAssessed ? `${pct(r.stairShare, 1)} · ${pct(r.assistShare, 1)}` : 'n/a'}</td><td class="num">${fx(r.cabinetsPerFamily, 2)}</td>
        <td class="num">${r.blockersModeled ? int(r.blockerMovesPerYear) : 'n/a'}</td></tr>`).join('')}
  </tbody></table></div>
  <div class="grid2">
    ${barChart({ title: 'Retrieval + return hours per year', series: [{ label: 'h / yr', color: SERIES[0] }], groups: ok.map((r) => ({ label: label(r), values: [r.totalHoursPerYear] })), fmt: (v) => `${fx(v, 0)} h` })}
    ${barChart({ title: 'Barcodes assigned', series: [{ label: 'barcodes', color: SERIES[2] }], groups: ok.map((r) => ({ label: label(r), values: [r.assigned] })), fmt: (v) => int(v) })}
    ${barChart({ title: 'Boxes vs used shelf space', series: [{ label: 'share', color: SERIES[1] }], groups: ok.map((r) => ({ label: label(r), values: [r.space ? r.space.filledVsUsed : null] })), fmt: (v) => pct(v, 1), note: 'n/a = no space model for this planning mode.' })}
    ${barChart({ title: 'Space used / available', series: [{ label: 'share', color: SERIES[3] }], groups: ok.map((r) => ({ label: label(r), values: [r.space ? r.space.usedVsAvailable : null] })), fmt: (v) => pct(v, 1), note: 'n/a = no space model for this planning mode.' })}
    ${barChart({ title: 'Cabinets used', series: [{ label: 'cabinets', color: SERIES[3] }], groups: ok.map((r) => ({ label: label(r), values: [r.cabinetsUsed] })), fmt: (v) => int(v) })}
    ${barChart({ title: 'Blocking cases moved per year', series: [{ label: 'moves', color: SERIES[1] }], groups: ok.map((r) => ({ label: label(r), values: [r.blockersModeled ? r.blockerMovesPerYear : null] })), fmt: (v) => int(v), note: 'n/a = not modeled (slot-based planning mode).' })}
  </div>
  <p class="muted">Calculated ${esc(new Date(state.compare.at).toLocaleString())}</p>`;
}

/** Barcodes placed, as a count (no share of the total). As stored now: the rest are recorded outside the room's cabinets. */
function placedKpi(P, algo, coverage) {
  const notPlaced = coverage.total - coverage.assigned;
  const set = P.standardSet ? `of the standard set of ${int(P.standardSet.count)} matched hardware` : 'active hardware barcodes';
  const rest = !notPlaced ? '' : algo === 'asis' ? ` · ${int(notPlaced)} recorded in cabinets that are not in this room` : ` · ${int(notPlaced)} not placed`;
  return `<div class="kpi" title="Hardware barcodes given a location in this plan. ${P.standardSet ? 'Every project with the standard comparison set plans the same hardware.' : ''}"><b>${int(coverage.assigned)}</b><span>${set} placed${rest}</span></div>`;
}

async function compareProjects() {
  busy('Recalculating every project for the comparison…');
  await yieldToBrowser();
  try {
    const list = await api('/api/projects');
    state.projectList = list;
    const rows = [];
    for (const meta of list.filter((m) => !state.compareWith || m.id === state.compareWith || m.id === state.project.id)) {
      busy(`Recalculating “${meta.name}”…`);
      await yieldToBrowser();
      try {
        const project = meta.id === state.project.id ? state.project : await api(`/api/projects/${encodeURIComponent(meta.id)}`);
        const P = meta.id === state.project.id ? state.P : runPlan(state.items, project, state.caseData);
        const titles = new Map(ALGOS.map(([k, t]) => [k, t]));
        for (const k of Object.keys(P.results)) {
          const { h, m, coverage, overflow } = analysisIndicators(P, k);
          const heightAssessed = k === 'asis' || !P.cfg.planning.volumeOnly;
          rows.push({ id: meta.id, name: meta.name, algoTitle: titles.get(k) ?? k, assigned: coverage.assigned, standardSet: P.standardSet?.count ?? null, overflow, ...h,
            heightAssessed, stairShare: m.stairShareOfRetrievals, assistShare: m.assistShareOfRetrievals, cabinetsPerFamily: m.meanCabinetsPerFamily });
        }
      } catch (err) {
        rows.push({ id: meta.id, name: meta.name, error: err.message });
      }
    }
    rows.at = Date.now();
    state.compare = rows;
  } finally {
    busy(null);
  }
  render();
}

const CONDITION_LABEL = { good: 'Good', minor: 'Minor wear / scuff', damaged: 'Damaged' };

function observationSection() {
  const P = state.P, obs = state.project.observations ?? [];
  const S = observationSummary(obs);
  const today = new Date().toISOString().slice(0, 10);
  const rows = obs.slice().reverse().map((o) => {
    const it = P.items.find((x) => x.b === o.barcode);
    const algo = P.results[o.algo] ? o.algo : state.algo;
    const t = it ? unitTimes(P, algo, it.i) : null;
    const vs = (meas, model, unit = ' s') => meas == null ? '—' : `${fx(meas, 0)}${unit}${model != null ? ` <span class="muted">(model ${fx(model, 0)}${unit})</span>` : ''}`;
    return `<tr><td>${esc(o.date)}</td><td>${esc(o.operator)}</td><td>${esc(algoList().find(([k]) => k === o.algo)?.[2] ?? o.algo)}</td>
      <td class="mono">${it ? `<button class="hardware-item-link" data-find="${esc(o.barcode)}">${esc(o.barcode)}</button>` : esc(o.barcode)}</td><td>${esc(o.cabinet)}</td>
      <td class="num">${vs(o.retrievalSec, t?.retrievalSec)}</td><td class="num">${vs(o.returnSec, t?.returnSec)}</td><td class="num">${vs(o.blockersMoved, t?.blockers, '')}</td>
      <td>${esc(CONDITION_LABEL[o.condition] ?? '—')}</td><td class="num">${o.difficulty ?? '—'}</td><td>${esc(o.notes)}</td>
      <td><button data-obs-del="${esc(o.id)}" title="Delete this observation">✕</button></td></tr>`;
  }).join('');
  return `<h4 style="margin:12px 0 4px">Pilot observation log (${int(S.n)})</h4>
    ${S.n ? `<div class="kpis">
      <div class="kpi"><b>${S.retrievalSec == null ? '—' : `${fx(S.retrievalSec)} s`}</b><span>measured retrieval time (mean)</span></div>
      <div class="kpi"><b>${S.returnSec == null ? '—' : `${fx(S.returnSec)} s`}</b><span>measured return time (mean)</span></div>
      <div class="kpi"><b>${S.blockersMoved == null ? '—' : fx(S.blockersMoved, 2)}</b><span>blocking cases moved per access (mean)</span></div>
      <div class="kpi"><b>${S.condition.good} / ${S.condition.minor} / ${S.condition.damaged}</b><span>case condition good / minor / damaged</span></div>
      <div class="kpi"><b>${S.difficulty == null ? '—' : `${fx(S.difficulty, 1)} / 5`}</b><span>handling difficulty (1 easy – 5 very hard)</span></div>
    </div>` : ''}
    <form id="obsForm" class="form" style="align-items:end">
      <label>Date<input type="date" name="date" value="${today}" required></label>
      <label>Operator<input name="operator" maxlength="60" placeholder="name or initials"></label>
      <label>Barcode<input name="barcode" maxlength="80" placeholder="hardware barcode"></label>
      <label>Cabinet / shelf<input name="cabinet" maxlength="40" placeholder="e.g. WS12 / 3"></label>
      <label>Retrieval time (s)<input type="number" name="retrievalSec" min="0" step="any"></label>
      <label>Return time (s)<input type="number" name="returnSec" min="0" step="any"></label>
      <label>Blocking cases moved<input type="number" name="blockersMoved" min="0" step="1"></label>
      <label>Case condition<select name="condition"><option value="">—</option>${Object.entries(CONDITION_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Handling difficulty<select name="difficulty"><option value="">—</option>${[1, 2, 3, 4, 5].map((n) => `<option>${n}</option>`).join('')}</select></label>
      <label style="grid-column:1/-1">Operator feedback / handling difficulties<input name="notes" maxlength="1000" placeholder="e.g. had to lift two cylinders off; stack leaned; label hidden at the back"></label>
      <span><button class="primary" type="submit">Add observation (${esc(algoList().find(([k]) => k === state.algo)?.[2] ?? state.algo)})</button>
      ${S.n ? '<button type="button" data-obs-csv>Download log (CSV)</button>' : ''}</span>
    </form>
    ${S.n ? `<div class="hardware-list-scroll" style="margin-top:8px"><table><thead><tr><th>Date</th><th>Operator</th><th>Plan</th><th>Barcode</th><th>Cabinet</th><th class="num">Retrieval</th><th class="num">Return</th><th class="num">Blocking moved</th><th>Condition</th><th class="num">Difficulty</th><th>Feedback</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : ''}`;
}

async function saveObservations(list) {
  try {
    await saveProject({ observations: list }, { busyText: 'Saving observation log…' });
  } catch (err) {
    alert(`Could not save the observation log: ${err.message}`);
  }
  render();
}

function observationsCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['date', 'operator', 'algorithm', 'barcode', 'cabinet', 'retrieval_s', 'return_s', 'blocking_cases_moved', 'case_condition', 'difficulty_1_5', 'feedback'];
  const lines = [head.join(','), ...(state.project.observations ?? []).map((o) => [o.date, o.operator, o.algo, o.barcode, o.cabinet, o.retrievalSec, o.returnSec,
    o.blockersMoved, o.condition, o.difficulty, o.notes].map(q).join(','))];
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${state.project.id}-observations.csv` });
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Plain-language summary of the first-level-only rules (empty when none apply). */
function floorOnlyText(cfg, lifting) {
  const fo = cfg.floorOnly ?? {};
  const parts = [];
  if (fo.caseNames?.length) parts.push(`case types ${fo.caseNames.map(esc).join(', ')}`);
  if (fo.classes?.length) parts.push(`all ${fo.classes.map((c) => esc(cfg.classes[c]?.label ?? c)).join(' / ')} boxes`);
  const levels = Math.max(1, Math.floor(fo.levels ?? 1));
  const where = levels === 1 ? 'the first (lowest) shelf level' : `the first ${levels} (lowest) shelf levels`;
  if (fo.nioshFail && lifting) parts.push(`every box that fails reach or NIOSH lifting at all shelf heights (lift-assist shelves are only allowed on ${where})`);
  return parts.length ? `These may only stand on ${where}: ${parts.join('; ')}.` : '';
}

/* ---- floor plan */

function renderFloor() {
  const P = state.P;
  const R = P.results[state.algo];
  const excluded = new Set(P.cfg.statusExclude.map((s) => s.toUpperCase()));
  const eligible = P.measured ? P.measured.eligible : (it) => !excluded.has(it.status.toUpperCase());
  const coverage = assignmentCoverage(P.items, R.loc, eligible);
  const h = handlingIndicators(P, state.algo);
  const colorModes = [['heat', 'Retrieval heat'], ['profile', 'Shelf profile'], ['platform', 'Tester platform']];
  const shelfUse = h.floorAreaFilled != null ? `${pct(h.floorAreaFilled, 0)} of used shelf floor covered` : h.slotsFilled != null ? `${pct(h.slotsFilled, 0)} of shelf slots filled (all classes)` : `${int(h.shelvesUsed)} shelves used`;
  return `
  <div class="floor">
    <div>
      <div class="toolbar">
        <div class="seg">${algoList()
          .map(([k, t]) => `<button data-algo="${k}" class="${state.algo === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="seg">${colorModes.map(([k, t]) => `<button data-color="${k}" class="${state.color === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <button class="primary" data-reassign title="Recalculate placements using the current data and project settings">Reassign</button>
        <button data-tab-go="analysis">Full analysis →</button>
      </div>
      <div class="kpis">
        ${placedKpi(P, state.algo, coverage)}
        <div class="kpi" title="Storage units (physical cases) given a shelf position, and how much of the used shelf space they occupy"><b>${int(h.casesStored)}</b><span>cases stored · ${int(h.cabinetsUsed)} cabinets · ${shelfUse}</span></div>
        <div class="kpi key" title="Main decision KPI. Retrieval-weighted mean time per retrieval (and per return), including taking out and putting back blocking cases"><b>${fx(h.retrievalSec)} s</b><span>retrieval time · return ${fx(h.returnSec)} s</span></div>
        ${R.space ? `<div class="kpi" title="Shelf space allocated (whole volume of every occupied shelf, gaps included) compared with the available cabinet volume above the plinth"><b>${fx(R.space.usedMm3 / 1e9, 2)} / ${fx(R.space.availableMm3 / 1e9, 2)} m³</b><span>space used / available · ${pct(R.space.usedVsAvailable, 1)}</span></div>
        ${requiredSpaceKpi(R.space)}
        <div class="kpi key" title="Main decision KPI. Combined box volume compared with the shelf space used; gaps count as used (packing efficiency)"><b>${pct(R.space.filledVsUsed, 1)}</b><span>boxes vs used space · ${fx(R.space.filledMm3 / 1e9, 2)} / ${fx(R.space.usedMm3 / 1e9, 2)} m³</span></div>` : ''}
        <div class="kpi" title="Modeled operator time per year for all retrievals and their returns"><b>${int(h.totalHoursPerYear)} h</b><span>retrieval + return / yr</span></div>
        ${h.blockersModeled ? `<div class="kpi" title="Cases taken out and put back because they sit above or in front of the case needed (retrieval and return counted)"><b>${int(h.blockerMovesPerYear)}</b><span>blocking cases moved / yr · ${int(h.casesBlocked)} cases blocked</span></div>` : ''}
        <div class="kpi"><b>${int(Object.values(algoCap(state.algo).overflow).reduce((s, a) => s + a.length, 0))}</b><span>${state.algo === 'asis' ? 'storage units recorded outside this room’s cabinets' : `overflow ${P.measured ? 'storage units' : 'items'}`}</span></div>
      </div>
      ${floorSvg()}
      <div class="legend" style="margin-top:6px">${floorLegend()}</div>
    </div>
    <aside class="detail">${state.sel == null ? `<div class="card muted">Select a cabinet</div>` : cabinetPanel(state.sel)}</aside>
  </div>`;
}

function floorLegend() {
  const P = state.P;
  if (state.color === 'heat') {
    return `<span>Retrieval heat per cabinet:</span>${[0, 0.25, 0.5, 0.75, 1].map((t) => `<span><i style="background:${heatColor(t)}"></i>${t === 0 ? 'low' : t === 1 ? 'high' : ''}</span>`).join('')}`;
  }
  if (state.color === 'profile') {
    const pc = profileColors();
    return algoCap(state.algo).mix.map((x) => `<span><i style="background:${pc.get(x.profile.id)}"></i>${x.profile.code} ×${x.count}</span>`).join('');
  }
  const pc = platformColors();
  return [...pc].slice(0, 12).map(([p, c]) => `<span><i style="background:${c}"></i>${esc(p)}</span>`).join('');
}

const exitSide = (L) => {
  const { xMm: x, yMm: y } = L.exit;
  const d = { W: Math.abs(x), E: Math.abs(L.room.widthMm - x), N: Math.abs(y), S: Math.abs(L.room.depthMm - y) };
  return Object.entries(d).sort((a, b) => a[1] - b[1])[0][0];
};

function floorSvg() {
  const P = state.P;
  const L = P.layout;
  const room = P.room;
  const R = P.results[state.algo];
  const sel = state.sel != null ? room.cabinets[state.sel] : null;
  const heats = R.cabinets.map(cabinetHeat);
  const maxHeat = Math.max(1e-9, ...heats);
  const pcol = profileColors();
  const platCol = platformColors();
  const W = L.room.widthMm;
  const D = L.room.depthMm;
  const u = Math.max(W, D) / 50; // drawing unit: font and line sizes scale with the room
  const ex = L.exit;
  const side = ex.inside ? null : exitSide(L);
  const exitDepth = u * 1.6;
  let [minX, minY, maxX, maxY] = [0, 0, W, D];
  for (const w of L.walls) {
    minX = Math.min(minX, w.xMm);
    minY = Math.min(minY, w.yMm);
    maxX = Math.max(maxX, w.xMm + w.widthMm);
    maxY = Math.max(maxY, w.yMm + w.depthMm);
  }
  if (side === 'E') maxX = Math.max(maxX, W + exitDepth);
  if (side === 'W') minX = Math.min(minX, -exitDepth);
  if (side === 'N') minY = Math.min(minY, -exitDepth);
  if (side === 'S') maxY = Math.max(maxY, D + exitDepth);
  const pad = u * 2.4;
  const vb = [minX - pad, minY - pad - u, maxX - minX + 2 * pad, maxY - minY + 2 * pad + 2.2 * u];
  const exitRect =
    side === 'E' ? [W, ex.yMm - ex.widthMm / 2, exitDepth, ex.widthMm]
    : side === 'W' ? [-exitDepth, ex.yMm - ex.widthMm / 2, exitDepth, ex.widthMm]
    : side === 'N' ? [ex.xMm - ex.widthMm / 2, -exitDepth, ex.widthMm, exitDepth]
    : [ex.xMm - ex.widthMm / 2, D, ex.widthMm, exitDepth];
  const exitTextX = exitRect[0] + exitRect[2] / 2;
  const exitTextY = exitRect[1] + exitRect[3] / 2;
  const vertical = side === 'E' || side === 'W';

  const out = [];
  out.push(`<svg class="plan" viewBox="${vb.join(' ')}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <pattern id="hatch" width="${u * 0.6}" height="${u * 0.6}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${u * 0.6}" stroke="#475569" stroke-width="${u * 0.09}"/></pattern>
      <pattern id="rails" width="${u * 1.5}" height="${u * 1.5}" patternUnits="userSpaceOnUse"><line x1="0" y1="${u * 0.75}" x2="${u * 1.5}" y2="${u * 0.75}" stroke="#94a3b8" stroke-width="${u * 0.11}"/><line x1="${u * 0.75}" y1="0" x2="${u * 0.75}" y2="${u * 1.5}" stroke="#94a3b8" stroke-width="${u * 0.11}"/></pattern>
    </defs>
    <rect x="0" y="0" width="${W}" height="${D}" fill="#fcfcfd" stroke="#334155" stroke-width="${u * 0.15}"/>
    ${L.walls.map((w) => `<rect x="${w.xMm}" y="${w.yMm}" width="${w.widthMm}" height="${w.depthMm}" fill="url(#hatch)" stroke="#334155" stroke-width="${u * 0.08}"/>`).join('')}
    <text x="${W / 2}" y="${minY - u}" text-anchor="middle" font-size="${u}" fill="#64748b">${int(W)} mm</text>
    <text x="${maxX + u * 1.4}" y="${D / 2}" text-anchor="middle" font-size="${u}" fill="#64748b" transform="rotate(90 ${maxX + u * 1.4} ${D / 2})">${int(D)} mm</text>
    ${L.labels.map((t) => `<text x="${t.xMm}" y="${t.yMm}" text-anchor="middle" font-size="${t.sizeMm ?? u * 0.95}" fill="#64748b"${t.rotate ? ` transform="rotate(${t.rotate} ${t.xMm} ${t.yMm})"` : ''}>${esc(t.text)}</text>`).join('')}
    ${ex.inside
    ? `<g><circle cx="${ex.xMm}" cy="${ex.yMm}" r="${u * 0.55}" fill="#b91c1c"/><text x="${ex.xMm}" y="${ex.yMm - u * 0.9}" font-size="${u * 0.8}" font-weight="700" fill="#b91c1c" text-anchor="middle">${esc(ex.label)} (start)</text></g>`
    : `<rect x="${exitRect[0]}" y="${exitRect[1]}" width="${exitRect[2]}" height="${exitRect[3]}" fill="url(#hatch)" stroke="#334155" stroke-width="${u * 0.08}"/>
    <text x="${exitTextX}" y="${exitTextY}" font-size="${u}" font-weight="700" fill="#b91c1c" text-anchor="middle" dominant-baseline="middle"${vertical ? ` transform="rotate(90 ${exitTextX} ${exitTextY})"` : ''}>${esc(ex.label)}</text>`}
    <text x="${W / 2}" y="${maxY + pad + u * 0.6}" text-anchor="middle" font-size="${u * 0.95}" fill="#64748b">${esc(L.name)}</text>`);

  const drawCab = (cab, open) => {
    const { x0, y0, x1, y1 } = cabinetRect(room, cab, open);
    const res = R.cabinets[cab.idx];
    let fill;
    let heatT = 0;
    if (state.color === 'heat') fill = heatColor((heatT = Math.sqrt(heats[cab.idx] / maxHeat)));
    else if (state.color === 'profile') fill = pcol.get(res.profileId);
    else fill = platCol.get(dominantPlatform(res)) ?? '#e2e8f0';
    const isSel = state.sel === cab.idx;
    const dark = state.color !== 'heat' || heatT > 0.62;
    const cw = x1 - x0;
    const ch = y1 - y0;
    const e = Math.min(cw, ch) * 0.06;
    const inset = Math.min(cw, ch) * 0.06;
    const door =
      cab.face === 'E' ? [x1 - e, y0 + inset, e, ch - 2 * inset]
      : cab.face === 'W' ? [x0, y0 + inset, e, ch - 2 * inset]
      : cab.face === 'N' ? [x0 + inset, y0, cw - 2 * inset, e]
      : [x0 + inset, y1 - e, cw - 2 * inset, e];
    const fs = Math.min(Math.min(cw, ch) * 0.21, Math.max(cw, ch) / Math.max(3, String(cab.id).length) * 0.9);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const sub = state.color === 'profile' ? res.profileCode : `${int(cabinetCount(res))} pcs`;
    const s = Math.min(cw, ch) * 0.015;
    const rot = ch > cw * 1.6 ? ` transform="rotate(-90 ${cx} ${cy})"` : '';
    return `<g class="cab" data-cab="${cab.idx}">
      <rect class="body" x="${x0 + s}" y="${y0 + s}" width="${cw - 2 * s}" height="${ch - 2 * s}" fill="${fill}" fill-opacity="${state.color !== 'heat' ? 0.8 : 1}" stroke="${isSel ? '#0067b9' : '#334155'}" stroke-width="${isSel ? u * 0.3 : u * 0.07}"/>
      <rect x="${door[0]}" y="${door[1]}" width="${door[2]}" height="${door[3]}" fill="#0f172a"/>
      <g${rot}><text x="${cx}" y="${cy - fs * 0.1}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="${dark ? '#fff' : '#0f172a'}">${esc(cab.id)}</text>
      <text x="${cx}" y="${cy + fs * 0.85}" text-anchor="middle" font-size="${fs * 0.64}" fill="${dark ? '#fff' : '#334155'}">${esc(sub)}</text></g>
      <title>${esc(cab.id)} · ${esc(cab.blockName)} · ${esc(cab.rowName)}${cab.placed ? ` · opened from the ${esc(cab.face)} side` : ` · pos ${cab.pos}`}\nShelf depth ${P.matchedPack ? cab.depthMm : P.cfg.cabinet.depthMm} mm\nAccess ${fx(cab.accessSec)} s (rank ${cab.accessRank}/${room.cabinets.length})\nProfile ${res.profileCode} · ${cabinetCount(res)} items</title>
    </g>`;
  };

  for (const o of L.placed ?? []) {
    if (o.category === 'cabinet') continue;
    const fill = o.category === 'obstacle' ? '#fed7aa' : '#e2e8f0';
    const big = Math.min(o.sizeXMm, o.sizeYMm) > u * 2.2;
    out.push(`<g class="obstacle"><rect x="${o.xMm}" y="${o.yMm}" width="${o.sizeXMm}" height="${o.sizeYMm}" fill="${fill}" stroke="#94a3b8" stroke-width="${u * 0.05}"/>
      ${big && o.name ? `<text x="${o.xMm + o.sizeXMm / 2}" y="${o.yMm + o.sizeYMm / 2}" text-anchor="middle" dominant-baseline="middle" font-size="${Math.min(u * 0.7, o.sizeXMm / Math.max(4, o.name.length) * 1.4)}" fill="#64748b">${esc(o.name)}</text>` : ''}
      <title>${esc(o.name || (o.category === 'obstacle' ? 'Obstacle' : 'Unidentified outline'))}${o.notes ? `\n${esc(o.notes)}` : ''}</title></g>`);
  }

  for (const b of L.blocks) {
    const open = sel && sel.block === b.id ? sel.gap : b.parkedAisle;
    const geo = blockGeometry(b, open);
    const rect = (u0, u1, v0, v1) => {
      const p = toXY(b, u0, v0);
      const q = toXY(b, u1, v1);
      return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) };
    };
    if (b.type === 'mobile') {
      const g = geo.gaps[open];
      if (g) {
        const r = rect(g.u0, g.u1, geo.v0, geo.v1);
        out.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="url(#rails)" opacity=".55"/>`);
      }
      b.racks.forEach((rk, ri) => {
        if (rk.fixed) return;
        const gr = geo.racks[ri];
        const r = rect(gr.u0, gr.u1, geo.v0, geo.v1);
        const m = u * 0.08;
        const hv = b.accessEnd === 'max' ? geo.v1 + u * 0.6 : geo.v0 - u * 0.6;
        const hc = toXY(b, (gr.u0 + gr.u1) / 2, hv);
        const along = b.rowsRun === 'y';
        out.push(`<rect x="${r.x - m}" y="${r.y - m}" width="${r.w + 2 * m}" height="${r.h + 2 * m}" fill="none" stroke="#0f172a" stroke-width="${u * 0.11}"/>
          <g stroke="#0f172a" stroke-width="${u * 0.11}"><circle cx="${hc.x}" cy="${hc.y}" r="${u * 0.35}" fill="#fff"/><line x1="${hc.x - (along ? u * 0.65 : 0)}" y1="${hc.y - (along ? 0 : u * 0.65)}" x2="${hc.x + (along ? u * 0.65 : 0)}" y2="${hc.y + (along ? 0 : u * 0.65)}"/></g>`);
      });
    } else {
      for (const g of geo.gaps) {
        if (!g) continue;
        const r = rect(g.u0, g.u1, geo.v0, geo.v1);
        out.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#f1f5f9"/>`);
      }
    }
    for (const cab of room.cabinets.filter((c) => c.block === b.id)) out.push(drawCab(cab, open));
  }
  for (const cab of room.cabinets) if (cab.placed) out.push(drawCab(cab, null));
  if (sel) {
    const pts = walkRoute(room, sel).map((p) => `${p.x},${p.y}`).join(' ');
    out.push(`<polyline points="${pts}" fill="none" stroke="#0067b9" stroke-width="${u * 0.22}" stroke-dasharray="${u * 0.7} ${u * 0.45}"/>`);
  }
  out.push('</svg>');
  return out.join('');
}

function cabinetPanel(idx) {
  const P = state.P;
  const cab = P.room.cabinets[idx];
  const res = P.results[state.algo].cabinets[idx];
  const why = res.why;
  const overTop = why.algo === 'as-stored' && why.topMm != null && why.cabinetHeightMm && why.topMm > why.cabinetHeightMm
    ? `<p class="warn">Levels reach ${fx(why.topMm - why.cabinetHeightMm, 0)} mm above the ${fx(why.cabinetHeightMm, 0)} mm cabinet top.</p>` : '';
  const cfgA = algoCfg(state.algo);
  const shelves = [...res.shelves].reverse();
  return `<div class="card">
    <h2>${esc(cab.id)} <span class="muted">· ${esc(cab.blockName)} · ${esc(cab.rowName)} · ${cab.placed ? `opened from the ${esc(cab.face)} side${cab.dims ? ` · ${int(cab.dims.widthMm)} × ${int(cab.dims.depthMm)}${cab.dims.heightMm ? ` × ${int(cab.dims.heightMm)}` : ''} mm` : ''}` : `position ${cab.pos}${cab.posLabel ? ` (${cab.posLabel})` : ''}`}${P.matchedPack ? ` · shelf depth ${cab.depthMm} mm` : ''}</span></h2>
    <div class="kpis">
      <div class="kpi"><b>${fx(cab.accessSec)} s</b><span>round trip · rank ${cab.accessRank}/${nCab()}</span></div>
      <div class="kpi"><b>${fx(cab.walkM)} m</b><span>walk from ${esc(P.layout.exit.label.toLowerCase())} (one way${P.layout.placed?.length ? ', around obstacles' : ''}) · ${fx(cab.walkSec)} s both ways</span></div>
      <div class="kpi"><b>${cab.moves}</b><span>carriage moves · ${fx(cab.moveSec)} s</span></div>
      <div class="kpi"><b>${fx(cab.pickSec)} s</b><span>picking at the cabinet</span></div>
      <div class="kpi"><b>${int(cabinetCount(res))}</b><span>${P.measured ? 'storage units' : 'items'} · ${fx(cabinetHeat(res))} retr./yr</span></div>
      ${P.matchedPack ? spaceKpis(res) : ''}
    </div>
    ${overTop}
    ${elevationSvg(res, P.matchedPack ? cab.depthMm : P.cfg.cabinet.depthMm)}
    ${shelves
      .map(
        (sh) => `<details class="shelf"><summary><span class="shelf-head" style="display:inline-flex"><b>Level ${sh.level}</b>&nbsp;${pill(sh.cls)}&nbsp;${sh.ground ? '<span class="pill grey" title="Holds boxes that may only stand on the first level">first level only</span>&nbsp;' : ''}${accessPill(sh)}
          <span class="muted">surface ${sh.surfaceMm} mm · opening ${sh.clearMm} mm · ${P.cfg.planning.volumeOnly && state.algo !== 'asis' ? 'weight / reach / lifting not assessed' : `hand ${fx(sh.V)} cm${sh.stair || sh.fromStep ? ` (${fx(sh.Vr ?? sh.V - cfgA.stair.stepCm)} cm above the step)` : ''} · LI ${liFmt(sh.li)}`} · ${P.matchedPack ? `${sh.items.length} boxes; ${pct(sh.filledMm3 / sh.usedMm3, 0)} of shelf volume filled, ${m3(sh.usedMm3 - sh.filledMm3)} wasted` : P.rowTrial ? `${sh.items.length} occupied units; ${sh.twoRows ? 'F/B only, max 2 rows' : '1 row'}; labels ${sh.mixedClasses.map(label).join(', ')}` : state.algo === 'asis' ? `${sh.items.length} boxes as stored now${sh.usedMm3 ? `; ${pct(sh.filledMm3 / sh.usedMm3, 0)} of the level filled by measured boxes` : ''}` : `${sh.items.length}/${P.cap[sh.cls]}`}</span></span></summary>
          ${P.matchedPack ? `<p>Floor area covered ${pct(sh.footprintMm2 / (P.cfg.cabinet.widthMm * sh.depthMm), 0)} of ${P.cfg.cabinet.widthMm} × ${sh.depthMm} mm; boxes ${m3(sh.filledMm3)} in ${m3(sh.usedMm3)} shelf space.</p>` : ''}
          ${P.rowTrial ? `<p>Rows: ${sh.rows.map((r, i) => `${i + 1}: width ${fx(r.widthMm, 1)} / ${P.cfg.cabinet.widthMm} mm, depth ${fx(r.depthMm, 1)} mm`).join(' · ')}</p>` : ''}
          ${sh.assist ? `<p class="muted" style="margin:4px 0">Over the limit: ${esc(sh.reasons.join('; '))}.</p>` : ''}
          ${P.matchedPack ? shelfLayoutSvg(sh) : ''}
          ${itemTable(sh.items, (i) => `<a class="link" data-find="${esc(P.items[i].b)}">why?</a>`)}</details>`,
      )
      .join('')}
  </div>`;
}

let caseMapCache = null;
function caseOf(i) {
  const id = state.P.measured?.byItem[i]?.package?.caseId;
  if (id == null || !state.caseData) return null;
  if (caseMapCache?.data !== state.caseData) caseMapCache = { data: state.caseData, map: new Map(state.caseData.cases.map((c) => [c.id, c])) };
  return caseMapCache.map.get(id) ?? { id, name: `case #${id}` };
}

function caseColors(list) {
  const names = [...new Set(list.map((i) => caseOf(i)?.name ?? 'Unknown'))].sort();
  return new Map(names.map((n, k) => [n, PALETTE[k % PALETTE.length]]));
}

/** Top view of one shelf: the aisle (front) is at the bottom, boxes drawn at their planned x/y positions. */
function shelfLayoutSvg(sh) {
  const P = state.P, pos = P.results[state.algo].position;
  const W = P.cfg.cabinet.widthMm, D = sh.depthMm ?? P.cfg.cabinet.depthMm;
  const s = 420 / W, pad = 24, w = W * s, d = D * s;
  const sideX = pad + w + 14;
  const colors = caseColors(sh.items);
  const boxes = sh.items.map((i, k) => {
    const p = pos[i];
    if (!p || p.inTray || (p.stack && p.stack.layer > 1)) return '';
    const u = P.measured.byItem[i], name = caseOf(i)?.name ?? 'Unknown';
    const x = pad + p.xMm * s, y = pad + (D - p.yMm - p.depthMm) * s, bw = p.widthMm * s, bd = p.depthMm * s;
    const round = caseOf(i)?.shape === 'cylinder';
    const c = caseOf(i);
    const st = p.stack ? (sh.stacks ?? []).find((x) => x.no === p.stack.no) : null;
    const mark = st ? `S${st.no}×${st.layers}` : `${k + 1}`;
    const tip = st
      ? `Stack S${st.no} · ${name} · ${st.layers} cases, ${fx(st.heightMm, 0)} mm tall, ${fx(st.kg, 1)} kg\nBottom → top: ${st.items.map((j) => P.items[j].b).join(', ')}${st.behind ? '\nStands behind another case' : ''}`
      : `Slot ${k + 1} · ${name}${c ? ` (${heightCategoryLabel(caseHeightCategory(c))})` : ''} · ${u.members.map((m) => P.items[m].b).join(', ')}\n${fx(p.widthMm, 0)} wide × ${fx(p.depthMm, 0)} deep × ${fx(p.heightMm, 0)} tall mm${u.kg != null ? ` · ${fx(u.kg, 1)} kg` : ''}${p.behind ? '\nStored behind another box' : ''}`;
    return `<g data-find="${esc(P.items[st ? st.items.at(-1) : i].b)}" style="cursor:pointer"><title>${esc(tip)}</title>
      ${round ? `<circle cx="${x + bw / 2}" cy="${y + bd / 2}" r="${Math.min(bw, bd) / 2}"` : `<rect x="${x}" y="${y}" width="${bw}" height="${bd}"`} fill="${colors.get(name)}" fill-opacity="${st ? Math.min(0.9, 0.35 + 0.15 * st.layers) : 0.55}" stroke="#0f172a" stroke-width="${st && st.layers > 1 ? 2 : 1}"${p.behind ? ' stroke-dasharray="3 2"' : ''}/>
      ${Math.min(bw, bd) >= 11 ? `<text x="${x + bw / 2}" y="${y + bd / 2 + 3.5}" font-size="${Math.min(10, bw / (st ? 4 : 2.2))}" text-anchor="middle" fill="#0f172a">${mark}</text>` : ''}</g>`;
  }).join('');
  const trays = (sh.trays ?? []).map((t) => {
    const x = pad + t.xMm * s, y = pad + (D - t.yMm - t.depthMm) * s, bw = t.widthMm * s, bd = t.depthMm * s;
    const inner = t.items.map((i) => {
      const p = pos[i], name = caseOf(i)?.name ?? 'Unknown';
      const ix = pad + p.xMm * s, iy = pad + (D - p.yMm - p.depthMm) * s, iw = p.widthMm * s, id = p.depthMm * s;
      const shape = caseOf(i)?.shape === 'cylinder'
        ? `<circle cx="${ix + iw / 2}" cy="${iy + id / 2}" r="${Math.min(iw, id) / 2}"`
        : `<rect x="${ix}" y="${iy}" width="${iw}" height="${id}"`;
      return `<g data-find="${esc(P.items[i].b)}" style="cursor:pointer"><title>${esc(`Slot ${sh.items.indexOf(i) + 1} · ${name} · ${P.measured.byItem[i].members.map((m) => P.items[m].b).join(', ')}\nTray T${t.no}, layer ${p.inTray.layer}`)}</title>
        ${shape} fill="${colors.get(name)}" fill-opacity="${0.5 / t.layers}" stroke="#0f172a" stroke-width=".5"/></g>`;
    }).join('');
    return `<g><title>${esc(`Tray T${t.no} · ${t.type} · ${t.items.length} small cases in ${t.layers} layer(s) · ${fx(t.kg, 1)} kg · ${pct(t.fill, 0)} of tray volume filled`)}</title>
      <rect x="${x}" y="${y}" width="${bw}" height="${bd}" fill="#fef3c7" stroke="#b45309" stroke-width="2"/></g>${inner}
      <text x="${x + bw / 2}" y="${y + 11}" font-size="9" font-weight="700" text-anchor="middle" fill="#92400e">T${t.no}</text>`;
  }).join('');
  return `<div class="shelf-layout"><p class="muted" style="margin:6px 0 2px">Shelf layout (top view)</p>
    <svg viewBox="0 0 ${w + pad * 2 + 50} ${d + pad * 2 + 6}" width="100%" style="max-width:520px" role="img" aria-label="Shelf ${sh.level} top view: ${W} mm wide by ${D} mm deep">
      <text x="${pad + w / 2}" y="${pad - 8}" font-size="10" text-anchor="middle" fill="#64748b">BACK · ${W} mm</text>
      <rect x="${pad}" y="${pad}" width="${w}" height="${d}" fill="#f8fafc" stroke="#334155" stroke-width="1.5"/>
      ${boxes}${trays}
      <line x1="${pad}" x2="${pad + w}" y1="${pad + d}" y2="${pad + d}" stroke="#0067b9" stroke-width="3"/>
      <text x="${pad + w / 2}" y="${pad + d + 16}" font-size="10" text-anchor="middle" fill="#0067b9">FRONT (aisle) · ${W} mm</text>
      <line x1="${sideX}" x2="${sideX}" y1="${pad}" y2="${pad + d}" stroke="#64748b" stroke-width="1.5"/>
      <line x1="${sideX - 4}" x2="${sideX + 4}" y1="${pad}" y2="${pad}" stroke="#64748b" stroke-width="1.5"/>
      <line x1="${sideX - 4}" x2="${sideX + 4}" y1="${pad + d}" y2="${pad + d}" stroke="#64748b" stroke-width="1.5"/>
      <text x="${sideX + 12}" y="${pad + d / 2}" font-size="10" text-anchor="middle" fill="#64748b" transform="rotate(-90 ${sideX + 12} ${pad + d / 2})">DEPTH · ${D} mm</text>
    </svg>
    <div class="legend">${[...colors].map(([n, c]) => `<span><i style="background:${c}"></i>${esc(n)} ×${sh.items.filter((i) => (caseOf(i)?.name ?? 'Unknown') === n).length}</span>`).join('')}${(sh.trays ?? []).map((t) => `<span><i style="background:#fef3c7;border:2px solid #b45309"></i>T${t.no} ${esc(t.type)} tray: ${t.items.length} cases, ${t.layers} layer(s), ${pct(t.fill, 0)} full</span>`).join('')}</div></div>`;
}

function itemTable(list, extra) {
  const P = state.P;
  if (!list.length) return '<p class="muted">Empty (spare capacity).</p>';
  const caseCell = (i) => {
    const c = caseOf(i), u = P.measured.byItem[i];
    if (!c) return '<span class="muted">not matched</span>';
    const tray = P.matchedPack ? P.results[state.algo].position[i]?.inTray : null;
    const stk = P.matchedPack ? P.results[state.algo].position[i]?.stack : null;
    const blk = P.matchedPack ? P.results[state.algo].position[i]?.blockers : 0;
    return `${heightBadge(c)} <b>${esc(c.name)}</b>${c.boxCode ? ` <span class="muted">(${esc(c.boxCode)})</span>` : ''}<br><span class="muted">${u.dims.map((v) => fx(v, 0)).join(' × ')} mm${u.kg != null ? ` · ${fx(u.kg, 1)} kg` : ''}</span>${tray ? `<br><span class="pill" style="background:#fef3c7;color:#92400e">in tray T${tray.no} (${esc(tray.type)}), layer ${tray.layer}</span>` : ''}${stk ? `<br><span class="pill" style="background:#cffafe;color:#155e75">stack S${stk.no}, case ${stk.layer}/${stk.layers} from bottom</span>` : ''}${blk ? `<br><span class="pill" style="background:#fee2e2;color:#991b1b" title="Cases above or in front that must be moved out of the way">${blk} blocking</span>` : ''}`;
  };
  return `<div class="scroll" style="max-height:260px"><table><thead><tr><th>#</th><th>Barcode</th>${P.measured ? '<th>Case type</th>' : ''}<th>Name</th><th>Family</th><th class="num">Retr./yr</th><th>Old loc.</th><th></th></tr></thead><tbody>
    ${list
      .map((i, k) => {
        const it = P.items[i];
        return `<tr><td>${k + 1}</td><td class="mono">${P.measured ? P.measured.byItem[i].members.map((m) => `<button class="hardware-item-link" data-find="${esc(P.items[m].b)}">${esc(P.items[m].b)}</button>`).join(', ') : esc(it.b)}</td>${P.measured ? `<td>${caseCell(i)}</td>` : ''}<td>${esc(it.name)}</td><td>${esc(P.fam[i])}</td><td class="num">${fx(P.f[i])}</td><td>${esc(it.cab)}/${esc(it.dr)}</td><td>${extra(i)}</td></tr>`;
      })
      .join('')}</tbody></table></div>`;
}

function elevationSvg(res, depthMm = state.P.cfg.cabinet.depthMm) {
  const P = state.P;
  if (P.cfg.planning.volumeOnly) {
    const H = P.cfg.cabinet.heightMm, scale = 0.16, y = (mm) => 15 + (H - mm) * scale;
    return `<svg viewBox="0 0 450 ${H * scale + 55}" width="100%" role="img" aria-label="Cabinet shelf elevation">
      <rect x="30" y="15" width="370" height="${H * scale}" fill="#f8fafc" stroke="#334155"/>
      ${res.shelves.map((s) => `<rect x="32" y="${y(s.surfaceMm + s.clearMm)}" width="366" height="${s.clearMm * scale}" fill="${CLS_COLOR[s.cls]}" fill-opacity=".25"/>
        <line x1="30" x2="400" y1="${y(s.surfaceMm)}" y2="${y(s.surfaceMm)}" stroke="#334155"/>
        <text x="40" y="${y(s.surfaceMm + s.clearMm / 2) + 4}" font-size="10">L${s.level} ${P.matchedPack ? `${s.items.length} boxes · ${pct(s.filledMm3 / s.usedMm3, 0)} filled` : P.rowTrial ? `${s.items.length} units · ${s.twoRows ? 'F/B' : '1 row'}` : `${label(s.cls)} · ${s.items.length}/${P.cap[s.cls]} units`} · opening ${s.clearMm} mm</text>`).join('')}
      <text x="30" y="${H * scale + 38}" font-size="11">Dimensions only — weight / reach / lifting not assessed</text></svg>`;
  }
  const lm = P.ergo.landmarks;
  const H = P.cfg.cabinet.heightMm;
  const k = 0.17; // px per mm
  const top = 12;
  const y = (mm) => top + (H - mm) * k;
  const cx0 = 120;
  const cw = 200;
  const parts = [`<svg viewBox="0 0 470 ${H * k + 30}" width="100%" style="max-width:470px">`];
  parts.push(`<rect x="${cx0}" y="${y(H)}" width="${cw}" height="${H * k}" fill="#f8fafc" stroke="#334155" stroke-width="2"/>`);
  parts.push(`<rect x="${cx0}" y="${y(P.cfg.cabinet.plinthMm)}" width="${cw}" height="${P.cfg.cabinet.plinthMm * k}" fill="#cbd5e1"/>`);
  const last = res.shelves[res.shelves.length - 1];
  const usedTop = last ? last.surfaceMm + last.clearMm : P.cfg.cabinet.plinthMm;
  const cfgA = algoCfg(state.algo);
  if (H - usedTop > 40) {
    parts.push(`<rect x="${cx0}" y="${y(H)}" width="${cw}" height="${(H - usedTop) * k}" fill="url(#hatchE)" opacity=".5"/><text x="${cx0 + cw / 2}" y="${y((H + usedTop) / 2) + 4}" font-size="10" text-anchor="middle" fill="#475569">${P.matchedPack ? 'free space' : cfgA.stair?.enabled || state.algo === 'fitall' ? 'too small for another shelf' : 'above safe reach · not used'}</text>`);
  }
  const stairSec = cfgA.stair?.penaltySec ?? 0;
  for (const sh of res.shelves) {
    const fill = P.matchedPack ? sh.filledMm3 / sh.usedMm3 : sh.items.length / P.cap[sh.cls];
    const stroke = sh.assist ? ' stroke="#b91c1c" stroke-dasharray="2 2" stroke-width="2.5"' : sh.stair ? ' stroke="#7c2d12" stroke-dasharray="5 3" stroke-width="1.5"' : '';
    const tag = sh.assist ? ` · 🤝 assist +${fx(cfgA.fitAll.assistSec, 0)} s` : sh.stair ? ` · 🪜 +${fx(stairSec, 0)} s` : '';
    const text = P.matchedPack ? `L${sh.level} · ${sh.items.length} boxes · ≤${fx(sh.maxKg, 1)} kg · LI ${liFmt(sh.li)}${tag}` : `L${sh.level} ${label(sh.cls)} · ${sh.items.length}/${P.cap[sh.cls]}${tag}`;
    parts.push(`<rect x="${cx0 + 2}" y="${y(sh.surfaceMm + sh.clearMm)}" width="${cw - 4}" height="${sh.clearMm * k}" fill="${CLS_COLOR[sh.cls]}" fill-opacity="${0.15 + 0.6 * fill}"${stroke}/>
      <rect x="${cx0}" y="${y(sh.surfaceMm) - 1}" width="${cw}" height="2" fill="#0f172a"/>
      <text x="${cx0 + 8}" y="${y(sh.surfaceMm + sh.clearMm / 2) + 4}" font-size="${P.matchedPack ? 9 : 11}" fill="#0f172a">${text}</text>
      <circle cx="${cx0 + cw - 12}" cy="${y(sh.V * 10)}" r="4" fill="#0f172a"/>
      <text x="${cx0 + cw - 20}" y="${y(sh.V * 10) - 6}" font-size="9" text-anchor="end" fill="#0f172a">✋ ${fx(sh.V, 0)} cm</text>`);
  }
  if (res.shelves.some((s) => s.stair || s.fromStep)) {
    // The step the operator stands on for the staircase shelves.
    const st = cfgA.stair.stepCm * 10;
    parts.push(`<g fill="#e7e5e4" stroke="#78716c" stroke-width="1.5"><rect x="${cx0 - 46}" y="${y(st)}" width="40" height="${st * k}"/><rect x="${cx0 - 46}" y="${y(st / 2)}" width="20" height="${(st / 2) * k}" fill="#d6d3d1"/></g>
      <text x="${cx0 - 26}" y="${y(st) - 4}" font-size="9" text-anchor="middle" fill="#57534e">step ${fx(cfgA.stair.stepCm, 0)} cm</text>`);
  }
  for (const key of ['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach']) {
    const yy = y(lm[key] * 10);
    parts.push(`<line x1="70" x2="${cx0 + cw + 10}" y1="${yy}" y2="${yy}" stroke="#7c3aed" stroke-dasharray="3 3" stroke-width="1"/>
      <text x="${cx0 + cw + 14}" y="${yy + 3}" font-size="10" fill="#7c3aed">${LANDMARK_LABELS[key]} ${fx(lm[key], 0)}</text>`);
  }
  // Operator silhouette at the configured stature.
  const s = lm.stature * 10;
  const hx = 60;
  parts.push(`<g stroke="#334155" stroke-width="3" fill="none" stroke-linecap="round">
    <circle cx="${hx}" cy="${y(s * 0.935)}" r="${s * 0.06 * k}" fill="#e2e8f0"/>
    <line x1="${hx}" y1="${y(s * 0.87)}" x2="${hx}" y2="${y(s * 0.53)}"/>
    <line x1="${hx}" y1="${y(s * 0.53)}" x2="${hx - 12}" y2="${y(0)}"/><line x1="${hx}" y1="${y(s * 0.53)}" x2="${hx + 12}" y2="${y(0)}"/>
    <line x1="${hx}" y1="${y(s * 0.818)}" x2="${hx + 22}" y2="${y(s * 0.63)}"/><line x1="${hx + 22}" y1="${y(s * 0.63)}" x2="${hx + 34}" y2="${y(s * 0.5)}"/>
    <line x1="${hx}" y1="${y(s * 0.818)}" x2="${hx - 14}" y2="${y(s * 0.45)}"/></g>
    <text x="${hx}" y="${y(0) + 14}" font-size="10" text-anchor="middle" fill="#334155">${lm.stature} cm</text>`);
  parts.push(`<defs><pattern id="hatchE" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#94a3b8" stroke-width="3"/></pattern></defs>`);
  parts.push(`<text x="${cx0 + cw / 2}" y="${y(0) + 14}" font-size="10" text-anchor="middle" fill="#334155">${P.cfg.cabinet.widthMm} W × ${depthMm} D × ${H} H mm</text></svg>`);
  return parts.join('');
}

/* ---- size classes */

function volumeRuleEquations() {
  return `<h3>Volume classification equations</h3>
    ${eq('v_u = \\frac{a_u b_u h_u}{10^6}, \\qquad x_u = \\ln v_u', { tag: '(V1)', caption: 'Whole-box storage envelope in litres, with dimensions in mm. Cylinders use diameter for both base edges. Shared boxes count once; this is not per-barcode hardware volume.' })}
    ${eq('\\min_{G_1,G_2,G_3} \\sum_{g=1}^{3} \\sum_{i \\in G_g} (x_i - \\bar{x}_g)^2, \\qquad \\tau_g = \\sqrt{v_{g,\\max} v_{g+1,\\min}}', { tag: '(V2)', caption: 'Three contiguous log-volume groups; equal volumes never split. Space-only mode gives each valid catalog case type one vote, with explicit linked-package/fixed-threshold fallbacks when necessary. These are provisional packing bands, not the finer packed-shelf case groups.' })}
    ${eq('k(u) = \\cases{T & v_u \\le \\tau_1 \\\\ M & \\tau_1 < v_u \\le \\tau_2 \\\\ L & v_u > \\tau_2}', { tag: '(V3)', caption: 'Classify the measured or explicitly estimated whole-box envelope using the fitted boundaries.' })}
    <h4>Parameters in V1–V3</h4>
    ${legend([
      ['u,\\; i', 'u identifies a physical storage unit (one box); i indexes the case-type samples used to fit the groups. These are identifiers, not quantities.'],
      ['a_u,\\; b_u,\\; h_u', 'Upright base side A, base side B and height of box u, in mm. Taken from measured dimensions or an explicitly labeled estimate; cylinder base sides both equal its diameter.'],
      ['10^6', 'Unit conversion: 1 litre = 1,000,000 mm³.'],
      ['v_u,\\; x_u', 'Calculated whole-box envelope volume v in litres and its natural-log value x, using the numerical litre value. The log value is used only for clustering.'],
      ['G_g,\\; g,\\; \\bar{x}_g', 'G is a contiguous group of sorted volume samples; g is its group number (1–3, smallest to largest); x̄ is the arithmetic mean of log-volume samples in that group. The grouping is calculated by minimizing the displayed squared-error sum.'],
      ['v_{g,\\max},\\; v_{g+1,\\min}', 'Largest observed volume in group g and smallest volume in the next group, in litres. These are calculated endpoints of the fitted groups.'],
      ['\\tau_1,\\; \\tau_2', 'Calculated geometric-midpoint boundaries, in litres: Tiny/Mid-size and Mid-size/Large respectively. Explicit fallback boundaries are used if fitting is unsupported.'],
      ['k(u),\\; T,\\; M,\\; L', 'Assigned planning class of unit u: Tiny, Mid-size or Large. These class labels are not weights and are separate from the finer footprint groups.'],
    ])}`;
}

function spaceRuleEquations() {
  return `<h3>Dimension-only shelf equations</h3>
    ${eq('w_k = \\max_{u \\in U_k} \\min(a_u,b_u), \\quad d_k = \\max_{u \\in U_k} \\max(a_u,b_u), \\quad h_k = \\max_{u \\in U_k} h_u', { tag: '(S1)', caption: 'Uₖ contains eligible, unblocked units in class k. Build a conservative cell from maximum sorted base edges and height, retaining each box upright.' })}
    ${eq('c_k^{\\text{grid}} = \\max\\left( \\left\\lfloor\\frac{W}{w_k}\\right\\rfloor \\left\\lfloor\\frac{D}{d_k}\\right\\rfloor, \\left\\lfloor\\frac{W}{d_k}\\right\\rfloor \\left\\lfloor\\frac{D}{w_k}\\right\\rfloor \\right), \\qquad o_k = 10\\left\\lceil\\frac{h_k+20}{10}\\right\\rceil', { tag: '(S2)', caption: 'W/D are NEW cabinet internal width/depth in mm; c is uniform-grid slots per shelf, o is opening in mm. Manual capacity only reduces grid capacity. If the combined cell fails but individual bases fit, use one whole shelf per box. Empty classes retain configured openings and one nominal slot.' })}
    ${eq('\\sum_k n_{pk}(o_k+t) - t + z_0 \\le Z, \\qquad \\sum_k n_{pk} > 0', { tag: '(S3)', caption: 'Dimension-only profile p: nₚₖ shelves of class k, board thickness t, plinth z₀ and cabinet height Z. Keep componentwise maximal feasible count vectors. No weight, reach or lifting constraint is asserted.' })}
    <h4>Parameters in S1–S3</h4>
    ${legend([
      ['k,\\; u,\\; U_k', 'k is a planning class; u is a physical box; Uₖ is the set of active, unblocked boxes in that class. Blocked or excluded boxes do not enlarge its packing cell.'],
      ['a_u,\\; b_u,\\; h_u', 'Box base sides and upright height in mm, measured or explicitly estimated.'],
      ['w_k,\\; d_k,\\; h_k', 'Calculated conservative cell dimensions in mm: maximum short base edge, maximum long base edge, and maximum height across Uₖ. Maxima may come from different boxes.'],
      ['W,\\; D', 'Configured NEW cabinet internal width and depth, in mm. These are not the current HWC source-cabinet dimensions.'],
      ['c_k^{\\text{grid}},\\; o_k', 'Calculated uniform-grid slots per shelf (integer boxes) and required opening in mm. Floor brackets round down to whole slots; ceiling brackets round up.'],
      ['20,\\; 10', 'Opening rule constants in mm: add a nominal 20 mm allowance, then round up to a 10 mm increment. This is not a verified handling clearance.'],
      ['p,\\; n_{pk}', 'p identifies a candidate shelf profile; nₚₖ is its calculated non-negative integer number of class-k shelves per cabinet.'],
      ['t,\\; z_0,\\; Z', 'Configured shelf-board thickness, plinth height and total NEW cabinet height, all in mm. The final −t avoids counting an extra board above the last opening.'],
    ])}`;
}

function renderPackedShelves() {
  const P = state.P;
  const A = state.packedAnalysis;
  const projectBarcodes = new Set(state.P.items.map((it) => String(it.b).trim().toUpperCase()));
  const area = (d) => d[0] * d[1] / 1e6;
  const litres = (d) => d[0] * d[1] * d[2] / 1e6;
  const q = state.packedQuery.trim().toUpperCase();
  const rows = A.shelves.filter((s) => !q || `${s.cabinet}/${s.level}`.includes(q) ||
    s.units.some((u) => u.members.some((it) => [it.b, it.type, it.system].some((v) => String(v ?? '').toUpperCase().includes(q)))));
  const pages = Math.max(1, Math.ceil(rows.length / 25)), page = Math.min(state.packedPage, pages);
  const selected = rows.find((s) => s.key === state.packedShelf);
  const graphCases = A.groups.flatMap((g, i) => g.cases.map((c) => ({ ...c, color: PALETTE[i % PALETTE.length] })));
  const low = Math.log(Math.min(...graphCases.map((c) => area(c.dims)), 1));
  const high = Math.log(Math.max(...graphCases.map((c) => area(c.dims)), 0.001));
  const graph = graphCases.length ? `<svg viewBox="0 0 760 105" width="100%" role="img" aria-label="Actual case footprints, not three volume classes">
    <line x1="30" x2="730" y1="70" y2="70" stroke="#64748b"/>
    ${graphCases.map((c, i) => `<circle cx="${30 + 700 * (Math.log(area(c.dims)) - low) / (high - low || 1)}" cy="${25 + i % 3 * 12}" r="4" fill="${c.color}"><title>${esc(c.boxCode)} ${esc(c.name)}: ${fx(area(c.dims), 4)} m²; ${c.dims.join(' × ')} mm</title></circle>`).join('')}
    <text x="30" y="95" font-size="12">${fx(Math.exp(low), 4)} m²</text><text x="730" y="95" text-anchor="end" font-size="12">${fx(Math.exp(high), 4)} m² · log footprint scale</text></svg>` : '';
  return `<div class="card"><h2>Current HWC packed-shelf estimates — actual case types</h2>${caseNotice()}
    <p>Analysis only: this source-shelf view does not change new-room assignments or replace their ${P.rowTrial ? 'front-row trial' : 'three-class packing'} engine.
    This model retains all ${A.catalog.length} valid case types and uses ${A.groups.length} finer footprint groups, not Tiny / Mid / Large.
    ${A.missingCaseDimensions} catalog types lack valid dimensions.</p>
    <p class="warn"><b>Tray-aware experiment:</b> Mike, Slimjim and Cargo are outer trays; D-Tiny, Micro-D and DDX are small tray contents, regardless of volume class.
    Each recorded tray ID counts once using <b>${A.assumedTray ? `${esc(A.assumedTray.name)} ${A.assumedTray.dims.join(' × ')} mm` : 'unavailable Mike dimensions'}</b> as its assumed outer size.
    This is not a measured tray-type link. Contents are not counted again on the shelf.
    Small cases without a tray link block residual-area inference on their shelf: their number of outer trays is unknown.
    Mike's recorded outer height is 144 mm, while D-Tiny / Micro-D / DDX heights are 170 / 160 / 175 mm.
    Upright nesting is therefore unverified and conflicting contents are flagged, not treated as a valid fit.
    ${P.rowTrial ? 'The front-row trial also groups recorded tray IDs once using the same assumed Mike envelope. Source-shelf candidate estimates below remain analysis only and do not replace trial box dimensions.' : 'This rule is applied only here; the earlier volume/count-only views and original new-room placements are not tray-aware.'}</p>
    <div class="kpis">
      <div class="kpi"><b>${A.shelves.length}</b><span>current source shelves</span></div>
      <div class="kpi"><b>${A.catalog.length} / ${A.groups.length}</b><span>actual case types / footprint groups</span></div>
      <div class="kpi"><b>${A.shelves.filter((s) => s.conflict).length}</b><span>geometry / single-layer conflicts</span></div>
      <div class="kpi"><b>${A.shelves.filter((s) => s.contexts.some((g) => g.compatible.length)).length}</b><span>shelves with area-similar candidates, not verified matches</span></div>
    </div>
    <h3>Existing HWC cabinet dimensions</h3>
    <table><thead><tr><th>Current cabinets</th><th>Nominal width × depth per shelf</th><th>Overall height (not used as shelf height)</th></tr></thead><tbody>
      ${SOURCE_CABINETS.map((s) => `<tr><td>${esc(s.names)}</td><td>${s.widthMm} × ${s.depthMm} mm</td><td>${esc(s.height)}</td></tr>`).join('')}</tbody></table>
    <p class="warn">User assumption: every recorded shelf is full, single layer, no stacking; cases remain upright with base rotation allowed.
    Supplied cabinet dimensions are treated as nominal shelf footprints, not verified internal clearances.
    Quantities in the source image are not multiplied into individual shelf areas. Overall cabinet/rack heights do not establish shelf openings.
    F/B suffixes mean front/back on the SAME numbered physical shelf: 2F and 2B share one area.
    Shortest base edge faces out; ordinary units use one row, F/B-marked units may use up to two rows within total depth.
    Unlinked barcodes provisionally count as individual boxes; undisclosed shared boxes, non-storage statuses and stale locations can distort the estimate.</p>
    <details><summary>Packed-shelf algorithm and limits</summary>
      <p>Read the full inventory (all statuses) before project filtering, count each linked package once, and use tray location where recorded.
      Keep only shelves containing project hardware. Conflicting package locations, non-shelf locations and unknown cabinet dimensions are explicitly omitted.
      For N shelf units, shelf average footprint = width × depth / N. Recorded trays count once, not once per inner package.
      For U unknown shelf units, subtract measured footprints AND assumed outer-tray footprints first.
      Unlinked small cases are unresolved placeholders, not separate shelf boxes; no average inference is offered until their tray links are supplied.
      This is a shared shelf-average budget, not proof that every unknown box has that footprint.
      An oversized known base, case taller than the overall cabinet, or measured area greater than shelf area contradicts the supplied geometry / single-layer assumption; no estimate is offered.
      Fully measured shelves show their implied area occupancy to test the packed assumption.</p>
      <p>Rank actual catalog cases by multiplicative footprint difference from that residual average, requiring the base to fit the source shelf.
      A 1.35× window is an exploratory similarity tolerance, not a confidence interval or a measured error margin.
      Retain alternatives rather than inventing cube dimensions or claiming an exact match.
      Inside that window, prioritize cases with measured same hardware type/tester links on other mapped source shelves, then same type, then geometry-only alternatives.
      Support counts are independent packages, not barcodes. A single link is weak evidence, not a validated assignment.
      Context cannot make an out-of-window case a match.
      Cylinders use diameter × diameter storage footprints. Candidates taller than the overall cabinet are rejected, but actual shelf openings remain unknown.
      Uniform counts now use floor(width / short edge) × min(allowed rows, floor(depth / long edge)); they do not prove mixed-box fit.
      Unknown height, mixed case sizes, gaps, trays, shelf dividers and packing inefficiency are not inferred.
      Ideal uniform grid count is a comparison only, not a mixed-shelf packing proof.</p>
      <p>Finer groups use a complete-link base-edge rule: after 90° base normalization, both edges of every pair in a group differ by at most 25%.
      Height is deliberately not merged into a footprint estimate. All actual case heights and volume ranges remain visible.
      Group count comes from the catalog, not a forced number of classes. Source shelf counts and case measurements recalculate when data is refreshed.</p>
    </details>
    <h3>Packed-shelf equations — current HWC, analysis only</h3>
    ${eq('A_s = W_s D_s, \\qquad \\bar{A}_s = \\frac{A_s}{N_s}, \\qquad R_s = A_s - \\sum_{u \\in M_s} a_u b_u - \\sum_{t \\in T_s} a_t b_t', { tag: '(P1)', caption: 'CURRENT source-shelf dimensions, not new-room dimensions. Mₛ contains measured shelf-level boxes; Tₛ contains recorded trays using assumed Mike outer dimensions. Subtract each outer tray once, never its contents. All areas are mm². Average area is suppressed where unlinked small cases make the shelf-unit count unresolved.' })}
    ${eq('\\hat{A}_s = \\frac{R_s}{U_s} \\qquad (U_s > 0,\\; R_s > 0,\\; Q_s=0,\\; \\text{no geometry conflict})', { tag: '(P2)', caption: 'Uₛ counts unknown shelf-level boxes; Qₛ counts small cases needing a tray link. Infer only when Qₛ = 0. No inference of tray membership, internal capacity or individual box size is implied.' })}
    ${eq('\\delta_{cs} = \\max\\left( \\frac{a_c b_c}{\\hat{A}_s}, \\frac{\\hat{A}_s}{a_c b_c} \\right), \\qquad C_s = \\{c : \\mathrm{fits}(c,s) \\;\\land\\; \\delta_{cs} \\le 1.35\\}', { tag: '(P3)', caption: 'Compare actual catalog cases by multiplicative footprint difference. Fits requires shortest base edge across shelf width, longest edge into depth, and case height no greater than overall cabinet height; actual shelf opening is unknown. Show every candidate within 1.35×. This exploratory tolerance is not a confidence interval.' })}
    ${eq('\\mathrm{priority}(c) = \\cases{0 & n_{\\text{type+tester},c}>0 \\\\ 1 & n_{\\text{type},c}>0 \\\\ 2 & \\text{otherwise}}', { tag: '(P4)', caption: 'Within the geometric candidate window, sort by context priority, then footprint difference, then case ID. Support counts independent measured packages on other mapped source shelves, excluding this shelf. Outside the window, nearest alternatives are labeled not matches; context cannot override geometry.' })}
    ${eq('\\max\\left(\\frac{e_{ci}}{e_{di}},\\frac{e_{di}}{e_{ci}}\\right) \\le 1.25 \\quad \\forall c,d \\in G,\\quad i \\in \\{1,2\\}', { tag: '(P5)', caption: 'Finer footprint group G uses sorted base edges e₁/e₂; every pair must pass both 25% edge-ratio limits. Greedily process cases in increasing footprint order into the first compatible group. No fixed number of groups; actual heights/types remain distinct.' })}
    <h4>Parameters in P1–P5</h4>
    ${legend([
      ['s,\\; u,\\; c,\\; d', 's identifies a CURRENT HWC shelf, u a physical box, and c/d actual catalog case types. The symbol d here is a case identifier, not walking distance.'],
      ['W_s,\\; D_s,\\; A_s', 'Nominal current-shelf width/depth supplied by the user, in mm; calculated footprint Aₛ = WₛDₛ, in mm². The cabinet mapping above supplies these dimensions.'],
      ['N_s,\\; \\bar{A}_s', 'Count of shelf-level units (all statuses), and calculated shelf area per unit in mm². A recorded outer tray counts once rather than once per inner package. If small cases lack tray links, Nₛ is unresolved and the average is suppressed; the table retains placeholders for inspection.'],
      ['M_s,\\; a_u,\\; b_u', 'Set of boxes with valid measured dimensions on shelf s, and their measured base sides in mm. Their footprint products are subtracted once per box.'],
      ['T_s,\\; t,\\; a_t,\\; b_t,\\; Q_s', 'Set of recorded outer trays on shelf s; tray identifier t; assumed Mike outer base sides in mm; and count of small cases without a tray link. Tray contents do not enter the shelf footprint sum. t here is an identifier, not the shelf-board thickness in S3.'],
      ['R_s,\\; U_s,\\; \\hat{A}_s', 'Calculated residual shelf area in mm²; integer count of unknown boxes; and calculated residual average footprint per unknown box in mm². Uₛ is a count here, not the set Uₖ used in S1. This estimate assumes full, single-layer storage.'],
      ['a_c,\\; b_c,\\; \\delta_{cs}', 'Recorded catalog-case base sides in mm, and calculated dimensionless multiplicative difference from the unknown average footprint. δ = 1 is an exact area match; δ = 1.35 means a 35% multiplicative difference.'],
      ['C_s,\\; \\mathrm{fits}(c,s)', 'Calculated set of footprint-similar catalog candidates and the geometry check: short edge fits shelf width, long edge fits depth, and the case is no taller than the overall cabinet. Actual shelf-opening clearance is unknown.'],
      ['1.35', 'Fixed exploratory footprint-difference limit, dimensionless. It is not a confidence level or a guarantee of mixed-box fit.'],
      ['n_{\\text{type+tester},c},\\; n_{\\text{type},c}', 'Calculated counts of independent measured packages using case c with matching hardware type/tester or matching type, on other mapped source shelves. The target shelf is excluded.'],
      ['\\mathrm{priority}(c),\\; 0,\\; 1,\\; 2', 'Calculated candidate ranking tier: 0 = same type/tester support, 1 = type-only support, 2 = geometry only. Lower ranks first, then smaller footprint difference, then case ID. These tiers are not probabilities.'],
      ['G,\\; e_{ci},\\; e_{di},\\; i', 'A finer footprint group; sorted base edge i of cases c/d in mm; i = 1 is the short side and i = 2 the long side. Every pair in G must satisfy both limits. Height remains a separate recorded dimension.'],
      ['1.25', 'Fixed dimensionless grouping tolerance: the larger edge may be at most 1.25 times the smaller matching edge. It does not force any particular number of groups.'],
    ])}
    <p>${int(A.shelves.length)} project-related shelves; ${A.omitted.ambiguous} project units omitted for conflicting locations,
      ${A.omitted.nonShelf} for missing/non-shelf locations, ${A.omitted.unmapped} for unmapped cabinet dimensions.
      External-to-project members on those shelves still count.</p>
    ${graph}
    <nav class="tabs algorithm-subtabs" aria-label="Packed-shelf views">
      ${[['shelves', 'Shelf estimates'], ['groups', 'Finer case groups']].map(([key, title]) => `<button data-packed-view="${key}" class="${state.packedView === key ? 'active' : ''}">${title}</button>`).join('')}
    </nav>
    ${state.packedView === 'groups' ? `<div class="hardware-list-scroll"><table><thead><tr><th>Footprint group</th><th>Actual case types / dimensions</th><th>Footprint range</th><th>Height range</th><th>Envelope volume range</th></tr></thead><tbody>
      ${A.groups.map((g) => `<tr><td>${g.id}</td><td>${g.cases.map((c) => `${esc(c.boxCode)} ${esc(c.name)} — ${c.dims.join(' × ')} mm · <b>${trayRole(c)}</b>`).join('<br>')}</td>
        <td>${fx(Math.min(...g.cases.map((c) => area(c.dims))), 4)}–${fx(Math.max(...g.cases.map((c) => area(c.dims))), 4)} m²</td>
        <td>${Math.min(...g.cases.map((c) => c.dims[2]))}–${Math.max(...g.cases.map((c) => c.dims[2]))} mm</td>
        <td>${fx(Math.min(...g.cases.map((c) => litres(c.dims))), 3)}–${fx(Math.max(...g.cases.map((c) => litres(c.dims))), 3)} L</td></tr>`).join('')}
    </tbody></table></div>` : `
    <label>Filter cabinet/shelf, barcode, hardware type or tester <input id="packedQuery" value="${esc(state.packedQuery)}"></label> <button data-packed-search>Search</button>
    <p>${rows.length} matching shelves. Select a shelf to see measured case types and alternatives for its unknown hardware.</p>
    <div class="hardware-list-scroll"><table><thead><tr><th>Current cabinet / shelf</th><th>Shelf units / unresolved placeholders</th><th>Measured / assumed trays / unknown / unlinked small</th><th>Area ÷ shelf units</th><th>Measured + assumed tray area / shelf area</th><th>Residual ÷ unknown</th><th>Assessment</th></tr></thead><tbody>
      ${rows.slice((page - 1) * 25, page * 25).map((s) => `<tr><td><button data-packed-shelf="${A.shelves.indexOf(s)}">${esc(s.cabinet)} / ${esc(s.level)}</button></td><td>${s.units.length}</td>
        <td>${s.measured.length} / ${s.assumedTrays.length} / ${s.unknown.length} / ${s.unresolvedSmall.length}</td><td>${s.unresolvedSmall.length ? 'Unresolved tray count' : `${fx(s.areaMm2 / s.units.length / 1e6, 4)} m²`}</td>
        <td>${pct((s.measuredAreaMm2 + s.assumedAreaMm2) / s.areaMm2, 1)}</td><td>${s.targetMm2 == null ? '—' : `${fx(s.targetMm2 / 1e6, 4)} m²`}</td>
        <td>${s.conflict ? '<span class="pill danger">Contradicts single layer / nominal dimensions</span>' : s.unresolvedSmall.length ? 'Tray assignment needed; inference suppressed' : s.units.some((u) => u.nestingConflict) ? 'Assumed tray footprint; inner height/base conflict' : !s.unknown.length ? s.assumedTrays.length ? 'Includes assumed tray dimensions' : 'Fully measured: compare area occupancy' : s.targetMm2 == null ? 'No residual space for unknown boxes' : s.units.some((u) => u.invalid) ? 'Invalid package dimensions need correction' : 'Assumption-based average only'}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="hardware-list-pagination">Page ${page} of ${pages}
      <button data-packed-page="${page - 1}"${page === 1 ? ' disabled' : ''}>Previous</button>
      <button data-packed-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next</button></div>
    ${selected ? `<h3 id="packedShelfDetail">${esc(selected.cabinet)} / ${esc(selected.level)} — case comparisons</h3>
      <p>Nominal shelf ${selected.source.widthMm} × ${selected.source.depthMm} mm.
      ${selected.units.filter((u) => u.inProject).length} project-related physical units out of ${selected.units.length} total.
      Known case types: ${selected.caseCounts.map((c) => `${esc(c.boxCode)} ${esc(c.name)} (${c.count})`).join(', ') || 'None'}.
      ${selected.measured.filter((u) => !A.catalog.some((c) => c.id === u.package?.caseId)).length} measured boxes have no valid catalog type.
      ${selected.units.flatMap((u) => u.contents ?? [u]).filter((u) => u.invalid).length} packages have invalid/partial measurements; any alternatives below are not corrections to those records.</p>
      ${selected.units.filter((u) => u.contents).map((u) => `<p><b>Tray ${esc(u.tray.code)}</b>: ${u.contents.length} inner packages, ${u.members.length} scoped/full-inventory member records.
        Assumed outer case Mike; ${u.nestingConflict ? '<b class="warn">Content height/base exceeds assumed outer envelope; check orientation and tray type.</b>' : 'Internal clearances and packing are not verified.'}
        Contents: ${u.contents.map((inner) => `${esc(A.catalog.find((c) => c.id === inner.package?.caseId)?.name ?? 'Unknown case')} (${inner.members.map((it) => esc(it.b)).join(', ')})`).join('; ')}.</p>`).join('')}
      ${selected.unresolvedSmall.length ? `<p class="warn">Tray assignment needed: ${selected.unresolvedSmall.map((u) => u.members.map((it) => esc(it.b)).join(', ')).join('; ')}. Inner cases are not standalone shelf candidates.</p>` : ''}
      ${selected.conflict ? '<p class="warn">The measured boxes contradict this source shelf geometry or single-layer assumption. Check dimensions, subdivisions, stacking and locations before inferring sizes.</p>' : ''}
      ${!selected.unknown.length ? `<p>${selected.unresolvedSmall.length ? 'Shelf-unit count remains unresolved until small cases are linked to trays.' : 'No unknown shelf-level boxes; any assumed tray dimensions remain unverified.'}</p>` : `
      <div class="hardware-list-scroll"><table><thead><tr><th>Unknown hardware context</th><th>Physical units</th><th>Actual case alternatives</th></tr></thead><tbody>
      ${selected.contexts.map((g) => {
        const shown = g.compatible.length ? g.compatible : g.candidates.slice(0, 5);
        const barcodes = [...new Set(g.members.map((it) => it.b))];
        return `<tr><td>${[...new Set(g.members.map((it) => `${it.type || 'Unknown type'} / ${it.system || 'Unknown tester'}`))].map(esc).join('<br>')}
          <br>${barcodes.slice(0, 10).map((b) => projectBarcodes.has(String(b).trim().toUpperCase())
            ? `<button class="hardware-item-link" data-find="${esc(b)}">${esc(b)}</button>` : `${esc(b)} (outside project)`).join(', ')}
          ${barcodes.length > 10 ? `<br>First 10 of ${barcodes.length} barcodes; Hardware list covers scoped records, WS Hardware Map covers the full inventory.` : ''}</td>
          <td>${g.units.length}</td><td>${shown.length ? `${g.compatible.length ? `${g.compatible.length} cases within 1.35×; showing ${shown.length}.` : 'No cases within 1.35×; nearest alternatives only, not matches.'}<br>
            ${shown.map((c) => `${esc(c.boxCode)} ${esc(c.name)} · ${c.dims.join(' × ')} mm · ${fx(area(c.dims), 4)} m² / ${fx(litres(c.dims), 3)} L · ${fx(c.factor, 2)}× difference · ideal grid ${c.grid}
              <br><span class="muted">Other-shelf measured links: same type/tester ${c.tester}, same type ${c.type}; ${g.twoRows ? 'F/B: up to two rows' : 'one row only'}</span>`).join('<br>')}`
            : 'No estimate: contradictory geometry, no residual area, or no catalog case fits.'}</td></tr>`;
      }).join('')}</tbody></table></div>`}` : '<p>Select a shelf above for its case-type comparisons.</p>'}`}
  </div>`;
}

function renderVolumeEvidence() {
  const P = state.P, M = P.measured, O = M.occupancy, B = M.breaks;
  const dimsVolume = (d) => d.reduce((a, b) => a * b, 1) / 1e6;
  const measuredUnits = M.units.filter((u) => u.active && !u.estimated);
  const measuredLitres = measuredUnits.reduce((sum, u) => sum + dimsVolume(u.dims), 0);
  const cabinetLitres = P.room.cabinets.length * P.cfg.cabinet.widthMm * P.cfg.cabinet.depthMm *
    (P.cfg.cabinet.heightMm - P.cfg.cabinet.plinthMm) / 1e6;
  const catalog = state.caseData.cases.map((c) => ({ c, dims: caseDimensions(c) }))
    .filter((r) => r.dims)
    .map((r) => ({ ...r, v: dimsVolume(r.dims) })).sort((a, b) => a.v - b.v);
  const lo = Math.log(Math.min(...catalog.map((r) => r.v), B.tinyMax));
  const hi = Math.log(Math.max(...catalog.map((r) => r.v), B.midMax));
  const x = (v) => 55 + (Math.log(v) - lo) / (hi - lo || 1) * 650;
  const graph = `<svg viewBox="0 0 760 145" width="100%" role="img" aria-label="Case type storage volumes on a logarithmic litre axis">
    <line x1="55" x2="705" y1="85" y2="85" stroke="#64748b"/>
    ${catalog.map((r, i) => `<circle cx="${x(r.v)}" cy="${55 - (i % 3) * 12}" r="4" fill="${CLS_COLOR[r.v <= B.tinyMax ? 'T' : r.v <= B.midMax ? 'M' : 'L']}"><title>${esc(r.c.boxCode)} ${esc(r.c.name)}: ${fx(r.v, 3)} L</title></circle>`).join('')}
    ${[B.tinyMax, B.midMax].map((v) => `<line x1="${x(v)}" x2="${x(v)}" y1="15" y2="88" stroke="#0f172a" stroke-dasharray="4 3"/><text x="${x(v)}" y="106" text-anchor="middle" font-size="12">${fx(v, 3)} L</text>`).join('')}
    <text x="55" y="125" font-size="12">${fx(Math.exp(lo), 3)} L</text><text x="705" y="125" text-anchor="end" font-size="12">${fx(Math.exp(hi), 3)} L</text>
    <text x="380" y="142" text-anchor="middle" font-size="12">Storage envelope litres (log scale) · one point per case type</text></svg>`;
  const rows = state.occupancyView === 'cabinet' ? O.cabinets : O.shelves;
  const ordered = rows.slice().sort((a, b) => a.cabinet.localeCompare(b.cabinet, undefined, { numeric: true }) ||
    (a.level ?? '').localeCompare(b.level ?? '', undefined, { numeric: true }));
  const pages = Math.max(1, Math.ceil(ordered.length / 100)), page = Math.min(state.occupancyPage, pages);
  return `<div class="card"><h2>Volume separation and cabinet / shelf evidence</h2>${caseNotice()}
    ${graph}
    ${volumeRuleEquations()}
    ${eq('\\mathrm{GVF}_q = 1 - \\frac{\\mathrm{SSE}_q}{\\mathrm{SSE}_1}, \\qquad g_j = \\frac{v_{j+1,\\min}}{v_{j,\\max}}', { tag: '(V4)', caption: 'GVF compares explained log-volume variance for q groups. g is the observed multiplicative gap at a boundary; a good clustering fit alone does not prove natural separation.' })}
    ${eq('V_{\\text{total}} = \\sum_{u \\in U_{\\text{active}}} v_u', { tag: '(V5)', caption: 'Sum each active physical unit once, including estimates and blocked units. This envelope total excludes boards, clearance and packing loss; it is not proof of fit.' })}
    <h4>Parameters in V4–V5</h4>
    ${legend([
      ['q,\\; \\mathrm{SSE}_q,\\; \\mathrm{SSE}_1', 'Number of fitted groups (2 or 3), minimized within-group squared deviations of log-volume for q groups, and the same squared-error total with one group. Calculated on the same samples; errors are in squared log units.'],
      ['\\mathrm{GVF}_q', 'Calculated goodness of variance fit, dimensionless: 0 means no improvement over one group and 1 means no within-group squared error. It does not measure predictive accuracy.'],
      ['j,\\; g_j,\\; v_{j+1,\\min},\\; v_{j,\\max}', 'j identifies a boundary; gⱼ is its dimensionless gap ratio. The numerator is the next group’s smallest observed volume and the denominator the preceding group’s largest, both in litres.'],
      ['U_{\\text{active}},\\; u,\\; v_u,\\; V_{\\text{total}}', 'Set of active physical units, a unit identifier, its measured/estimated envelope in litres, and their calculated total in litres. UI totals divide by 1000 to display m³. Blocked active boxes remain in the demand total.'],
    ])}
    <p>Each of the ${catalog.length} valid catalog types votes once, so a commonly scanned box cannot move the boundaries just by having more barcode matches.
    Three-class log-volume Jenks gives Tiny ≤ ${fx(B.tinyMax, 3)} L, Mid-size ≤ ${fx(B.midMax, 3)} L, Large above.
    These are fitted size bands, not proof that three natural populations exist.</p>
    ${B.ranges ? `<table><thead><tr><th>Band</th><th>Observed case-type range</th><th>Types</th><th>Gap to next band</th></tr></thead><tbody>
      ${B.ranges.map(([min, max, n], i) => `<tr><td>${['Tiny', 'Mid-size', 'Large'][i]}</td><td>${fx(min, 3)}–${fx(max, 3)} L</td><td>${n}</td><td>${i < 2 ? `${fx(B.gaps[i], 2)}×` : '—'}</td></tr>`).join('')}</tbody></table>
      <p>Two bands explain ${pct(B.gvf2, 1)} of log-volume variance (split ${fx(B.twoThreshold, 3)} L);
      three bands explain ${pct(B.gvf3, 1)}. A high fit score alone does not establish a clear gap.
      Adjacent boundary gaps are ${B.gaps.map((v) => `${fx(v, 2)}×`).join(' and ')}; inspect the graph before treating a boundary as definitive.</p>` : '<p>Insufficient distinct measurements for fitted gap statistics; explicit fallback boundaries are in use.</p>'}
    <h3>Does occupancy predict box type?</h3>
    ${eq('d(s,t) = \\sqrt{\\frac{1}{|F|}\\sum_{f \\in F}\\left(\\ln\\frac{n_f(s)}{n_f(t)}\\right)^2}, \\qquad d(s,t) \\le \\ln 2', { tag: '(O1)', caption: 'Earlier count-only comparison: F is shelf count, cabinet count, or both. Take up to 7 nearest measured packages within this log-count radius; require 3 packages, 3 shelves, 2 cabinets and at least 60% winning case-type agreement. This differs from the new dimension-normalized packed-shelf experiment in subtab 7.' })}
    ${eq('E = \\exp\\left(\\frac{1}{m}\\sum_{i=1}^{m}\\left|\\ln\\frac{\\hat{v}_i}{v_i}\\right|\\right)', { tag: '(O2)', caption: 'Multiplicative volume error for m supported whole-cabinet-held-out predictions. Smaller is better; compare against the training-median-volume baseline. Unsupported predictions do not count as correct predictions.' })}
    <h4>Parameters in O1–O2</h4>
    ${legend([
      ['s,\\; t,\\; F,\\; f', 'Target and comparison locations; selected feature set F (shelf count, cabinet count, or both); f identifies one count feature. These are the earlier count-only model’s inputs, not measured shelf dimensions.'],
      ['n_f(s),\\; n_f(t),\\; |F|', 'Physical-unit count for feature f at each location, and number of selected features (1 or 2). Counts use all statuses and count known shared packages once.'],
      ['d(s,t),\\; \\ln 2', 'Calculated dimensionless root-mean-square log count-ratio distance and its fixed radius limit. A two-feature radius applies to the combined RMS distance, not separately to each count.'],
      ['m,\\; i,\\; \\hat{v}_i,\\; v_i', 'Number of supported held-out predictions, prediction index, predicted envelope volume and measured target envelope volume in litres. An entire cabinet is withheld from training for each test.'],
      ['E,\\; \\ln,\\; \\exp', 'Calculated multiplicative error factor; natural logarithm; exponential (inverse of natural logarithm). E = 1 is perfect; E = 2 corresponds to a geometric mean absolute ratio error of twofold. No E is reported when m = 0.'],
    ])}
    <p>Counts below are physical storage units, all statuses, with shared boxes counted once. Tray locations override member locations.
    Conflicting/missing locations are omitted from location-based evidence, not silently assigned to a shelf.
    Shelf counts are more directly related to box size than cabinet totals, which mix shelf counts, heights, types and empty space.</p>
    <p>Spearman rank correlation between count and median measured envelope: cabinet ${O.cabinetCorrelation == null ? 'not available' : fx(O.cabinetCorrelation, 3)};
    shelf ${O.shelfCorrelation == null ? 'not available' : fx(O.shelfCorrelation, 3)}. Each location votes once; correlation is descriptive, not a capacity law.</p>
    <div class="hardware-list-scroll"><table><thead><tr><th>Count features</th><th>Held-out predictions / measured</th><th>Box-type accuracy</th><th>Majority baseline</th><th>Volume error factor</th><th>Median-volume baseline</th><th>Use for estimation?</th></tr></thead><tbody>
    ${O.validations.map((v) => `<tr><td>${esc(v.mode)}</td><td>${v.tested} / ${v.total}</td>
      <td>${v.accuracy == null ? 'Insufficient support' : pct(v.accuracy, 1)}</td><td>${v.baselineAccuracy == null ? '—' : pct(v.baselineAccuracy, 1)}</td>
      <td>${v.volumeErrorFactor == null ? '—' : `${fx(v.volumeErrorFactor, 2)}×`}</td><td>${v.baselineVolumeErrorFactor == null ? '—' : `${fx(v.baselineVolumeErrorFactor, 2)}×`}</td>
      <td>${v.accepted ? 'Supported' : 'Not validated'}</td></tr>`).join('')}</tbody></table></div>
    <p class="warn">${O.selected ? `Validated ${esc(O.selected.mode)} counts are used before type/tester estimates where neighbours support a prediction.` : 'Current data does not validate an occupancy-to-box rule with adequate coverage. No occupancy prediction is applied; use measured links, type/tester estimates, then explicit density fallback.'}
    Training evidence is incomplete and is not a complete census of box types in each cabinet.</p>
    <details><summary>Prediction and validation algorithm</summary><p>Compare log shelf counts, log cabinet counts, and both jointly.
    Use up to 7 nearest measured packages within a factor-of-two count distance. Require at least 3 packages, 3 distinct shelves, 2 cabinets and 60% agreement on box type.
    Choose an actual median-volume box from the winning type, not a cube inferred from volume.
    Hold out an entire cabinet for every test; the held-out cabinet never supplies its own neighbours or baseline.
    Accept a model only with ≥10 predictions, ≥50% measured coverage, ≥3 measured cabinets, ≥5 percentage-point accuracy improvement over the training-majority type,
    and ≥10% lower mean absolute log-volume error than the training-median-volume baseline. Error factor = exp(mean absolute log ratio); smaller is better.
    The best accepted error factor selects the count features. For missing boxes outside supported neighbourhoods, retain the explicit fallback chain.
    These thresholds are evidence safeguards, not statistical confidence intervals.</p></details>
    <nav class="tabs algorithm-subtabs" aria-label="Occupancy evidence">
      ${[['cabinet', 'By cabinet'], ['shelf', 'By shelf']].map(([key, title]) => `<button data-occupancy-view="${key}" class="${state.occupancyView === key ? 'active' : ''}">${title}</button>`).join('')}
    </nav>
    <div class="hardware-list-scroll"><table><thead><tr><th>Cabinet</th><th>Shelf</th><th>Physical units</th><th>Measured boxes</th><th>Coverage</th><th>Measured case types (count)</th><th>Measured median envelope</th></tr></thead><tbody>
      ${ordered.slice((page - 1) * 100, page * 100).map((s) => {
        const votes = new Map();
        for (const u of s.measured) {
          const c = state.caseData.cases.find((c) => c.id === u.package?.caseId);
          const name = c ? `${c.boxCode} ${c.name}` : 'No linked case type';
          votes.set(name, (votes.get(name) ?? 0) + 1);
        }
        const values = s.measured.map((u) => dimsVolume(u.dims)).sort((a, b) => a - b);
        return `<tr><td>${esc(s.cabinet)}</td><td>${esc(s.level ?? 'All shelves')}</td><td>${int(s.total)}</td><td>${s.measured.length}</td>
          <td>${pct(s.measured.length / s.total, 1)}</td><td>${[...votes].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${esc(name)} (${n})`).join(', ') || 'Unknown'}</td>
          <td>${values.length ? `${fx(values[Math.floor(values.length / 2)], 3)} L` : 'Unknown'}</td></tr>`;
      }).join('')}
    </tbody></table></div>
    <div class="hardware-list-pagination">Page ${page} of ${pages}
      <button data-occupancy-page="${page - 1}"${page === 1 ? ' disabled' : ''}>Previous</button>
      <button data-occupancy-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next</button></div>
    <h3>Estimated space required</h3>
    <p>Active-box envelope sum: <b>${fx(M.spaceLitres / 1000, 2)} m³</b>, counting each physical box once.
    Measured: ${fx(measuredLitres / 1000, 2)} m³ from ${int(measuredUnits.length)} units;
    estimated: ${fx((M.spaceLitres - measuredLitres) / 1000, 2)} m³ from ${int(P.active.length - measuredUnits.length)} units.
    Includes blocked units. This excludes shelf boards, clearance and packing loss; it is a space-demand estimate, not proof of fit.
    Gross cabinet interior above plinths is ${fx(cabinetLitres / 1000, 2)} m³ before those losses; that gross figure is not usable packed capacity.
    Uniform class-cell capacity can be much more conservative. More case matches are needed before relying on physical moves.</p>
  </div>`;
}

function renderVolumeClasses() {
  if (state.P.matchedPack) return renderMatchedPack();
  if (state.P.rowTrial) return renderRowTrial();
  const P = state.P, M = P.measured;
  return `<div class="card"><h2>Volume-first size classes — weight deferred</h2>${caseNotice()}
    <p>One vote per measured case type, not one vote per barcode. The fitted boundaries are
    <b>Tiny ≤ ${fx(M.breaks.tinyMax, 3)} L; Mid-size ≤ ${fx(M.breaks.midMax, 3)} L; Large above that.</b>
    Source: ${esc(M.breakSource)}. See <button data-volume-evidence>Volume & occupancy evidence</button> for the volume graph, gaps and cabinet/shelf cross-check.</p>
    <p>Measured package sizes take priority. Occupancy-based case estimates are used only if whole-cabinet hold-out tests beat both naive baselines with adequate coverage.
    Otherwise use an actual representative box from ≥3 independent same-type/tester packages, then type; shelf-density cells are the explicit last fallback.
    Shared boxes occupy one slot. Dimensions are whole-box storage envelopes; estimates are never labeled measured.</p>
    ${volumeRuleEquations()}
    ${spaceRuleEquations()}
    <div class="hardware-list-scroll"><table><thead><tr><th>Volume class</th><th>Active units</th><th>Measured</th><th>Estimated</th><th>Cell W × D</th><th>Height</th><th>Opening incl. allowance</th><th>Slots / shelf</th></tr></thead><tbody>
      ${CLASSES.map((c) => { const units = M.units.filter((u) => u.active && u.cls === c), g = M.packing[c]; return `<tr>
        <td>${pill(c)}</td><td>${units.length}</td><td>${units.filter((u) => !u.estimated).length}</td><td>${units.filter((u) => u.estimated).length}</td>
        <td>${fx(g.widthMm, 1)} × ${fx(g.depthMm, 1)} mm</td><td>${fx(g.heightMm, 0)} mm</td><td>${P.cfg.classes[c].clearMm} mm</td><td>${P.cap[c]}</td></tr>`; }).join('')}
    </tbody></table></div>
    <p>Cell footprint uses the maximum short and long base sides of active boxes in the class; rotate the base 90°, never tip or stack.
    Opening = maximum box height + 20 mm rounded up to 10 mm. The old 600/450/320 mm class-opening minima are not enforced in space-only mode.
    Density-fallback boxes still have assumed configured heights, explicitly recorded as estimates. Manual capacities may only reduce physical grid counts.</p>
    <p>Estimated active envelope demand: <b>${fx(M.spaceLitres / 1000, 2)} m³</b> before gaps, boards and packing loss.
    This does not replace the per-shelf dimensional-fit check or imply an optimal mixed-box packing.</p>
    <p class="warn">Weight, NIOSH lifting, operator reach, staircase and lift-assist restrictions are all deferred in this space-only proposal.
    Recorded weights are retained in source data but do not influence this plan. No safety approval or source-location update is implied.</p>
  </div>`;
}

function renderMatchedPack() {
  const P = state.P, M = P.measured, C = P.cfg.cabinet;
  const unmatched = new Map();
  for (const u of M.units) if (u.active && !u.matched) unmatched.set(u.unmatched, (unmatched.get(u.unmatched) ?? 0) + 1);
  const R = P.results[state.algo], s = R.space;
  const used = R.cabinets.filter((c) => c.shelves.length);
  const lifting = !P.cfg.planning.volumeOnly, Wt = M.weight, mo = M.minOpening;
  const planned = M.units.filter((u) => u.active && u.matched);
  const kgSources = new Map();
  for (const u of planned) { const k = u.kgSource.split(':')[0]; kgSources.set(k, (kgSources.get(k) ?? 0) + 1); }
  const allShelves = used.flatMap((c) => c.shelves);
  const tierRow = (name, list) => `<tr><td>${name}</td><td>${list.length}</td><td>${int(list.reduce((n, s) => n + s.items.length, 0))}</td><td>${list.length ? fx(Math.max(...list.map((s) => s.li ?? 0)), 2) : '—'}</td></tr>`;
  const lm = P.ergo.landmarks;
  return `<div class="card"><h2>Matched-case precise packing</h2>${caseNotice()}
    <p class="warn">${lifting ? 'Reach and NIOSH lifting are checked for every box using recorded or estimated weights. Estimated weights must be confirmed by weighing before physical moves; shelf loads and handling clearances are not validated.' : 'Space-only mode: weight, reach and lifting are not assessed. Turn off “Volume / space only” in Parameters to check them.'} Source locations are unchanged.</p>
    <p><b>${int(P.active.length)}</b> active storage units (${int(P.activeHardware.length)} barcodes) have a matched case type with valid dimensions and are planned here.
    Not planned: ${[...unmatched].map(([why, n]) => `${int(n)} — ${esc(why)}`).join('; ') || 'none'}.</p>
    ${caseCategorySection(planned)}
    ${traySection(R)}
    <h3>Weight</h3>
    <p>Each box uses, in order: its own recorded package weight; else the median recorded weight of its case type (when at least 3 packages of that case are weighed);
    else a size-based prediction <b>weight = volume × ${Wt.kgPerLitre ? `${fx(Wt.kgPerLitre, 3)} kg/L` : 'n/a'}</b>, the median density of ${int(Wt.densitySamples)} weighed packages${Wt.densityRange ? ` (observed ${fx(Wt.densityRange[0], 3)}–${fx(Wt.densityRange[1], 3)} kg/L)` : ''}.
    Current sources: ${[...kgSources].map(([k, n]) => `${int(n)} ${esc(k)}`).join(' · ')}.
    Recorded weights so far come from a few large case types only, so predictions for small and very large cases are an extrapolation — weigh a few of each to improve them.
    In this mode the per-class “Max weight checked (kg)” parameter is only used when no package has a recorded weight; the NIOSH check always uses each box's own weight above.
    ${lifting && P.cfg.floorOnly?.nioshFail ? 'A box that fails NIOSH at every shelf height is kept on the first level (lift assist there), never higher.' : ''}</p>
    ${eq('m_u = \\cases{m_u^{\\text{rec}} & \\text{recorded} \\\\ \\median\\{m_p : c(p)=c(u)\\} & n_{c(u)} \\ge 3 \\\\ \\rho \\, a_u b_u h_u & \\text{otherwise}}, \\qquad \\rho = \\median_p \\frac{m_p}{a_p b_p h_p}', { tag: '(M0)', caption: 'Box weight in kg: recorded, case-type median, or volume (litres) times the median recorded density.' })}
    <h3>How boxes are placed</h3>
    <ol>
      <li>Each box keeps its exact case (or recorded package) dimensions. Boxes stand upright; they are never tipped${P.cfg.planning.cylinderStack ? '' : ' or stacked'}. Both 90° base orientations are tried.</li>
      ${P.cfg.planning.cylinderStack ? `<li><b>Cylindrical cases are stacked.</b> Identical cylinders (same case type and size) are stacked flat, at most ${P.cfg.stacking.maxLayers} cases, ${P.cfg.stacking.maxHeightMm} mm and ${P.cfg.stacking.maxKg} kg per stack.
        The most retrieved cases are spread over the tops of the stacks, the next ones one layer down, and so on. Each stack is then packed like one box; the lifting check uses its top case (highest hand position) and its bottom case (lowest).
        Cases underneath others are <b>blocked</b>: every case above must be lifted off and put back at retrieval and again at return.</li>` : ''}
      ${P.cfg.planning.cylinderRows ? `<li><b>Cylinders in several rows.</b> Cylindrical cases and stacks go on their own shelves and may stand behind each other. On those shelves the busiest stacks take the front positions; everything in front of a case counts as blocking.</li>` : ''}
      <li><b>Small cases go into tray boxes.</b> Every Small (S) case, plus the D-Tiny, Micro-D and DDX tray-content cases, is packed inside a tray (${M.trayTypes.map((T) => `${esc(T.name)} ${fx(T.short, 0)} × ${fx(T.long, 0)} × ${fx(T.h, 0)} mm`).join(', ')}).
        Cases are packed tallest first on the tray floor (MaxRects, both base orientations)${P.cfg.planning.stackInTray !== false ? ', and when a layer is full a new layer is started on top while the tray height allows' : ', one layer per tray'}.
        The tray type needing the least total tray volume is chosen (cases too tall for it use the next best type).
        Each tray is then stored like one box with its <b>short side facing the aisle and back, and its long side along the cabinet depth</b>. Tray weight = sum of its contents (the empty tray's own weight is not recorded).</li>
      <li>Boxes are taken tallest first. A box goes on the existing shelf with the <b>lowest opening that is still tall enough</b>, so short boxes fill gaps on shelves that already exist before a new shelf is opened.
        A new shelf gets opening = tallest box height + 50 mm (5 cm), rounded up to 10 mm, but never less than <b>${mo.mm} mm</b> so that every tray box fits (${mo.trays.map((x) => `${esc(x.name)} ${fx(x.heightMm, 0)} mm`).join(', ') || 'no tray cases in the catalog'}; smaller hardware is stored inside them).</li>
      ${P.cfg.planning.allowBehind ? `<li>On a shelf, boxes are packed on its cabinet's ${C.widthMm} mm wide floor with a MaxRects best-short-side fit: every free rectangle is tracked, and each box goes where it leaves the smallest leftover strip.
        Boxes may be placed behind other boxes; those are marked “stored behind another box”.</li>` : `<li>On a shelf, boxes stand in a <b>single front row</b>: every box touches the aisle edge, nothing is stored behind another box.
        Each box is turned so it uses the least shelf width while still fitting its cabinet's usable depth, and boxes are placed side by side across the ${C.widthMm} mm width.</li>`}
      ${lifting ? `<li>Reach and lifting: each box's hand height is shelf surface + box height. It must lie in its size class's reach zone, and its weight must give a NIOSH lifting index ≤ ${P.cfg.niosh.maxLI}.
        Boxes share a shelf only if some shelf height passes for all of them. Cabinets are filled bottom-up with the shelf whose safe range ends lowest (heaviest first);
        shelves that are only safe from the ${P.cfg.stair.stepCm} cm step become staircase shelves (+${P.cfg.stair.penaltySec} s per retrieval), and anything left becomes a lift-assist shelf (+${P.cfg.fitAll.assistSec} s).
        If a shelf needs to sit higher, the gap is added to the shelf below and counts as used space.</li>` : `<li>Shelves are fitted into cabinets by height using best-fit decreasing (plinth ${C.plinthMm} mm, board ${C.shelfMm} mm, cabinet ${C.heightMm} mm). This is a heuristic, not a proof of minimum cabinet count.</li>`}
      <li>The busiest cabinet stacks of shelves are given the cabinets nearest the exit first${P.results.space ? ' (algorithms 1 and 2)' : ''}. A stack only takes a cabinet that is deep enough and that still leaves a deep-enough cabinet for every remaining stack (greedy, not a proof of minimum retrieval time).</li>
      ${floorOnlyText(P.cfg, lifting) ? `<li><b>Lowest levels only.</b> ${floorOnlyText(P.cfg, lifting)} Each such shelf at the ${C.plinthMm} mm plinth opens its own cabinet; when there are more of them than cabinets, the least-retrieved ones go on the next level of a cabinet opened by another (up to ${Math.max(1, Math.floor(P.cfg.floorOnly?.levels ?? 1))} per cabinet). Other shelves are stacked above. If no such level is left, the box overflows.</li>` : ''}
      ${P.cfg.dCases?.stand !== false ? `<li><b>D cases.</b> D-class cases stand on their narrow side (narrow side to the aisle, longest side into the depth), whatever order their dimensions were recorded in. ${P.cfg.dCases?.intoTrays !== false ? 'Those that then fit a tray box go into trays. ' : ''}${P.cfg.dCases?.twoRows !== false ? 'The others stand on their own shelves in front and back rows (like the 1F / 1B shelves today); the front case counts as blocking the one behind it.' : ''}</li>` : ''}
      ${P.cfg.planning.measuredOnly ? '<li><b>Measured hardware only.</b> Small hardware on shelves without entered trays (only an assumed average size) is left out of this plan.</li>' : ''}
    </ol>
    ${P.results.space ? spaceSavingSection(P) : ''}
    ${eq('o_s = \\max\\left(10\\left\\lceil\\frac{\\max_{u\\in s} h_u + 50}{10}\\right\\rceil,\\; o_{\\min}\\right), \\qquad z_0 + \\sum_{s \\in j} o_s + (n_j-1)t \\le Z', { tag: '(M1)', caption: `Shelf opening from the tallest box on it plus 50 mm (5 cm), at least o_min = ${mo.mm} mm (tallest tray box + 50 mm); all shelves of cabinet j, with boards between them, fit above the plinth.` })}
    ${lifting ? eq('V_u = \\frac{z_s + h_u}{10}, \\qquad V_u \\in [\\ell_{k(u)}, \\eta_{k(u)}], \\qquad LI_u = \\frac{m_u}{RWL(V_u, H_{k(u)})} \\le LI_{\\max}', { tag: '(M4)', caption: `Hand height in cm for box u on shelf s at surface z (mm); reach zone of its size class (operator ${fx(lm.stature, 0)} cm: knee ${fx(lm.knee, 0)}, elbow ${fx(lm.elbow, 0)}, shoulder ${fx(lm.shoulder, 0)}, reach ${fx(lm.reach, 0)} cm); revised NIOSH recommended weight limit with the class horizontal distance H.` }) : ''}
    ${lifting ? `<h3>Shelf access</h3><table><thead><tr><th>Access</th><th>Shelves</th><th>Boxes</th><th>Worst lifting index</th></tr></thead><tbody>
      ${tierRow('Floor (passes reach + lifting)', allShelves.filter((x) => !x.stair && !x.assist))}${tierRow('🪜 Staircase', allShelves.filter((x) => x.stair))}${tierRow('🤝 Lift assist', allShelves.filter((x) => x.assist))}
    </tbody></table>` : ''}
    ${eq('V^{\\text{avail}} = W (Z - z_0) \\sum_{j=1}^{N} D_j, \\qquad V^{\\text{used}} = \\sum_s W D_{j(s)} \\, o_s, \\qquad V^{\\text{req}} = \\sum_{u \\in H} a_u b_u h_u, \\qquad V^{\\text{waste}} = V^{\\text{used}} - V^{\\text{req}}', { tag: '(M2)', caption: 'Available space sums each cabinet’s actual shelf depth above its plinth. Used space is the whole volume of every occupied shelf, so gaps on a shelf count as used. Required space is the combined actual box volume of housed boxes.' })}
    ${eq('K_1 = \\frac{V^{\\text{used}}}{V^{\\text{avail}}}, \\qquad K_2 = \\frac{V^{\\text{req}}}{V^{\\text{used}}}, \\qquad K_3 = \\frac{V^{\\text{waste}}}{V^{\\text{req}}}', { tag: '(M3)', caption: 'K1 space used vs available; K2 space required vs used (packing efficiency); K3 wasted vs filled space.' })}
    ${legend([
      ['u,\\; a_u,\\; b_u,\\; h_u,\\; H', 'Storage unit, its base sides and upright height in mm (matched case or recorded package), and the set of housed units.'],
      ['s,\\; o_s,\\; j,\\; n_j', 'Shelf, its opening in mm, cabinet and the number of shelves in that cabinet.'],
      ['N,\\; W,\\; D_j,\\; Z,\\; z_0,\\; t', 'Cabinet count, shelf width, each cabinet j’s usable shelf depth from its rack, cabinet height, plinth and board thickness in mm.'],
    ])}
    <h3>Storage KPIs — ${esc(algoList().find(([k]) => k === state.algo)?.[1] ?? state.algo)}</h3>
    <div class="kpis">${spaceKpis(s)}
      <div class="kpi"><b>${int(s.cabinetsUsed)} / ${nCab()}</b><span>cabinets used · ${int(s.shelves)} shelves</span></div>
      <div class="kpi"><b>${m3(s.availableMm3 - s.usedMm3)}</b><span>free space left in the room</span></div></div>
    <div class="hardware-list-scroll"><table><thead><tr><th>Plan</th><th>Housed units</th><th>Overflow units</th><th>Cabinets</th><th>Shelves</th><th>Available</th><th>Used</th><th>Required (boxes)</th><th>Wasted</th><th>Used vs available</th><th>Required vs used</th><th>Wasted vs filled</th></tr></thead><tbody>
      ${algoList().map(([algo, title]) => { const X = P.results[algo], v = X.space; return `<tr><td>${esc(title)}</td><td>${int(X.metrics.itemsHoused)}</td>
        <td>${int(Object.values(X.capacity.overflow).flat().length)}</td><td>${int(v.cabinetsUsed)}</td><td>${int(v.shelves)}</td>
        <td>${m3(v.availableMm3)}</td><td>${m3(v.usedMm3)}</td><td>${m3(v.filledMm3)}</td><td>${m3(v.wastedMm3)}</td>
        <td>${pct(v.usedVsAvailable, 1)}</td><td>${pct(v.filledVsUsed, 1)}</td><td>${pct(v.wastedVsFilled, 1)}</td></tr>`; }).join('')}
    </tbody></table></div>
    <h3>Space by cabinet</h3>
    <div class="hardware-list-scroll"><table><thead><tr><th>Cabinet</th><th>Shelves</th><th>Boxes</th><th>Used vs available</th><th>Required vs used</th><th>Wasted vs filled</th><th>Wasted</th><th>Shelf openings (bottom → top)</th></tr></thead><tbody>
      ${used.map((c) => `<tr><td><button class="hardware-item-link" data-cab="${c.idx}" data-algo-go="${state.algo}">${esc(c.id)}</button></td><td>${c.shelves.length}</td><td>${int(cabinetCount(c))}</td>
        <td>${pct(c.usedMm3 / c.availableMm3, 1)}</td><td>${pct(c.filledMm3 / c.usedMm3, 1)}</td><td>${pct((c.usedMm3 - c.filledMm3) / c.filledMm3, 1)}</td><td>${m3(c.usedMm3 - c.filledMm3)}</td>
        <td>${c.shelves.map((sh) => `${sh.clearMm} mm (${pct(sh.filledMm3 / sh.usedMm3, 0)})`).join(' · ')}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted">Percentages in brackets are the share of each shelf's volume filled by boxes. Click a cabinet to see its shelves on the floor plan.</p>
    <h3>Blocked units</h3>${itemTable(M.units.filter((u) => u.active && u.matched && u.blocked).map((u) => u.rep), (i) => esc(M.byItem[i].blocked))}
  </div>`;
}

function spaceSavingSection(P) {
  const C = P.cfg.cabinet;
  const depths = [...new Set(P.room.cabinets.map((c) => c.depthMm ?? C.depthMm))].sort((a, b) => a - b);
  const shallow = depths.length > 1 ? depths[0] : null;
  return `<h3>3 · Space-saving algorithm</h3>
    <p>Same storage rules as algorithms 1 and 2: exact case sizes standing upright, shelf opening = tallest box + 50 mm (at least the tray minimum), small cases in trays, cylinder stacks, D cases, ${P.cfg.planning.allowBehind ? 'boxes allowed behind others' : 'a single front row'}, ${P.cfg.planning.volumeOnly ? '' : 'reach and NIOSH lifting, '}lowest-levels-only boxes and cabinet depths.
    Only the choices those rules leave open are made differently. The goal is the least wasted shelf space (the highest boxes vs used space); <b>retrieval scores and retrieval time are ignored</b>.</p>
    <ol>
      <li><b>Order.</b> Boxes by the opening they need (tallest first, counting the tray minimum), then the widest facing side first (first-fit decreasing), then case type, then family, so identical cases and members of one family come one after another.</li>
      <li><b>Shelf choice.</b> The existing shelf with the least extra headroom above the box; then a shelf of the same depth kind; then the shelf where the box leaves the narrowest gap (a gap left now usually stays empty); then a shelf already holding the same case type, then the same family. A new shelf is opened only when no shelf fits.</li>
      ${shallow != null ? `<li><b>Shallow shelves.</b> A single-row box that fits the ${shallow} mm cabinets starts a shelf that only takes such boxes, so it can stand in a ${shallow} mm cabinet instead of leaving up to ${depths.at(-1) - shallow} mm empty behind it in a deeper one. Lowest-levels-only shelves are given the shallow cabinets tallest first, because they would waste the most depth elsewhere.</li>` : ''}
      <li><b>Cabinets.</b> While shelves are stacked into a cabinet, it prefers shelves as deep as itself, then shelves of a family or case type it already holds. The cabinet stacks are then given cabinets in cabinet order (${esc(P.room.cabinets[0]?.id ?? '')}, ${esc(P.room.cabinets[1]?.id ?? '')}, …) sorted by family, each the shallowest free cabinet that is deep enough. Distance to the exit is not used.</li>
      <li>Inside a cylinder stack, and between same-size positions on a multi-row shelf, the busier case still goes on top or in front: this does not change the space used.</li>
    </ol>
    <p class="warn">Trade-off: busy hardware can end up far from the exit or high up, so retrieval time is usually longer than with algorithms 1 and 2. Compare the retrieval time in the Analysis tab before choosing this plan. Greedy heuristic, not a proof of the minimum possible waste.</p>`;
}

function traySection(R) {
  const trays = R.cabinets.flatMap((c) => c.shelves.flatMap((sh) => (sh.trays ?? []).map((t) => ({ ...t, cab: c.id, level: sh.level }))));
  if (!trays.length) return '';
  return `<h3>Tray boxes for small cases</h3>
    <div class="hardware-list-scroll"><table><thead><tr><th>Tray</th><th>Type</th><th>Location</th><th>Small cases</th><th>Layers</th><th>Tray volume filled</th><th>Weight</th></tr></thead><tbody>
      ${trays.sort((a, b) => a.no - b.no).map((t) => `<tr><td>T${t.no}</td><td>${esc(t.type)}</td>
        <td><button class="hardware-item-link" data-cab="${R.cabinets.find((c) => c.id === t.cab).idx}" data-algo-go="${state.algo}">${esc(t.cab)}</button> / shelf ${t.level}</td>
        <td>${t.items.length}</td><td>${t.layers}</td><td>${pct(t.fill, 0)}</td><td>${fx(t.kg, 1)} kg</td></tr>`).join('')}
    </tbody></table></div>`;
}

function caseCategorySection(planned) {
  const K = state.P.measured.caseCats;
  const reach = { S: 'Tiny', D: 'Mid-size', C: `Tiny below ${K.smallMaxL} L, otherwise Mid-size`, L: 'Large', XL: 'Large' };
  const byCat = new Map(Object.keys(CASE_CATEGORIES).map((k) => [k, []]));
  for (const c of state.caseData.cases) {
    const k = K.categorize(c);
    if (k) byCat.get(k).push(c);
  }
  return `<h3>Matched-pack handling categories (separate from catalog height classes)</h3>
    <ol>
      <li><b>D-series (D)</b>: any case whose name contains a standalone capital D (D-Box, D-Tiny, Micro-D, DDX).</li>
      <li><b>Cylinder (C)</b>: any cylindrical case.</li>
      <li><b>Small (S)</b>: other cases with a storage envelope below ${fx(K.smallMaxL, 0)} L.</li>
      <li><b>Large (L)</b> / <b>Extra-large (XL)</b>: the remaining cases, split at <b>${fx(K.xlFromL, 1)} L</b> \u2014 the ${esc(K.source)}, chosen as the two-group split with the least spread in log volume (one vote per case type, ${K.samples} types).</li>
    </ol>
    <p>These existing handling rules are applied in that order; they are not H1/H2 catalog labels. They set each box's reach zone and NIOSH horizontal distance (column \u201cReach class\u201d), and are retained so the plan does not change.</p>
    <div class="hardware-list-scroll"><table><thead><tr><th>Category</th><th>Case types (envelope litres)</th><th>Planned units</th><th>Reach class</th></tr></thead><tbody>
      ${[...byCat].map(([k, cs]) => `<tr><td>${handlingBadge(k)} ${esc(CASE_CATEGORIES[k])}</td>
        <td>${cs.sort((a, b) => K.litres(a) - K.litres(b)).map((c) => `${esc(c.name)} ${fx(K.litres(c), 1)}`).join(' \u00b7 ') || '\u2014'}</td>
        <td>${int(planned.filter((u) => u.caseCat === k).length)}</td><td>${esc(reach[k])}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function renderRowTrial() {
  const P = state.P, M = P.measured, units = M.units.filter((u) => u.active);
  return `<div class="card"><h2>Shortest-edge-out / front-row trial</h2>${caseNotice()}
    <p class="warn">Experimental dimension-only placement. Weight, reach, shelf loads, handling clearances and internal tray fit are not validated.
    Original project and source locations are unchanged. <a href="project.html?id=new-hwc-room">Open original project</a>.</p>
    <p>Pack each physical unit using its own measured or estimated dimensions, not a maximum-size class cell.
    Classes remain descriptive labels only; a shelf may mix labels. The shortest BASE edge faces the aisle and the long base edge runs into the cabinet.
    One row is allowed normally. Only units whose consistent source level ends in F/B are eligible for a two-row shelf.
    Such shelves are reserved for F/B-eligible units; front and rear rows share the cabinet depth, so two rows are never guaranteed.
    F/B is an eligibility rule, not a requirement to preserve the old front/back position.</p>
    <p>Recorded trays are grouped once using assumed Mike dimensions. Inner contents do not consume additional shelf area.
    Small cases without a tray link remain blocked, not standalone shelf placements.
    ${units.filter((u) => u.trialAssumedTray).length} active assumed trays; ${units.filter((u) => u.nestingConflict).length} have inner-envelope conflicts.
    Mike's outer height is 144 mm; several inner case heights exceed it. This trial uses an assumed external footprint only, not verified internal nesting.</p>
    <h3>Why overflow remains</h3>
    <p>${int(units.filter((u) => !u.estimated).length)} active units have measured dimensions;
    ${int(units.filter((u) => u.estimated).length)} are estimated (including assumed trays);
    ${int(units.filter((u) => u.source.includes('legacy')).length)} still use legacy shelf-density envelopes.
    These fallback estimates can be large or tall. The packed-shelf case-candidate experiment does not automatically replace them.
    Single-front-row access leaves depth unused for non-F/B units; a box needing 600 mm depth cannot form two rows in an 800 mm cabinet.
    Overflow means this greedy trial found no permitted space, not a proof of optimal packing or physical impossibility.</p>
    ${eq('w_u=\\min(a_u,b_u), \\qquad d_u=\\max(a_u,b_u), \\qquad r_u=\\cases{2 & \\text{source level ends in F/B} \\\\ 1 & \\text{otherwise}}', { tag: '(R1)', caption: 'Short-edge-out orientation is fixed. F/B permission requires all linked source locations to support it; tray source location takes precedence.' })}
    ${eq('\\sum_{u\\in S_j}w_u\\le W, \\qquad \\sum_j\\max_{u\\in S_j}d_u\\le D, \\qquad o_s=10\\left\\lceil\\frac{\\max_{u\\in s}h_u+20}{10}\\right\\rceil', { tag: '(R2)', caption: 'Each occupied row Sⱼ must fit shelf width; the row-depth maxima sum within cabinet depth. Shelf opening is based on actual placed boxes, plus the same nominal 20 mm allowance, rounded up to 10 mm.' })}
    ${eq('z_0+\\sum_{s=1}^{n}o_s+(n-1)t\\le Z', { tag: '(R3)', caption: 'All n shelf openings and intervening boards fit above the plinth. Shelves may grow when a taller box is added only if the total still fits.' })}
    ${legend([
      ['u,\\; a_u,\\; b_u,\\; h_u,\\; w_u,\\; d_u', 'Physical-unit index; supplied base sides and upright height in mm; calculated short facing edge and long depth edge in mm. Never tip a box to use its height as width.'],
      ['r_u,\\; S_j,\\; j,\\; s', 'Maximum permitted rows for a unit (1 or 2), set of units placed in row j, row index, and shelf index. Two-row shelves accept F/B units only. Empty rows contribute zero depth.'],
      ['W,\\; D,\\; Z,\\; z_0,\\; t', 'NEW cabinet internal width, depth, total height, plinth and board thickness, all mm, taken from this duplicated project layout.'],
      ['o_s,\\; n,\\; 20,\\; 10', 'Calculated shelf opening in mm, occupied shelf count, nominal 20 mm allowance and 10 mm rounding increment. No load or lifting constraint is asserted.'],
    ])}
    <p><b>Search:</b> Frequency processes hottest summed box retrievals first; Family processes families by total retrieval score, then their hottest boxes.
    Both visit cabinets by increasing access time. Within a cabinet, choose an existing permitted shelf requiring least height growth, then smallest remaining row width;
    otherwise add a new shelf if height permits. These are separate greedy plans and may house different sets.
    Configured manual slot limits only reduce placements. The minimum configured limit of all classes present on a shelf applies.
    “Occupied units” below is actual placement, not nominal spare capacity; shared mixed shelves can appear in more than one class count.</p>
    <div class="hardware-list-scroll"><table><thead><tr><th>Plan</th><th>Housed units</th><th>Housed barcodes</th><th>Overflow units</th><th>Occupied shelves</th><th>Used rear rows</th></tr></thead><tbody>
      ${algoList().map(([algo, title]) => { const R = P.results[algo]; return `<tr><td>${esc(title)}</td><td>${R.metrics.itemsHoused}</td>
        <td>${P.activeHardware.filter((i) => R.loc.cab[i] !== NOT_PLACED).length}</td><td>${Object.values(R.capacity.overflow).flat().length}</td>
        <td>${R.cabinets.reduce((n, c) => n + c.shelves.length, 0)}</td><td>${R.cabinets.reduce((n, c) => n + c.shelves.filter((s) => s.rows[1].widthMm > 0).length, 0)}</td></tr>`; }).join('')}
    </tbody></table></div>
    <h3>Overflow breakdown — ${esc(state.algo)}</h3>
    <table><thead><tr><th>Class label</th><th>Active units</th><th>Housed</th><th>Overflow</th><th>Blocked within overflow</th></tr></thead><tbody>
      ${CLASSES.map((c) => { const C = algoCap(state.algo); return `<tr><td>${pill(c)}</td><td>${P.demand[c].length}</td><td>${C.housed[c].length}</td><td>${C.overflow[c].length}</td><td>${C.overflow[c].filter((i) => M.byItem[i].blocked).length}</td></tr>`; }).join('')}
    </tbody></table>
    <h3>Blocked units</h3>${itemTable(units.filter((u) => u.blocked).map((u) => u.rep), (i) => esc(M.byItem[i].blocked))}
    <p>Use Hardware list / Find item for each box's evidence, row permission and placement; export CSV includes actual row coordinates.</p>
  </div>`;
}

function renderMeasuredClasses() {
  if (state.P.matchedPack) return renderMatchedPack();
  if (state.P.cfg.planning.volumeOnly) return renderVolumeClasses();
  const P = state.P;
  const M = P.measured;
  const active = M.units.filter((u) => u.active);
  const counts = (test) => int(active.filter(test).length);
  return `<div class="card"><h2>Size classes from measured box volumes</h2>${caseNotice()}
    <p>Three-class Jenks natural breaks minimize within-group squared deviations of log storage-envelope litres.
    Boundaries are geometric midpoints between adjacent groups; equal volumes never split.
    Source: ${esc(M.breakSource)}, ${M.breaks.samples} samples.
    <b>Tiny ≤ ${fx(M.breaks.tinyMax, 3)} L; Mid-size ≤ ${fx(M.breaks.midMax, 3)} L; Large above that.</b>
    Cylinders use diameter × diameter × height storage envelopes, not fluid volume. Dimensions are millimetres, in the recorded upright orientation.</p>
    <p>Measured package dimensions take priority, then linked case dimensions. Unmatched hardware uses an actual median-volume representative box
    from the same type + tester, then type, requiring 3 independent measured packages. The representative supplies all three dimensions together;
    no cube-root dimensions or per-member volume shares are used to invent a box.
    Missing shared-box sizes use the maximum sorted-base envelope of their members' estimates.
    Without comparable measurements, recalculated physical-unit shelf density supplies an explicitly estimated grid cell and configured height.
    Shared boxes count once; tray locations override inventory locations, and conflicting locations do not vote as reliable shelves.</p>
    <div class="kpis"><div class="kpi"><b>${counts((u) => !u.estimated)}</b><span>measured active units</span></div>
      <div class="kpi"><b>${counts((u) => u.estimated && !u.source.includes('legacy'))}</b><span>type/tester estimated units</span></div>
      <div class="kpi"><b>${counts((u) => u.source.includes('legacy'))}</b><span>shelf-density fallback units</span></div>
      <div class="kpi"><b>${int(P.activeHardware.length)}</b><span>active hardware barcodes</span></div></div>
    <h3>Effective shelf cells and lifting inputs</h3>
    <div class="hardware-list-scroll"><table><thead><tr><th>Class</th><th>Active units</th><th>Cell W × D</th><th>Rows × columns</th><th>Slots / shelf</th><th>Max box height</th><th>Opening / grip</th><th>Weight bound</th></tr></thead><tbody>
      ${CLASSES.map((c) => { const g = M.packing[c], k = P.cfg.classes[c]; return `<tr><td>${pill(c)}</td><td>${counts((u) => u.cls === c)}</td>
        <td>${fx(g.widthMm, 1)} × ${fx(g.depthMm, 1)} mm</td><td>${g.rows} × ${g.columns}</td><td>${P.cap[c]}</td><td>${fx(g.heightMm, 0)} mm</td>
        <td>${k.clearMm} / ${k.gripMm} mm</td><td>${k.maxKg} kg</td></tr>`; }).join('')}
    </tbody></table></div>
    <p>Each class cell uses the largest short side, long side and height among its eligible unblocked boxes. Rotate bases 90° for the best uniform grid;
    no tipping or stacking. If a combined envelope cannot fit although individual boxes can, allocate one whole shelf per box.
    Manual capacity overrides may reduce but never increase the dimensional grid.
    Openings are at least the largest box height + 20 mm, rounded up to 10 mm, and never below configured openings.
    Grip height is conservatively at least the box height; weight bounds are never reduced below configured assumptions and include recorded package weights.
    Fit-all cannot shrink below these openings. Classes are size groups, not measured weight labels.</p>
    <p class="warn">Conservative uniform cells can leave substantial overflow; this is not optimal mixed-box packing.
    Unknown weights remain configured assumptions. Tray outer dimensions, shelf load ratings and required handling/aisle clearances are not verified.
    Conflicting active/excluded package membership, out-of-scope members, invalid package dimensions and oversized boxes remain explicit overflow.
    This is a proposed plan only: WS Hardware Map locations are not modified.</p>
  </div>`;
}

function renderMeasuredCapacity() {
  if (state.P.matchedPack) return renderMatchedPack();
  if (state.P.rowTrial) return renderRowTrial();
  const P = state.P;
  return `<div class="card"><h2>Box-aware capacity and reassignment</h2>
    <p>One shared package consumes one slot, not one slot per barcode. Eligible units are ranked by 1 + summed active member retrieval scores.
    Frequency/family use the same shelf-profile mix: exhaustive single/two-profile mixes followed by improving block exchanges.
    ${P.cfg.planning.volumeOnly ? 'Profiles use dimension-only maximal shelf-count combinations across the full cabinet height; no reach, weight or lifting restrictions are applied.' : 'Floor-reachable shelves are allocated first, then staircase top-ups.'}
    Blocked units are not placed, even when nominal slots remain.</p>
    ${P.cfg.planning.volumeOnly ? spaceRuleEquations() : ''}
    ${eq('S_k = \\sum_p x_p n_{pk}, \\qquad C_k = c_k S_k, \\qquad H_k = \\min(D_k,C_k)', { tag: '(C1)', caption: 'xₚ cabinets use profile p; nₚₖ is its shelf count, cₖ slots per shelf, Dₖ eligible unblocked demand, Hₖ housed units. Blocked units are added to reported demand/overflow afterwards.' })}
    ${eq('\\max_x \\left[\\sum_k \\sum_{r=1}^{H_k} (1+f_{kr}) + 10^{-6}\\min\\left(100,\\min_{k:D_k>0}\\frac{C_k}{D_k}\\right)\\right], \\qquad \\sum_p x_p = N,\\quad x_p \\in \\mathbb{Z}_{\\ge 0}', { tag: '(C2)', caption: 'Search for a cabinet-profile mix maximizing housed value: each class stream is sorted by 1 + summed active retrieval score. A tiny secondary term balances spare capacity. Exhaustive single/two-profile mixes plus improving block exchanges are a heuristic, not a proof of global optimum.' })}
    <h4>Parameters in C1–C2</h4>
    ${legend([
      ['k,\\; p,\\; x_p,\\; n_{pk}', 'Planning class, candidate profile, integer number of cabinets assigned profile p, and integer class-k shelves in that profile. x is the profile-mix decision searched by the planner.'],
      ['N,\\; c_k,\\; S_k,\\; C_k', 'Configured/layout cabinet count; effective whole-box slots per class-k shelf; calculated total class-k shelves; calculated class-k slots. Effective capacity includes conservative-grid/fallback rules and any manual reduction.'],
      ['D_k,\\; H_k,\\; r,\\; f_{kr}', 'Eligible unblocked class demand in physical units; calculated housed count; rank within the class stream sorted by 1 + retrieval score; and summed active retrieval score of that ranked box, in retrievals/year. Reported demand also adds blocked units after selection.'],
      ['10^{-6},\\; 100', 'Fixed tie-break scale and cap. The minimum capacity/demand ratio across nonempty classes rewards balanced spare capacity, capped at 100 before multiplication. This is an algorithmic ranking score, not physical volume.'],
      ['\\mathbb{Z}_{\\ge 0}', 'Non-negative integers: fractional or negative cabinet allocations are not permitted.'],
    ])}
    ${algoList().map(([algo, title]) => { const C = algoCap(algo); return `<h3>${esc(title)}</h3>
      <div class="hardware-list-scroll"><table><thead><tr><th>Class</th><th>Demand units</th><th>Slots / shelf</th><th>Shelves</th><th>Slots</th><th>Housed units</th><th>Overflow units</th></tr></thead><tbody>
      ${CLASSES.map((c) => `<tr><td>${pill(c)}</td><td>${int(P.demand[c].length)}</td><td>${P.cap[c]}</td><td>${C.shelves[c]}</td><td>${int(C.slots[c])}</td><td>${int(C.housed[c].length)}</td><td>${int(C.overflow[c].length)}</td></tr>`).join('')}</tbody></table></div>
      <p>Profiles: ${C.mix.map((m) => `${esc(m.profile.code)} × ${m.count}`).join(' · ')}</p>`; }).join('')}
    <p>Class capacities are conservative whole-box grid counts, not median historical hardware counts. Fit-all minimizes overflow within the generated
    class profiles, then lift-assist usage and retrieval penalties; it does not guarantee everything fits or global optimality.
    Overflow and its per-box reasons are available in Hardware list and Find item.</p>
    <h3>Blocked boxes (${P.measured.units.filter((u) => u.active && u.blocked).length})</h3>
    ${itemTable(P.measured.units.filter((u) => u.active && u.blocked).map((u) => u.rep), (i) => esc(P.measured.byItem[i].blocked))}
  </div>`;
}

function renderMeasuredAlgorithms() {
  if (state.P.matchedPack) return renderMatchedPack();
  if (state.P.rowTrial) return renderRowTrial();
  const P = state.P;
  return `<div class="card"><h2>Box-aware placement algorithms</h2>
    <p>These equations describe the active new-room placement model.
    <button data-algorithm-tab="packed">Current HWC packed-shelf equations (P1–P5)</button>
    describe the newer source-shelf experiment, which is analysis only and does not change these assignments.</p>
    <h3>Retrieval and placement equations</h3>
    ${eq(`r_i = ${WINDOW_TEX[P.cfg.frequency.window] ?? WINDOW_TEX.blend}`, { tag: '(A1)', caption: 'Per-barcode retrieval score using the selected retrieval window; retain all source counts.' })}
    ${eq('f_u = \\sum_{i \\in B_u^{\\text{active}}} r_i, \\qquad w_u = 1+f_u', { tag: '(A2)', caption: 'Sum active member scores for one physical box u. B is its member-barcode set. Capacity selection uses w; placement frequency ordering uses f. Every active shared member receives the same slot.' })}
    ${eq('\\theta_j = \\frac{2d_j}{v} + \\mu_j t_c + t_p', { tag: '(A3)', caption: 'Cabinet round-trip access seconds: one-way walk distance d in metres, walk speed v in m/s, carriage moves μ, seconds per move t꜀, and configured picking seconds tₚ.' })}
    ${P.cfg.planning.volumeOnly ? eq('\\theta_u = \\theta_{j(u)}, \\qquad \\bar{\\theta} = \\frac{\\sum_{u \\in H} f_u\\theta_u}{\\sum_{u \\in H} f_u}, \\qquad T_{\\text{year}} = \\frac{\\sum_{u \\in H} f_u\\theta_u}{3600}', { tag: '(A4)', caption: 'SPACE ONLY: H is housed physical units. Weighted access is seconds; annual operator time is hours. A zero total retrieval score displays weighted access 0. No vertical, staircase or lift-assist delay is evaluated; this does not imply safe handling.' }) : ''}
    <h4>Parameters in A1–A4</h4>
    ${legend([
      ['i,\\; r_i,\\; R_i^{\\text{1m}},\\; R_i^{\\text{1y}},\\; R_i^{\\text{3y}},\\; R_i^{\\text{5y}},\\; R_i^{\\text{all}}', 'Barcode index; calculated annualized retrieval score; and recorded retrieval counts for the last month, year, three years, five years, or all time. The selected window determines which counts enter A1. All-time mode is a lifetime count used as a score, not a verified annual retrieval rate; annual time then remains a score-based proxy.'],
      ['0.7,\\; 0.3,\\; 12,\\; 3,\\; 5', 'When present in A1: fixed blend constants 70% last year / 30% three-year annual average; monthly annualization factor 12; three-/five-year divisors 3 and 5. Only the currently selected formula applies.'],
      ['u,\\; B_u^{\\text{active}},\\; f_u,\\; w_u', 'Physical-box identifier; set of its active member barcodes; summed member retrieval score; capacity-ranking value 1 + that score. The added 1 rewards housing a box even if it has no retrievals. w is a selection score, not weight in kg.'],
      ['j,\\; j(u),\\; \\theta_j,\\; \\theta_u', 'Cabinet identifier; cabinet assigned to box u; calculated round-trip cabinet access in seconds; and the box access time in seconds. In space-only mode these two times are equal.'],
      ['d_j,\\; v,\\; \\mu_j,\\; t_c,\\; t_p', 'One-way route distance to cabinet j in metres (layout-calculated), configured walking speed in m/s, calculated carriage-move count, configured seconds per carriage move, and configured picking seconds per retrieval. v here means walking speed, not box volume vᵤ. The factor 2 accounts for walking there and back.'],
      ['H,\\; \\bar{\\theta},\\; T_{\\text{year}},\\; 3600', 'Set of housed physical boxes; retrieval-weighted mean access in seconds; calculated annual operator-hours proxy; and seconds per hour. Only housed boxes contribute. The zero-retrieval denominator case displays 0; overflow retrievals are not included.'],
    ])}
    <p><b>Frequency:</b> rank physical boxes by summed active member retrievals, visit cabinets by round-trip access time,
    ${P.cfg.planning.volumeOnly ? 'and assign dimension-only shelves. Vertical shelf ordering is a placement heuristic, not verified reach or lifting suitability.' : 'and put hotter boxes on floor-reachable shelves closest to elbow height before using staircase shelves.'}</p>
    <p><b>Family:</b> group storage units by their representative barcode's family and platform. The representative is the first active scoped package member.
    Mixed-family boxes remain together; the representative family controls placement. Shared members can always be found by their own barcodes.</p>
    ${P.cfg.planning.volumeOnly ? '<p><b>Fit-all / lift-assist comparison is deferred:</b> space-only mode shows Frequency and Family on the same dimension-only profile mix. No weight-based assist tier is calculated. Space optimization is still a conservative uniform-cell heuristic.</p>' : `<p><b>Fit-all:</b> design a separate whole-cabinet profile mix with the same dimensional cells and opening minima.
    Prefer less overflow, then fewer used lift-assist shelves, then smaller retrieval penalties.
    The dynamic program caps state dimensions at reachable shelf counts, followed by exchanges of up to three cabinet profiles.
    This is a heuristic profile search, not proof of optimal physical packing.
    Lift-assist shelves are explicitly marked and require assistance; estimated dimensions do not become verified measurements.</p>`}
    <div class="hardware-list-scroll"><table><thead><tr><th>Algorithm</th><th>Housed storage units</th><th>Housed active barcodes</th><th>Overflow units</th><th>Weighted access</th><th>Operator hours/year</th><th>Assist units</th></tr></thead><tbody>
      ${algoList().map(([algo, title]) => { const R = P.results[algo]; return `<tr><td>${esc(title)}</td><td>${int(R.metrics.itemsHoused)}</td>
        <td>${int(P.activeHardware.filter((i) => R.loc.cab[i] !== NOT_PLACED).length)}</td>
        <td>${int(Object.values(algoCap(algo).overflow).flat().length)}</td><td>${fx(R.metrics.weightedSec, 2)} s</td><td>${fx(R.metrics.operatorHoursPerYear, 1)}</td><td>${int(R.metrics.assistItems)}</td></tr>`; }).join('')}
    </tbody></table></div>
    <p>All algorithms preserve shared boxes and exclude blocked boxes. No algorithm writes these proposed locations back to the source inventory.
    Family metrics use representative storage-unit families; retrieval time uses summed active member scores.</p>
  </div>`;
}

function renderClasses() {
  if (state.P.measured) return renderMeasuredClasses();
  const P = state.P;
  const C = P.classification;
  const nb = C.natural;
  const srcCount = {};
  C.result.forEach((r) => (srcCount[r.src] = (srcCount[r.src] ?? 0) + 1));
  const activeBy = { L: 0, M: 0, T: 0 };
  P.active.forEach((i) => activeBy[P.cls[i]]++);
  const allBy = { L: 0, M: 0, T: 0 };
  P.cls.forEach((c) => allBy[c]++);
  const typeRows = new Map();
  P.active.forEach((i) => {
    const t = P.items[i].type;
    if (!typeRows.has(t)) typeRows.set(t, { L: 0, M: 0, T: 0, n: 0 });
    const r = typeRows.get(t);
    r[P.cls[i]]++;
    r.n++;
  });
  const w = P.cfg.classes;
  return `
  <div class="card">
    <h2>Step 1 · Size class from shelf density</h2>
    <ol class="steps">
      <li>For every old shelf level (cabinet + drawer code such as <code>WS3/5</code> or <code>WS21/2F</code>), count the hardware stored on it. That covers ${int(C.shelves.length)} shelves. All statuses are counted, because obsolete items still take up shelf space.</li>
      <li>Shelves holding fewer than ${P.cfg.classify.minShelfItems} items are too sparse to judge item size and are skipped (${int(C.shelves.filter((s) => !s.reliable).length)} shelves).</li>
      <li><b>Large</b> = fewer than <b>${C.largeBelow}</b> items per shelf (your rule). This is confirmed by the Hardware Map packaging data: every weighed item (cases of 7.7–8.8 kg, 515–570 mm tall) sits on shelves holding 7–18 items.</li>
      <li>The remaining shelves (≥ ${C.largeBelow}) form two clusters, so a 2-class Jenks natural break on log(count) separates them. Result: <b>Mid-size = ${C.largeBelow}–${C.tinyFrom - 1}</b>, <b>Tiny ≥ ${C.tinyFrom}</b>${nb ? `. The split falls between ${nb.lower} and ${nb.upper} items, and the goodness of variance fit is ${fx(nb.gvf, 2)}.` : ' (fallback)'}</li>
      <li>Each item inherits its shelf's class. Some items have no usable shelf: cabinet O uses drawer code “O”, others are on sparse shelves. Those get the majority class of the same <i>hardware type + tester</i>, falling back to type alone. A tie goes to the heavier class, the safer choice for lifting.</li>
    </ol>
    <div class="kpis">${CLASSES.map((c) => `<div class="kpi"><b>${int(activeBy[c])}</b><span>${pill(c)} active (${int(allBy[c])} incl. excluded)</span></div>`).join('')}
      ${Object.entries(srcCount).map(([k, v]) => `<div class="kpi"><b>${int(v)}</b><span>class via ${esc(k)}</span></div>`).join('')}</div>
  </div>
  <div class="card">
    <h3>The equations</h3>
    ${eq('\\rho_s = \\left|\\, \\{\\, i : \\mathrm{shelf}(i) = s \\,\\} \\,\\right| , \\qquad s \\text{ is reliable} \\iff \\rho_s \\ge m', { tag: '(1.1)', caption: 'Shelf density: the number of items stored on old shelf level s.' })}
    ${eq('k(s) = \\cases{ \\text{Large} & \\rho_s < \\tau_L \\\\ \\text{Mid-size} & \\tau_L \\le \\rho_s < \\tau_T \\\\ \\text{Tiny} & \\rho_s \\ge \\tau_T }', { tag: '(1.2)', caption: `Size class of a shelf; with the current data τ<sub>L</sub> = ${C.largeBelow} and τ<sub>T</sub> = ${C.tinyFrom}.` })}
    ${eq('\\kappa^* = \\argmin_{\\kappa} \\left[ \\sum_{i \\le \\kappa} \\left( y_i - \\bar{y}_{1..\\kappa} \\right)^2 + \\sum_{i > \\kappa} \\left( y_i - \\bar{y}_{\\kappa+1..N} \\right)^2 \\right] , \\qquad y_i = \\ln \\rho_{(i)}', { tag: '(1.3)', caption: 'Natural break (2-class Jenks) on the log densities of the reliable shelves with ρ ≥ τ<sub>L</sub>, sorted ascending.' })}
    ${eq('\\tau_T = \\min\\left( \\rho_{(\\kappa^*+1)} ,\\; \\max\\left( \\rho_{(\\kappa^*)} + 1 ,\\; \\left\\lceil \\sqrt{\\rho_{(\\kappa^*)} \\, \\rho_{(\\kappa^*+1)}} \\right\\rceil \\right) \\right)', { tag: '(1.4)', caption: nb ? `Threshold at the geometric midpoint of the two clusters: ρ<sub>(κ*)</sub> = ${nb.lower}, ρ<sub>(κ*+1)</sub> = ${nb.upper} → τ<sub>T</sub> = ${C.tinyFrom}.` : 'Fallback value used: no break could be computed.' })}
    ${eq('\\mathrm{GVF} = 1 - \\frac{\\mathrm{SSE}_{\\text{within}}}{\\mathrm{SSE}_{\\text{total}}}' + (nb ? ` = ${fx(nb.gvf, 2)}` : ''), { tag: '(1.5)', caption: 'Goodness of variance fit of the break (1 = perfect separation).' })}
    ${eq('c_k = \\median\\left\\{ \\rho_s : k(s) = k \\right\\} \\qquad k \\in \\{ L, M, T \\}', { tag: '(1.6)', caption: `Items per new shelf of class k: ${CLASSES.map((c) => `c<sub>${c}</sub> = ${P.cap[c]}`).join(', ')} (can be overridden in Parameters).` })}
    ${legend([
      ['\\rho_s', 'items on old shelf level s (shelf density)'],
      ['m', `minimum items for a reliable shelf (now ${P.cfg.classify.minShelfItems})`],
      ['\\tau_L ,\\ \\tau_T', 'Large threshold (your rule) and Mid/Tiny threshold (from the data)'],
      ['\\kappa^* ,\\ y_i', 'best split position and the log density of the i-th smallest shelf'],
      ['c_k', 'capacity: items per shelf of size class k'],
    ])}
  </div>
  <div class="grid2">
    <div class="card"><h3>Distribution of items per shelf (log scale)</h3>${histogramSvg()}</div>
    <div class="card"><h3>Class summary</h3>
      <table><thead><tr><th>Class</th><th>Assumed weight</th><th class="num">Shelves</th><th class="num">Items/shelf p25–p75</th><th class="num">Median → capacity</th></tr></thead><tbody>
      ${CLASSES.map((c) => {
        const s = C.classStats[c];
        return `<tr><td>${pill(c)}</td><td>${c === 'T' ? `< ${w[c].maxKg} kg (mostly < 1)` : `${w[c].minKg}–${w[c].maxKg} kg`}</td><td class="num">${s.shelves}</td><td class="num">${fx(s.p25, 0)}–${fx(s.p75, 0)}</td><td class="num">${fx(s.p50, 0)} → <b>${P.cap[c]}</b>/shelf</td></tr>`;
      }).join('')}</tbody></table>
      <p class="muted">The median density of each class is used as the new shelf capacity (items per 1100 mm shelf). You can override it in Settings. As a check, Large cases are 90–115 mm thick, so a 1060 mm usable width fits about 10–12 of them.</p>
      <h3>Active items by hardware type</h3>
      <div class="scroll" style="max-height:260px"><table><thead><tr><th>Type</th><th class="num">Large</th><th class="num">Mid</th><th class="num">Tiny</th></tr></thead><tbody>
      ${[...typeRows].sort((a, b) => b[1].n - a[1].n).map(([t, r]) => `<tr><td>${esc(t)}</td>${CLASSES.map((c) => `<td class="num">${r[c] || ''}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>
    </div>
  </div>
  <div class="card"><h3>Trend by old cabinet: items per level, coloured by class (grey = sparse)</h3>${trendGrid()}</div>`;
}

function histogramSvg() {
  const C = state.P.classification;
  const vals = C.shelves.map((s) => s.count);
  const lo = Math.log(1);
  const hi = Math.log(Math.max(320, ...vals) + 1);
  const bins = 30;
  const counts = new Array(bins).fill(0);
  const clsOf = new Array(bins).fill(null);
  for (const s of C.shelves) {
    const b = Math.min(bins - 1, Math.floor(((Math.log(s.count) - lo) / (hi - lo)) * bins));
    counts[b]++;
  }
  for (let b = 0; b < bins; b++) {
    const mid = Math.exp(lo + ((b + 0.5) / bins) * (hi - lo));
    clsOf[b] = mid < state.P.cfg.classify.minShelfItems ? null : mid < C.largeBelow ? 'L' : mid < C.tinyFrom ? 'M' : 'T';
  }
  const W = 560;
  const Hh = 230;
  const pad = 32;
  const maxC = Math.max(...counts);
  const xOf = (v) => pad + ((Math.log(v) - lo) / (hi - lo)) * (W - pad - 10);
  const bw = (W - pad - 10) / bins;
  const parts = [`<svg viewBox="0 0 ${W} ${Hh + 40}" width="100%">`];
  counts.forEach((c, b) => {
    const h = (c / maxC) * Hh;
    parts.push(`<rect x="${pad + b * bw + 1}" y="${Hh - h + 8}" width="${bw - 2}" height="${h}" fill="${clsOf[b] ? CLS_COLOR[clsOf[b]] : '#cbd5e1'}"><title>${c} shelves</title></rect>`);
  });
  for (const [v, t] of [[C.largeBelow, `${C.largeBelow} (Large below)`], [C.tinyFrom, `${C.tinyFrom} (natural break)`]]) {
    parts.push(`<line x1="${xOf(v)}" x2="${xOf(v)}" y1="4" y2="${Hh + 10}" stroke="#0f172a" stroke-dasharray="4 3"/><text x="${xOf(v) + 4}" y="16" font-size="11">${t}</text>`);
  }
  for (const v of [1, 2, 5, 10, 20, 50, 100, 200, 300]) {
    parts.push(`<text x="${xOf(v)}" y="${Hh + 26}" font-size="10" text-anchor="middle" fill="#64748b">${v}</text>`);
  }
  parts.push(`<text x="${W / 2}" y="${Hh + 38}" font-size="10" text-anchor="middle" fill="#64748b">items on one shelf level (log scale) · bar = number of shelves</text></svg>`);
  return parts.join('');
}

function trendGrid() {
  const C = state.P.classification;
  const by = new Map();
  for (const s of C.shelves) {
    if (!by.has(s.cab)) by.set(s.cab, []);
    by.get(s.cab).push(s);
  }
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const cabs = [...by.keys()].sort((a, b) => (a.startsWith('WS') === b.startsWith('WS') ? natural(a, b) : a.startsWith('WS') ? -1 : 1));
  return `<div class="trend">${cabs
    .map(
      (c) => `<div><b>${esc(c)}</b></div><div class="cells">${by
        .get(c)
        .sort((a, b) => natural(a.dr, b.dr))
        .map((s) => `<span class="cell ${s.cls ? '' : 'sparse'}" style="${s.cls ? `background:${CLS_COLOR[s.cls]}` : ''}" title="${esc(c)}/${esc(s.dr)}: ${s.count} items">${esc(s.dr)}:${s.count}</span>`)
        .join('')}</div>`,
    )
    .join('')}</div>`;
}

/* ---- lifting */

function renderLifting() {
  if (state.P.matchedPack) return renderMatchedPack();
  if (state.P.rowTrial) return renderRowTrial();
  if (state.P.cfg.planning.volumeOnly) return `<div class="card"><h2>Dimension-only shelves — lifting validation deferred</h2>
    <p class="warn">Weight, NIOSH lifting, operator reach, staircase and lift-assist rules are not evaluated in volume/space-only mode.
    No shelf is certified safe for physical retrieval. Restore lifting checks in Parameters after weights and handling requirements are assigned.</p>
    <p>Enumerate physically maximal L/M/T shelf-count combinations within cabinet height, plinth and board thickness.
    Each count combination has one L-then-M-then-T stack; the order is a visualization convention, not a safety recommendation.
    Openings use max assigned box height + 20 mm rounded up to 10 mm. No 320 mm Tiny minimum is imposed.
    ${state.P.ergo.profiles.length} dimension-only profiles are available to the capacity search.</p>
    ${renderVolumeClasses()}</div>`;
  const P = state.P;
  const lm = P.ergo.landmarks;
  const cfg = P.cfg;
  const used = new Map();
  const usedExt = new Map();
  for (const m of P.capacity.mix) {
    used.set(m.profile.floorId ?? m.profile.id, (used.get(m.profile.floorId ?? m.profile.id) ?? 0) + m.count);
    usedExt.set(m.profile.floorId ?? m.profile.id, m.profile.code);
  }
  const bands = Object.fromEntries(CLASSES.map((c) => [c, allowedBands(c, cfg, lm)]));
  const stairOn = !!cfg.stair?.enabled;
  const stairBands = Object.fromEntries(CLASSES.map((c) => [c, stairOn && cfg.stair.classes.includes(c) ? allowedBands(c, cfg, lm, 0.5, { stair: true }) : []]));
  return `
  <div class="card">
    <h2>Step 2 · OSHA lifting limits → which shelf stacks are allowed</h2>
    <p>OSHA has no fixed weight limit. Its Technical Manual (Section VII, Ch. 1) evaluates lifting with the <b>Revised NIOSH Lifting Equation</b>. Each shelf is checked for the heaviest item of its class, at the hand height where the operator grips it:</p>
    ${eq('V = \\frac{z + g_k}{10} \\quad [\\mathrm{cm}]', { tag: '(2.1)', caption: 'Hand height when lifting from a shelf whose surface is at height z (mm); g<sub>k</sub> is the grip height of class k above the shelf.' })}
    ${eq('\\mathrm{RWL} = \\mathrm{LC} \\cdot \\mathrm{HM} \\cdot \\mathrm{VM} \\cdot \\mathrm{DM} \\cdot \\mathrm{AM} \\cdot \\mathrm{FM} \\cdot \\mathrm{CM} , \\qquad \\lambda = \\frac{w_k^{\\max}}{\\mathrm{RWL}} \\le \\lambda_{\\max}', { tag: '(2.2)', caption: `Recommended weight limit and lifting index λ; λ<sub>max</sub> = ${cfg.niosh.maxLI}.` })}
    <table class="mtable"><thead><tr><th>Factor</th><th>Equation</th><th>Value used here</th></tr></thead><tbody>
      <tr><td>Load constant</td><td>${tex('\\mathrm{LC} = 23\\ \\mathrm{kg}')}</td><td>${tex(`\\mathrm{LC} = ${cfg.niosh.lcKg}`)}</td></tr>
      <tr><td>Horizontal</td><td>${tex('\\mathrm{HM} = \\frac{25}{h} ,\\quad 25 \\le h \\le 63\\ \\mathrm{cm}')}</td><td>${tex(`h = ${cfg.classes.L.hCm}`)} (Large/Mid), ${tex(`${cfg.classes.T.hCm}`)} (Tiny)</td></tr>
      <tr><td>Vertical</td><td>${tex('\\mathrm{VM} = 1 - 0.003 \\left| V - V_0 \\right| ,\\quad 0 \\le V \\le 175')}</td><td>${tex(`V_0 = h_{\\text{knuckle}} = ${fx(lm.knuckle)}\\ \\mathrm{cm}`)}</td></tr>
      <tr><td>Distance</td><td>${tex('\\mathrm{DM} = 0.82 + \\frac{4.5}{D} ,\\quad D = \\max\\left( 25 , \\left| V - V_d \\right| \\right)')}</td><td>${tex(`V_d = ${cfg.niosh.destinationCm}\\ \\mathrm{cm}`)} (trolley / bench)</td></tr>
      <tr><td>Asymmetry</td><td>${tex('\\mathrm{AM} = 1 - 0.0032\\, \\alpha')}</td><td>${tex(`\\alpha = ${cfg.niosh.asymmetryDeg}°`)}</td></tr>
      <tr><td>Frequency</td><td>${tex('\\mathrm{FM}')} from the NIOSH table</td><td>${tex(`\\mathrm{FM} = ${cfg.niosh.fm}`)}</td></tr>
      <tr><td>Coupling</td><td>${tex('\\mathrm{CM} \\in \\{ 1.00 ,\\ 0.95 ,\\ 0.90 \\}')} good / fair / poor</td><td>${esc(cfg.niosh.coupling)}</td></tr>
    </tbody></table>
    ${eq('\\mathrm{allowed}(z, k) \\iff h_k^{\\text{low}} \\le V \\le h_k^{\\text{high}} \\;\\land\\; \\lambda \\le \\lambda_{\\max} \\;\\land\\; z + o_k \\le Z', { tag: '(2.3)', caption: 'A shelf at surface height z may hold class k only if the hand height is inside the class zone, the lifting index is acceptable and the opening fits in the cabinet (Z = cabinet height).' })}
    ${eq('h_x = r_x \\cdot H , \\qquad z_1 = z_0 , \\qquad z_{j+1} = z_j + o_{k_j} + t', { tag: '(2.4)', caption: 'Body landmarks scale with stature H; a profile stacks shelves upward from the plinth z<sub>0</sub>, each adding its opening o<sub>k</sub> plus the board thickness t.' })}
    ${eq('\\mathrm{stair}(z, k) \\iff k \\in K_{\\text{stair}} \\;\\land\\; V > h_k^{\\text{high}} \\;\\land\\; h_k^{\\text{low}} \\le V - s \\le h_k^{\\text{high}} \\;\\land\\; \\lambda(V - s) \\le \\lambda_{\\max} \\;\\land\\; z + o_k \\le Z', { tag: '(2.5)', caption: stairOn ? `Staircase shelf: too high from the floor, but safe from a step of height s = ${fx(cfg.stair.stepCm, 0)} cm. Allowed classes K<sub>stair</sub> = {${cfg.stair.classes.map((c) => esc(cfg.classes[c].label)).join(', ') || 'none'}}. Staircase shelves only fill the space above a profile’s floor shelves.` : 'Staircase is switched off in Parameters, so the space above normal reach stays empty.' })}
    ${legend([
      ['z ,\\ g_k ,\\ o_k', 'shelf surface height, grip height and shelf opening of class k (mm)'],
      ['w_k^{\\max}', `heaviest item checked for class k (${CLASSES.map((c) => `${cfg.classes[c].maxKg} kg`).join(' / ')})`],
      ['\\lambda ,\\ \\lambda_{\\max}', 'lifting index and its acceptance limit'],
      ['H ,\\ r_x ,\\ h_x', `operator stature (${lm.stature} cm), landmark ratio, landmark height`],
      ['V_0 ,\\ V_d', 'optimum lifting height (knuckle) and destination height'],
      ['\\alpha', 'trunk twist angle (degrees)'],
      ['Z ,\\ z_0 ,\\ t', `cabinet height (${cfg.cabinet.heightMm} mm), lowest shelf (${cfg.cabinet.plinthMm} mm), board thickness (${cfg.cabinet.shelfMm} mm)`],
      ['s ,\\ K_{\\text{stair}}', 'step height of the staircase and the size classes allowed on staircase shelves'],
    ])}
    <p class="muted">NIOSH is undefined above V = 175 cm. Only Tiny classes with a weight bound ≤ 2 kg use the reach-only exception there; heavier classes cannot bypass the lifting check.</p>
    <p>Classic storage guidance is also applied as hard zones: heavy items only between knee and shoulder, mid-size items no higher than eye level, and tiny items anywhere within overhead reach.</p>
  </div>
  <div class="grid2">
    <div class="card"><h3>Operator ${lm.stature} cm: body landmarks</h3>
      <table><tbody>${['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach'].map((k) => `<tr><td>${LANDMARK_LABELS[k]}</td><td class="num">${fx(lm[k])} cm</td><td class="muted">${fx(cfg.operator.ratios[k], 3)} × stature</td></tr>`).join('')}</tbody></table>
      <h3>Per-class rule and resulting allowed hand height</h3>
      <table><thead><tr><th>Class</th><th>Checked at</th><th>Zone</th><th>H</th><th>Opening / grip</th><th>Allowed hand height</th><th>From the staircase</th></tr></thead><tbody>
      ${CLASSES.map((c) => {
        const k = cfg.classes[c];
        const [a, b] = cfg.zones[c];
        return `<tr><td>${pill(c)}</td><td>${k.maxKg} kg</td><td>${LANDMARK_LABELS[a]} → ${LANDMARK_LABELS[b]}</td><td>${k.hCm} cm</td><td>${k.clearMm} / ${k.gripMm} mm</td><td><b>${bands[c].map(([x, y]) => `${fx(x, 0)}–${fx(y, 0)} cm`).join(', ') || 'none'}</b></td><td>${stairBands[c].length ? `<b>${stairBands[c].map(([x, y]) => `${fx(x, 0)}–${fx(y, 0)} cm`).join(', ')}</b>` : '<span class="muted">not allowed</span>'}</td></tr>`;
      }).join('')}</tbody></table>
      <p class="muted">Shelf surface range = allowed hand height − grip height. For example, a Large case gripped by its top handle (${cfg.classes.L.gripMm} mm above the shelf) must sit on a surface between ${bands.L[0] ? `${fx(Math.max(0, bands.L[0][0] * 10 - cfg.classes.L.gripMm), 0)} and ${fx(bands.L[0][1] * 10 - cfg.classes.L.gripMm, 0)}` : '—'} mm.</p>
    </div>
    <div class="card"><h3>Allowed zones (cm)</h3>${zonesSvg(bands, stairBands)}</div>
  </div>
  <div class="card">
    <h3>Shelf profiles (stacks from bottom to top): ${P.ergo.stacksEnumerated} safe stacks enumerated → ${P.ergo.countVectors} distinct mixes → ${P.ergo.profiles.length} Pareto-optimal profiles</h3>
    <p class="muted">Starting at the ${cfg.cabinet.plinthMm} mm plinth, a depth-first search adds a Large, Mid or Tiny shelf whenever that shelf passes every rule. Each shelf adds its opening plus a ${cfg.cabinet.shelfMm} mm board, and the stack must stay within the ${cfg.cabinet.heightMm} mm cabinet. A profile is dropped if another one has at least as many shelves of every class.${stairOn ? ' Above each profile, the free space can then be topped up with staircase shelves (lower-case letters, e.g. <b>t</b> = Tiny from the step); the capacity plan picks the top-up.' : ''}</p>
    <div style="display:flex;flex-wrap:wrap;gap:12px">${P.ergo.profiles
      .map((p) => {
        const tops = (p.extensions ?? []).filter((e) => e.code).map((e) => e.code);
        return `<div style="width:190px;text-align:center">${miniProfileSvg(p)}<div><b>${p.code}</b> ${used.get(p.id) ? `<span class="pill grey">×${used.get(p.id)} in plan${usedExt.get(p.id) !== p.code ? ` as ${esc(usedExt.get(p.id))}` : ''}</span>` : ''}</div><div class="muted">L${p.counts.L} M${p.counts.M} T${p.counts.T} · max LI ${fx(p.maxLi, 2)} · top ${p.unusedTopMm} mm unused${stairOn ? ` · staircase top-ups: ${tops.length ? tops.map(esc).join(', ') : 'none fit'}` : ''}</div></div>`;
      })
      .join('')}</div>
  </div>`;
}

function zonesSvg(bands, stairBands = {}) {
  const lm = state.P.ergo.landmarks;
  const topCm = state.P.cfg.cabinet.heightMm / 10;
  const Hc = Math.max(250, Math.ceil(topCm / 50) * 50);
  const k = 350 / Hc;
  const y = (cm) => 10 + (Hc - cm) * k;
  const parts = [`<svg viewBox="0 0 530 ${Hc * k + 30}" width="100%">`];
  CLASSES.forEach((c, i) => {
    const x = 70 + i * 90;
    parts.push(`<text x="${x + 30}" y="${y(0) + 16}" text-anchor="middle" font-size="12">${label(c)}</text>`);
    for (const [a, b] of bands[c]) parts.push(`<rect x="${x}" y="${y(Math.min(b, Hc))}" width="60" height="${(Math.min(b, Hc) - a) * k}" fill="${CLS_COLOR[c]}" opacity=".75"/>`);
    for (const [a, b] of stairBands[c] ?? []) {
      const top = Math.min(b, topCm);
      if (top > a) parts.push(`<rect x="${x}" y="${y(top)}" width="60" height="${(top - a) * k}" fill="${CLS_COLOR[c]}" opacity=".3" stroke="${CLS_COLOR[c]}" stroke-dasharray="4 3"/><text x="${x + 30}" y="${y(top) + 14}" font-size="10" text-anchor="middle" fill="#7c2d12">🪜 stair</text>`);
    }
  });
  parts.push(`<rect x="60" y="${y(topCm)}" width="290" height="${topCm * k}" fill="none" stroke="#334155" stroke-dasharray="2 2"/><text x="355" y="${y(topCm) + 4}" font-size="10">cabinet top ${fx(topCm, 0)}</text>`);
  for (const key of ['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach']) {
    parts.push(`<line x1="40" x2="350" y1="${y(lm[key])}" y2="${y(lm[key])}" stroke="#7c3aed" stroke-dasharray="3 3"/><text x="355" y="${y(lm[key]) + 4}" font-size="10" fill="#7c3aed">${LANDMARK_LABELS[key]} ${fx(lm[key], 0)}</text>`);
  }
  for (let v = 0; v <= Hc; v += 50) parts.push(`<text x="30" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="#64748b">${v}</text>`);
  parts.push('</svg>');
  return parts.join('');
}

function miniProfileSvg(p) {
  const H = state.P.cfg.cabinet.heightMm;
  const k = 0.08;
  const y = (mm) => 4 + (H - mm) * k;
  const parts = [`<svg viewBox="0 0 120 ${H * k + 8}" width="110"><rect x="20" y="${y(H)}" width="80" height="${H * k}" fill="#f8fafc" stroke="#334155"/>`];
  for (const s of p.shelves) {
    parts.push(`<rect x="22" y="${y(s.surfaceMm + s.clearMm)}" width="76" height="${s.clearMm * k - 1}" fill="${CLS_COLOR[s.cls]}" opacity=".75"/><text x="60" y="${y(s.surfaceMm + s.clearMm / 2) + 4}" font-size="10" fill="#fff" text-anchor="middle">${s.cls}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

/* ---- capacity */

function renderCapacity() {
  if (state.P.measured) return renderMeasuredCapacity();
  const P = state.P;
  const cap = P.capacity;
  const over = CLASSES.flatMap((c) => cap.overflow[c]);
  const overNoUse = over.filter((i) => P.items[i].r.y === 0).length;
  const maxL = Math.max(...P.ergo.profiles.map((p) => p.counts.L));
  const allOver = over.slice().sort((a, b) => P.value[b] - P.value[a]);
  return `
  <div class="card">
    <h2>Step 3 · Capacity plan: which shelf profile goes into how many of the ${nCab()} cabinets</h2>
    <ol class="steps">
      <li>Demand: active items per class are sorted by <b>value = 1 + retrieval score</b> (window: ${esc(WINDOWS[P.cfg.frequency.window]?.label)}). Every item counts, and busier items count more.</li>
      <li>n shelves of a class house that class's n × capacity most valuable items, so the housed value of any profile mix is a prefix sum.</li>
      <li>Search: every single-profile and two-profile mix is tried exhaustively, then a local search moves blocks of 16/8/4/2/1 cabinets between profiles until nothing improves. A tie goes to the mix with the most balanced spare capacity.</li>
      <li>Items that still do not fit are listed as <b>overflow</b>. They are the least-retrieved items of that class.</li>
    </ol>
    ${eq('\\omega_i = 1 + \\varphi_i', { tag: '(3.1)', caption: 'Value of housing item i: every item counts once, busier items count more (φ<sub>i</sub> = retrieval score, see Algorithms).' })}
    ${eq('n_k = \\sum_{p} x_p \\, \\sigma_{p,k} , \\qquad S_k = n_k \\, c_k', { tag: '(3.2)', caption: 'Shelves and slots of class k when x<sub>p</sub> cabinets get profile p.' })}
    ${eq('\\max_{x} \\; \\sum_{k} \\Omega_k\\left( S_k \\right) + \\varepsilon \\, \\min_{k} \\frac{S_k}{D_k} \\qquad \\text{s.t.} \\quad \\sum_{p} x_p = N , \\quad x_p \\in \\mathbb{Z}_{\\ge 0}', { tag: '(3.3)', caption: `Capacity plan: maximise the housed value over all ${nCab()} cabinets; the small ε-term prefers balanced spare capacity when everything fits.` })}
    ${eq('\\Omega_k(m) = \\sum_{r=1}^{m} \\omega_{k,(r)} , \\qquad \\mathrm{overflow}_k = \\max\\left( 0 ,\\; D_k - S_k \\right)', { tag: '(3.4)', caption: 'Ω<sub>k</sub> sums the m largest values of class k (a prefix sum, so every mix is evaluated instantly).' })}
    ${eq('e_p^* = \\argmax_{e \\in E_p} \\left[ \\sum_k \\Omega_k\\left( S_k + x_p \\, \\sigma_{e,k} \\, c_k \\right) - \\Omega_k\\left( S_k \\right) \\right] , \\qquad S_k^{\\text{floor}} = n_k \\, c_k', { tag: '(3.5)', caption: P.cfg.stair?.enabled ? 'Stage 2, staircase: the floor mix x is kept; each profile p gets the staircase top-up e (from its options E<sub>p</sub>) that houses the most extra value, ties → most extra slots. The S<sub>k</sub><sup>floor</sup> most-retrieved items of each class get floor-reachable slots; only the rest go on staircase shelves.' : 'Stage 2 (staircase top-ups) is switched off in Parameters.' })}
    ${legend([
      ['x_p', 'number of cabinets that get shelf profile p (the decision)'],
      ['\\sigma_{p,k}', 'shelves of class k in profile p'],
      ['n_k ,\\ S_k ,\\ D_k', 'shelves, slots and active demand of class k'],
      ['\\omega_{k,(r)}', 'r-th largest value among the class-k items'],
      ['N ,\\ \\varepsilon', `number of cabinets (${nCab()}) and tie-break weight (10⁻⁶)`],
    ])}
    <table><thead><tr><th>Class</th><th class="num">Active demand</th><th class="num">Items/shelf</th><th class="num">Shelves needed</th><th class="num">Floor shelves</th><th class="num">Stair shelves</th><th class="num">Slots</th><th class="num">Housed</th><th class="num">of which on stair</th><th class="num">Overflow</th></tr></thead><tbody>
    ${CLASSES.map((c) => `<tr><td>${pill(c)}</td><td class="num">${int(P.demand[c].length)}</td><td class="num">${P.cap[c]}</td><td class="num">${int(Math.ceil(P.demand[c].length / P.cap[c]))}</td><td class="num">${cap.floorShelves[c]}</td><td class="num">${cap.stairShelves[c]}</td><td class="num">${int(cap.slots[c])}</td><td class="num">${int(cap.housed[c].length)}</td><td class="num">${int(cap.stairHoused[c].length)}</td><td class="num">${int(cap.overflow[c].length)}</td></tr>`).join('')}
    </tbody></table>
    <h3>Chosen mix</h3>
    <div class="kpis">${cap.mix.map((m) => `<div class="kpi"><b>${m.profile.code} × ${m.count}</b><span>L${m.profile.counts.L} M${m.profile.counts.M} T${m.profile.counts.T} per cabinet${m.profile.stairShelves ? ` + ${m.profile.stairShelves} staircase shelf${m.profile.stairShelves === 1 ? '' : 'ves'}` : ''}</span></div>`).join('')}
      <div class="kpi"><b>${pct(cap.valueHoused / cap.valueTotal, 1)}</b><span>of demand value housed</span></div></div>
    ${P.cfg.stair?.enabled ? `<p class="muted">Lower-case letters in a profile code are staircase shelves (e.g. <b>t</b> = Tiny reached from the ${fx(P.cfg.stair.stepCm, 0)} cm step). They fill the space above normal reach; items go there only when the floor-reachable shelves of their class are full, least-retrieved first, and each such retrieval takes ${fx(P.cfg.stair.penaltySec, 0)} s longer.</p>` : ''}
    ${over.length
      ? `<div class="warn"><b>${int(over.length)} items do not fit.</b> ${largeLimitNote(maxL)}
        ${int(overNoUse)} of the overflow items (${pct(overNoUse / over.length)}) had <b>no retrievals in the last year</b>. Options: send them to off-room / archive storage, use a layout with more (or lower) cabinets, or review the capacity and weight assumptions in Parameters.</div>`
      : `<div class="ok">Everything fits within the lifting limits.</div>`}
  </div>
  ${storageCard()}
  ${state.P.results.fitall ? fitAllCapacityCard(state.P.results.fitall) : ''}
  <div class="card"><h3>Overflow list (${int(over.length)}), most valuable first</h3>
    ${over.length ? `<div class="scroll"><table><thead><tr><th>Barcode</th><th>Name</th><th>Type</th><th>Class</th><th class="num">Last yr</th><th class="num">3 yr</th><th>Old loc.</th><th>Status</th></tr></thead><tbody>
      ${allOver.slice(0, 500).map((i) => { const it = P.items[i]; return `<tr><td class="mono"><a class="link" data-find="${esc(it.b)}">${esc(it.b)}</a></td><td>${esc(it.name)}</td><td>${esc(it.type)}</td><td>${pill(P.cls[i])}</td><td class="num">${it.r.y}</td><td class="num">${it.r.y3}</td><td>${esc(it.cab)}/${esc(it.dr)}</td><td>${esc(it.status)}</td></tr>`; }).join('')}
      </tbody></table></div>${over.length > 500 ? '<p class="muted">First 500 shown. Use Export CSV for all.</p>' : ''}` : '<p class="muted">None.</p>'}
  </div>`;
}

function largeLimitNote(maxL) {
  const P = state.P;
  const n = nCab();
  const op = `${P.ergo.landmarks.stature} cm operator`;
  if (!maxL) return `For a ${op}, no shelf height is safe for a ${P.cfg.classes.L.maxKg} kg Large case, so Large items cannot be stored in these cabinets.`;
  const heights = P.ergo.profiles.find((p) => p.counts.L === maxL).shelves.filter((s) => s.cls === 'L').map((s) => `${fx(s.V, 0)} cm`).join(' and ');
  return `For a ${op}, at most <b>${maxL}</b> Large ${maxL === 1 ? 'shelf' : 'shelves'} per cabinet ${maxL === 1 ? 'is' : 'are'} safe, at hand height${maxL === 1 ? '' : 's'} ${heights}; another one would put a ${P.cfg.classes.L.maxKg} kg case outside the knee-to-shoulder zone. So ${n} cabinets give at most ${maxL * n} Large shelves ≈ ${int(maxL * n * P.cap.L)} Large items, while Mid-size items also need room in the same zone.`;
}

/* ---- capacity: size chart and storable space */

/** Storable space of the plan. Usable shelf size is taken as cabinet width × depth (outer dimensions). */
function storableSpace() {
  const P = state.P;
  const cab = P.cfg.cabinet;
  const W = cab.widthMm;
  const D = cab.depthMm;
  const nCabs = P.room.cabinets.length;
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, { shelves: 0, stairShelves: 0, volMm3: 0 }]));
  const profiles = P.capacity.mix.map(({ profile, count }) => {
    const per = { L: 0, M: 0, T: 0 };
    let slots = 0;
    let stair = 0;
    let volMm3 = 0;
    for (const s of profile.shelves) {
      per[s.cls]++;
      slots += P.cap[s.cls];
      volMm3 += W * D * s.clearMm;
      byClass[s.cls].shelves += count;
      byClass[s.cls].volMm3 += count * W * D * s.clearMm;
      if (s.stair) {
        stair++;
        byClass[s.cls].stairShelves += count;
      }
    }
    return { profile, count, per, stair, slots, volM3: volMm3 / 1e9 };
  });
  const rows = CLASSES.map((c) => {
    const b = byClass[c];
    const slots = P.capacity.slots[c];
    const housed = P.capacity.housed[c].length;
    return {
      c,
      shelves: b.shelves,
      stairShelves: b.stairShelves,
      stairHoused: P.capacity.stairHoused?.[c]?.length ?? 0,
      perShelf: P.cap[c],
      slots,
      housed,
      demand: P.demand[c].length,
      overflow: P.capacity.overflow[c].length,
      used: slots ? housed / slots : 0,
      lengthM: (b.shelves * W) / 1000,
      areaM2: (b.shelves * W * D) / 1e6,
      volM3: b.volMm3 / 1e9,
    };
  });
  const totalVolM3 = (nCabs * W * D * cab.heightMm) / 1e9;
  const storableM3 = rows.reduce((s, r) => s + r.volM3, 0);
  return { rows, profiles, nCabs, W, D, H: cab.heightMm, totalVolM3, storableM3 };
}

function sizeChartSvg(S) {
  const rows = S.rows;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.demand, r.slots)));
  const Wd = 900;
  const left = 205;
  const right = 250;
  const barH = 22;
  const span = Wd - left - right;
  const sx = (v) => (v / max) * span;
  const groupH = 2 * barH + 12 + 26;
  const H = 34 + rows.length * groupH + 40;
  const parts = [`<svg viewBox="0 0 ${Wd} ${H}" width="100%" class="sizechart" xmlns="http://www.w3.org/2000/svg">
    <defs><pattern id="ovHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#fee2e2"/><line x1="0" y1="0" x2="0" y2="8" stroke="#dc2626" stroke-width="3"/></pattern></defs>`];
  const ticks = 5;
  const step = Math.pow(10, Math.floor(Math.log10(max / ticks)));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => max / s <= ticks + 1) ?? step * 10;
  for (let v = 0; v <= max + 1e-9; v += nice) {
    const x = left + sx(v);
    parts.push(`<line x1="${x}" x2="${x}" y1="24" y2="${H - 34}" stroke="#e2e8f0"/><text x="${x}" y="${H - 18}" font-size="11" text-anchor="middle" fill="#64748b">${int(v)}</text>`);
  }
  parts.push(`<text x="${left + span / 2}" y="${H - 2}" font-size="11" text-anchor="middle" fill="#64748b">items</text>`);
  rows.forEach((r, i) => {
    const y = 30 + i * groupH;
    const color = CLS_COLOR[r.c];
    parts.push(`<text x="0" y="${y + barH + 10}" font-size="15" font-weight="700" fill="${color}">${esc(label(r.c))}</text>
      <text x="0" y="${y + barH + 28}" font-size="11" fill="#64748b">${r.perShelf} items / shelf</text>`);
    // Demand: housed + overflow
    const y1 = y;
    parts.push(`<text x="${left - 8}" y="${y1 + 15}" font-size="12" text-anchor="end" fill="#334155">Need a place</text>
      <rect x="${left}" y="${y1}" width="${Math.max(0, sx(r.housed))}" height="${barH}" fill="${color}"><title>${int(r.housed)} housed</title></rect>
      <rect x="${left + sx(r.housed)}" y="${y1}" width="${Math.max(0, sx(r.overflow))}" height="${barH}" fill="url(#ovHatch)" stroke="#dc2626" stroke-width="${r.overflow ? 1 : 0}"><title>${int(r.overflow)} overflow</title></rect>
      <text x="${left + sx(r.demand) + 8}" y="${y1 + 15}" font-size="12" fill="#0f172a"><tspan font-weight="700">${int(r.demand)}</tspan> items${r.overflow ? ` · <tspan fill="#dc2626" font-weight="700">${int(r.overflow)} overflow</tspan>` : ' · all housed'}</text>`);
    // Storable: used + spare
    const y2 = y + barH + 6;
    parts.push(`<text x="${left - 8}" y="${y2 + 15}" font-size="12" text-anchor="end" fill="#334155">Storable slots</text>
      <rect x="${left}" y="${y2}" width="${Math.max(0, sx(Math.min(r.housed, r.slots)))}" height="${barH}" fill="${color}" fill-opacity=".45"><title>${int(r.housed)} slots used</title></rect>
      <rect x="${left + sx(Math.min(r.housed, r.slots))}" y="${y2}" width="${Math.max(0, sx(r.slots - r.housed))}" height="${barH}" fill="#f1f5f9" stroke="#94a3b8" stroke-dasharray="3 2"><title>${int(r.slots - r.housed)} slots spare</title></rect>
      <text x="${left + sx(r.slots) + 8}" y="${y2 + 15}" font-size="12" fill="#0f172a"><tspan font-weight="700">${int(r.slots)}</tspan> slots (${r.shelves} shelves) · ${pct(r.used)} used</text>`);
  });
  parts.push('</svg>');
  return parts.join('');
}

function fitAllCapacityCard(fit) {
  const P = state.P;
  const cap = fit.capacity;
  return `<div class="card"><h2>Algorithm 3 · Fit-all layout (no overflow)</h2>
    <p class="muted">A separate layout used only by algorithm 3: the whole cabinet is designed so that every active item gets a slot. Floor shelves first, then staircase shelves, then as few lift-assist shelves (fail the lifting rules → second person or lift aid) as possible. Large opening ${fit.cfg.classes.L.clearMm} mm. See Step 4 for the method.</p>
    <table><thead><tr><th>Class</th><th class="num">Active demand</th><th class="num">Floor shelves</th><th class="num">Stair shelves</th><th class="num">Lift-assist shelves</th><th class="num">Slots</th><th class="num">Housed</th><th class="num">on stair</th><th class="num">need lift assist</th><th class="num">Overflow</th></tr></thead><tbody>
    ${CLASSES.map((c) => `<tr><td>${pill(c)}</td><td class="num">${int(P.demand[c].length)}</td><td class="num">${cap.floorShelves[c]}</td><td class="num">${cap.stairShelves[c]}</td><td class="num">${cap.assistShelves[c]}</td><td class="num">${int(cap.slots[c])}</td><td class="num">${int(cap.housed[c].length)}</td><td class="num">${int(cap.stairHoused[c].length)}</td><td class="num">${int(cap.assistHoused[c].length)}</td><td class="num">${int(cap.overflow[c].length)}</td></tr>`).join('')}
    </tbody></table>
    <h3>Chosen mix</h3>
    <div class="kpis">${cap.mix.map((m) => `<div class="kpi"><b>${m.profile.code} × ${m.count}</b><span>L${m.profile.totalCounts.L} M${m.profile.totalCounts.M} T${m.profile.totalCounts.T} per cabinet · unused top ${m.profile.unusedTopMm} mm</span></div>`).join('')}</div>
    <p class="muted">Profile letters bottom → top: upper case = floor shelf, lower case = staircase shelf, * = lift-assist shelf.</p>
  </div>`;
}

function storageCard() {
  const S = storableSpace();
  const f2 = (x) => fx(x, 2);
  const tot = S.rows.reduce(
    (a, r) => ({ shelves: a.shelves + r.shelves, stairShelves: a.stairShelves + r.stairShelves, slots: a.slots + r.slots, housed: a.housed + r.housed, stairHoused: a.stairHoused + r.stairHoused, demand: a.demand + r.demand, lengthM: a.lengthM + r.lengthM, areaM2: a.areaM2 + r.areaM2, volM3: a.volM3 + r.volM3 }),
    { shelves: 0, stairShelves: 0, slots: 0, housed: 0, stairHoused: 0, demand: 0, lengthM: 0, areaM2: 0, volM3: 0 },
  );
  const stairNote = (n) => (n ? ` <small class="muted">(${int(n)} 🪜)</small>` : '');
  const notStorable = S.totalVolM3 - S.storableM3;
  return `<div class="card">
    <h2>Size chart and storable space</h2>
    <p class="muted">For each size class: how many active items need a place (housed + overflow), against how many slots the safe shelves of this plan can store (used + spare). Slots = shelves × items per shelf.</p>
    ${sizeChartSvg(S)}
    <div class="legend" style="margin:4px 0 14px">${CLASSES.map((c) => `<span><i style="background:${CLS_COLOR[c]}"></i>${esc(label(c))}: housed / used</span>`).join('')}
      <span><i style="background:repeating-linear-gradient(45deg,#fee2e2 0 3px,#dc2626 3px 5px)"></i>overflow (no slot)</span>
      <span><i style="background:#f1f5f9;border:1px dashed #94a3b8"></i>spare slots</span></div>
    <div class="grid2">
      <div>
        <h3>Storable space by size class (whole room, ${S.nCabs} cabinets)</h3>
        <table><thead><tr><th>Class</th><th class="num">Shelves</th><th class="num">Items/shelf</th><th class="num">Slots</th><th class="num">Housed</th><th class="num">Used</th><th class="num">Shelf length</th><th class="num">Shelf area</th><th class="num">Volume</th></tr></thead><tbody>
        ${S.rows.map((r) => `<tr><td>${pill(r.c)}</td><td class="num">${r.shelves}${stairNote(r.stairShelves)}</td><td class="num">${r.perShelf}</td><td class="num">${int(r.slots)}</td><td class="num">${int(r.housed)}${stairNote(r.stairHoused)}</td><td class="num">${pct(r.used)}</td><td class="num">${fx(r.lengthM, 1)} m</td><td class="num">${fx(r.areaM2, 1)} m²</td><td class="num">${f2(r.volM3)} m³</td></tr>`).join('')}
        <tr class="total"><td><b>Total</b></td><td class="num"><b>${tot.shelves}</b>${stairNote(tot.stairShelves)}</td><td></td><td class="num"><b>${int(tot.slots)}</b></td><td class="num"><b>${int(tot.housed)}</b>${stairNote(tot.stairHoused)}</td><td class="num"><b>${pct(tot.slots ? tot.housed / tot.slots : 0)}</b></td><td class="num"><b>${fx(tot.lengthM, 1)} m</b></td><td class="num"><b>${fx(tot.areaM2, 1)} m²</b></td><td class="num"><b>${f2(tot.volM3)} m³</b></td></tr>
        </tbody></table>
        <div class="kpis" style="margin-top:10px">
          <div class="kpi"><b>${f2(S.totalVolM3)} m³</b><span>total cabinet volume</span></div>
          <div class="kpi"><b>${f2(S.storableM3)} m³</b><span>storable (${pct(S.storableM3 / S.totalVolM3)})</span></div>
          <div class="kpi"><b>${f2(notStorable)} m³</b><span>not storable (${pct(notStorable / S.totalVolM3)})</span></div>
        </div>
        <p class="muted">Shelf length = shelves × cabinet width (${S.W} mm); area = length × depth (${S.D} mm); volume = area × shelf opening height (Large ${state.P.cfg.classes.L.clearMm}, Mid ${state.P.cfg.classes.M.clearMm}, Tiny ${state.P.cfg.classes.T.clearMm} mm). “Not storable” is the lowest-shelf plinth, shelf boards and any space too small for another shelf at the top. Cabinet outer dimensions are used, so real internal space is slightly smaller.${tot.stairShelves ? ' 🪜 = of which staircase shelves / items housed on them.' : ''}</p>
      </div>
      <div>
        <h3>By shelf profile (per cabinet → all cabinets)</h3>
        <table><thead><tr><th>Profile</th><th class="num">Cabinets</th><th class="num">L / M / T shelves</th><th class="num">of which stair</th><th class="num">Slots per cabinet</th><th class="num">Volume per cabinet</th><th class="num">Slots total</th><th class="num">Volume total</th><th class="num">Unused top</th></tr></thead><tbody>
        ${S.profiles.map((x) => `<tr><td><b>${esc(x.profile.code)}</b></td><td class="num">${x.count}</td><td class="num">${x.per.L} / ${x.per.M} / ${x.per.T}</td><td class="num">${x.stair}</td><td class="num">${int(x.slots)}</td><td class="num">${f2(x.volM3)} m³</td><td class="num">${int(x.slots * x.count)}</td><td class="num">${f2(x.volM3 * x.count)} m³</td><td class="num">${x.profile.unusedTopMm} mm</td></tr>`).join('')}
        </tbody></table>
        <p class="muted">Slots per cabinet = Σ shelves × items per shelf of that class. ${state.P.cfg.stair?.enabled ? '“Of which stair” are shelves above normal reach that are used from the staircase (lower-case letters in the code). “Unused top” is the gap at the top too small for another shelf.' : '“Unused top” is the height above the highest safe shelf that is left empty for lifting safety (staircase shelves are switched off).'}</p>
      </div>
    </div>
  </div>`;
}

/* ---- algorithms */

function renderAlgorithms() {
  if (state.P.measured) return renderMeasuredAlgorithms();
  const P = state.P;
  const fr = P.results.frequency;
  const fa = P.results.family;
  const fit = P.results.fitall;
  const fcfg = algoCfg('fitall');
  const R3 = [fr, fa, ...(fit ? [fit] : [])];
  const over = (R) => int(Object.values((R.capacity ?? P.capacity).overflow).reduce((s, a) => s + a.length, 0));
  const row = (name, get, note = '') => [name, ...R3.map(get), note];
  const rows = [
    row('Items housed', (R) => int(R.metrics.itemsHoused), `${int(P.active.length)} active items`),
    row('Overflow items (no slot)', over, ''),
    row('Retrieval-weighted access time', (R) => `${fx(R.metrics.weightedSec, 2)} s`, 'lower = faster picking'),
    row('Operator time / year', (R) => `${int(R.metrics.operatorHoursPerYear)} h`, 'Σ retrievals × round-trip'),
    row('Cabinets per family (avg)', (R) => fx(R.metrics.meanCabinetsPerFamily, 2), `${int(fr.metrics.families)} families with ≥ 2 items`),
    row('Families in one cabinet', (R) => pct(R.metrics.pctFamiliesOneCabinet, 1)),
    row('Families on one face (one rack row)', (R) => pct(R.metrics.pctFamiliesOneFace, 1), 'one aisle opening serves the whole family'),
    row('Items in their family’s main cabinet', (R) => pct(R.metrics.pctItemsWithFamilyCore, 1)),
    row('Items on staircase shelves', (R) => int(R.metrics.stairItems), `each retrieval +${fx(P.cfg.stair?.penaltySec ?? 0, 0)} s`),
    row('Retrievals from the staircase', (R) => pct(R.metrics.stairShareOfRetrievals, 2), 'share of all retrievals'),
    ...(fit
      ? [
          row('Items on lift-assist shelves', (R) => int(R.metrics.assistItems), `each retrieval +${fx(fcfg.fitAll.assistSec, 0)} s, second person / lift aid`),
          row('Retrievals needing a lift assist', (R) => pct(R.metrics.assistShareOfRetrievals, 2), 'share of all retrievals'),
        ]
      : []),
  ];
  const order = [...P.room.cabinets].sort((a, b) => a.accessRank - b.accessRank);
  const famStep = new Map(fa.path.map((idx, s) => [idx, s + 1]));
  const a = P.cfg.access;
  const mobile = P.layout.blocks.filter((b) => b.type === 'mobile');
  const parkedNote = mobile.length
    ? mobile.map((b) => `${esc(b.name)}: aisle ${b.parkedAisle}`).join(', ')
    : 'no mobile blocks in this layout, so no carriage moves';
  return `
  <div class="card"><h2>Step 4 · Placement algorithms</h2>
    <p>Algorithms 1 and 2 use the same housed items and the same profile mix from Step 3, so their comparison is like for like, and every shelf they fill passed the lifting check in Step 2.${fit ? ' Algorithm 3 builds its own layout so that every active item gets a slot; its extra items are mostly rarely retrieved, so compare its times with that in mind.' : ''}</p>
    <h3>Access cost model (shared)</h3>
    ${eq('d_j = \\left| x_E - x_{m_j} \\right| + \\left| y_E - y_{m_j} \\right| + \\ell_j', { tag: '(4.1)', caption: `One-way walking distance: from the exit E (${esc(P.layout.exit.label)}) along the room axes to the mouth m<sub>j</sub> of the aisle cabinet j faces, then ℓ<sub>j</sub> along the aisle.` })}
    ${eq('\\mu_j = \\left| a_0 - a_j \\right| \\quad \\text{(mobile blocks; } \\mu_j = 0 \\text{ in static blocks)}', { tag: '(4.2)', caption: `Carriage moves to open the aisle: parked aisle a<sub>0</sub> from the layout file (${parkedNote}).` })}
    ${eq('\\theta_j = \\frac{2 \\, d_j}{v} + \\mu_j \\, t_c + t_p', { tag: '(4.3)', caption: `Round-trip time of cabinet j. Now: ${tex(`\\theta_j = \\frac{2 d_j}{${a.walkSpeedMps}} + ${a.carriageMoveSec}\\,\\mu_j + ${a.pickSec}`)} seconds.` })}
    ${eq('\\theta_i = \\theta_{j(i)} + \\gamma \\left| V_i - h_{\\text{elbow}} \\right| + t_s \\cdot \\left[ \\mathrm{shelf}(i) \\text{ is a staircase shelf} \\right] + t_a \\cdot \\left[ \\mathrm{shelf}(i) \\text{ needs a lift assist} \\right]', { tag: '(4.4)', caption: `Time for item i including reach inside the cabinet: γ = ${a.verticalSecPerCm} s/cm, h<sub>elbow</sub> = ${fx(P.goldenCm)} cm (the “golden zone”); t<sub>s</sub> = ${P.cfg.stair?.enabled ? fx(P.cfg.stair.penaltySec, 0) : 0} s extra when the item is reached from the staircase; t<sub>a</sub> = ${fit ? fx(fcfg.fitAll.assistSec, 0) : 0} s extra on a lift-assist shelf (algorithm 3 only).` })}
    ${eq(`\\varphi_i = ${WINDOW_TEX[P.cfg.frequency.window] ?? WINDOW_TEX.blend}`, { tag: '(4.5)', caption: `Retrieval score of item i (retrievals per year), window “${esc(WINDOWS[P.cfg.frequency.window]?.label)}”.` })}
    ${eq('\\bar{\\theta} = \\frac{\\sum_i \\varphi_i \\, \\theta_i}{\\sum_i \\varphi_i} , \\qquad T_{\\text{year}} = \\frac{1}{3600} \\sum_i \\varphi_i \\, \\theta_i \\ [\\mathrm{h}]', { tag: '(4.6)', caption: 'Evaluation: retrieval-weighted access time and operator hours per year (rows 1–2 of the table below).' })}
    <table><thead><tr><th>Metric</th>${R3.map((_, k) => `<th>${ALGOS[k][2]}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r[0]}</td>${r.slice(1, -1).map((v) => `<td><b>${v}</b></td>`).join('')}<td class="muted">${r[r.length - 1]}</td></tr>`).join('')}</tbody></table>
  </div>
  <div class="grid2">
    <div class="card"><h3>1 · Frequency based (popularity slotting)</h3>
      <ol class="math-steps">
        <li>For each class ${tex('k')}, queue the housed items by score: ${tex('Q_k = \\left( i_1, i_2, \\ldots \\right) ,\\ \\varphi_{i_1} \\ge \\varphi_{i_2} \\ge \\cdots')}</li>
        <li>Visit the cabinets fastest first: ${tex('\\theta_{(1)} \\le \\theta_{(2)} \\le \\cdots \\le \\theta_{(N)}')}</li>
        <li>For each profile ${tex('p')} still available, the gain is the score it would capture: ${tex('G(p) = \\sum_{k} \\sum_{r=1}^{\\sigma_{p,k} c_k} \\varphi_{Q_k[r]}')} and the cabinet takes ${tex('p^* = \\argmax_{p} G(p)')} (tie → the profile with more cabinets left).</li>
        <li>Inside the cabinet, the hottest chunk of class ${tex('k')} goes to the class-${tex('k')} shelf with the smallest ${tex('\\left| V_s - h_{\\text{elbow}} \\right|')}; slots are filled in order of ${tex('\\varphi_i')}.</li>
      </ol>
      ${eq('\\min \\sum_{i} \\varphi_i \\, \\theta_{j(i)}', { caption: 'What it optimises: pairing the largest φ with the smallest θ minimises this sum (rearrangement inequality).' })}
      <p class="muted">The busiest items end up in the cabinets with the shortest round trip (close to the exit, little or no carriage movement, aisle-mouth end first), at elbow-to-knuckle height.</p>
    </div>
    <div class="card"><h3>2 · Family based</h3>
      <ol class="math-steps">
        <li>Family ${tex('F(i)')}: the device code in the name (CL65, MS62…), else the name prefix (AP/SY, TCGTL…). Platform ${tex('\\Pi(F)')}: tester family (TMT, TER, LTX, EAGLE…).</li>
        <li>Heat of a family and of a platform: ${tex('\\Phi_F = \\sum_{i \\in F} \\varphi_i ,\\quad \\Phi_{\\Pi} = \\sum_{F \\in \\Pi} \\Phi_F')}</li>
        <li>Family order (rank ${tex('r_F')}): ${tex('\\Phi_{\\Pi} \\downarrow')} then ${tex('\\Phi_F \\downarrow')}, so platforms form contiguous zones. Path: cabinet faces by mean ${tex('\\theta')} ↑, inside a face from the aisle mouth outward.</li>
        <li>Each class ${tex('k')} is a stream of its housed items in family order. For a candidate profile ${tex('p')}, every stream advances to the same family boundary, but class ${tex('k')} must take at least ${tex('\\sigma_{p,k} c_k - \\left( S_k^{\\text{left}} - R_k^{\\text{left}} \\right)')} items so no item is left without a slot.</li>
        <li>Spread of the stream heads afterwards: ${tex('\\Delta(p) = \\max_{k} r_{F_k} - \\min_{k} r_{F_k}')}; the cabinet takes ${tex('p^* = \\argmin_{p} \\Delta(p)')} (tie → more items, then more cabinets left).</li>
      </ol>
      <p class="muted">${int(fa.families.length)} families. One family’s Large boards, Mid DUT boards and Tiny probe cards land in the same cabinet or face; busier platforms sit closer to the exit.</p>
    </div>
  </div>
  ${fit ? fitAllCard(fit) : ''}
  <div class="card"><details class="notation"><summary>Notation used in the equations</summary>${legend([
    ['i ,\\ j ,\\ k ,\\ p ,\\ s', 'item, cabinet, size class (L, M, T), shelf profile, old shelf'],
    ['\\rho_s ,\\ \\tau_L ,\\ \\tau_T', 'shelf density and the two size thresholds (Step 1)'],
    ['c_k ,\\ \\sigma_{p,k}', 'items per shelf of class k; shelves of class k in profile p'],
    ['V ,\\ \\lambda ,\\ H', 'hand height, NIOSH lifting index, operator stature (Step 2)'],
    ['\\varphi_i ,\\ \\omega_i', 'retrieval score (per year) and value 1 + φ of item i'],
    ['x_p ,\\ S_k ,\\ D_k', 'cabinets with profile p, slots and demand of class k (Step 3)'],
    ['d_j ,\\ \\mu_j ,\\ \\theta_j', 'walking distance, carriage moves and round-trip time of cabinet j'],
    ['v ,\\ t_c ,\\ t_p ,\\ \\gamma', 'walking speed, time per carriage move, picking time, reach penalty (Parameters)'],
    ['t_a ,\\ A_p ,\\ \\tau', 'extra time on a lift-assist shelf, lift-assist shelves in stack p, access tier (algorithm 3)'],
    ['t_s', `extra time for an item on a staircase shelf (${P.cfg.stair?.enabled ? `${fx(P.cfg.stair.penaltySec, 0)} s, step ${fx(P.cfg.stair.stepCm, 0)} cm` : 'staircase off'})`],
    ['\\Phi_F ,\\ \\Pi ,\\ \\Delta(p)', 'family heat, platform, family spread (family algorithm)'],
  ])}</details></div>
  <div class="card"><h3>Cabinet order and what each algorithm put there</h3>
    <div class="scroll"><table><thead><tr><th>Cabinet</th><th>Location</th><th class="num">Round trip</th><th class="num">Rank</th><th>Freq profile</th><th class="num">Freq retr./yr</th><th class="num">Family step</th><th>Family profile</th><th>Families (family algo)</th>${fit ? '<th>Fit-all profile</th><th class="num">Fit-all retr./yr</th>' : ''}</tr></thead><tbody>
    ${order.map((c) => { const r1 = fr.cabinets[c.idx]; const r2 = fa.cabinets[c.idx]; return `<tr><td><a class="link" data-cab="${c.idx}">${esc(c.id)}</a></td><td>${esc(c.blockName)} · ${esc(c.rowName)} · pos ${c.pos}</td><td class="num">${fx(c.accessSec)} s</td><td class="num">${c.accessRank}</td><td>${r1.profileCode}</td><td class="num">${fx(cabinetHeat(r1))}</td><td class="num">${famStep.get(c.idx)}</td><td>${r2.profileCode}</td><td>${r2.why.families.slice(0, 6).map(esc).join(', ')}${r2.why.families.length > 6 ? ' …' : ''}</td>${fit ? `<td>${fit.cabinets[c.idx].profileCode}</td><td class="num">${fx(cabinetHeat(fit.cabinets[c.idx]))}</td>` : ''}</tr>`; }).join('')}
    </tbody></table></div></div>
  <div class="card"><h3>Busiest families: where they end up</h3>
    <div class="scroll"><table><thead><tr><th>#</th><th>Family</th><th>Platform</th><th class="num">Items</th><th class="num">Retr./yr</th><th>Frequency: cabinets</th><th>Family: cabinets</th>${fit ? '<th>Fit-all: cabinets</th>' : ''}</tr></thead><tbody>
    ${[...fa.families].sort((x, y) => y.heat - x.heat).slice(0, 60).map((f, k) => `<tr><td>${k + 1}</td><td><b>${esc(f.key)}</b></td><td>${esc(f.platform)}</td><td class="num">${f.n}</td><td class="num">${fx(f.heat)}</td><td>${famCabs(fr, f.key)}</td><td>${famCabs(fa, f.key)}</td>${fit ? `<td>${famCabs(fit, f.key)}</td>` : ''}</tr>`).join('')}
    </tbody></table></div></div>`;
}

function famCabs(R, key) {
  const P = state.P;
  const housed = (R.capacity ?? P.capacity).housed;
  const m = new Map();
  for (const c of CLASSES) for (const i of housed[c]) if (P.fam[i] === key) m.set(R.loc.cab[i], (m.get(R.loc.cab[i]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${P.room.cabinets[c].id}(${n})`).join(' ');
}

/** Lift-assist shelf positions of the fit-all layout (one row per distinct shelf position). */
function assistPositions(fit) {
  const rows = new Map();
  for (const { profile, count } of fit.capacity.mix) {
    profile.shelves.forEach((s, k) => {
      if (!s.assist) return;
      const key = `${s.cls}@${s.surfaceMm}`;
      const r = rows.get(key) ?? { s, level: k + 1, cabinets: 0, profiles: [] };
      r.cabinets += count;
      r.profiles.push(profile.code);
      rows.set(key, r);
    });
  }
  return [...rows.values()].sort((a, b) => a.s.surfaceMm - b.s.surfaceMm);
}

function fitAllCard(fit) {
  const P = state.P;
  const cap = fit.capacity;
  const fcfg = fit.cfg;
  const m = fit.metrics;
  const base = Object.values(P.capacity.overflow).reduce((s, a) => s + a.length, 0);
  const over = Object.values(cap.overflow).reduce((s, a) => s + a.length, 0);
  const pos = assistPositions(fit);
  const outside = pos.filter((r) => r.s.cls !== 'T' && r.s.Vr > 175);
  const stairOn = fcfg.stair?.enabled;
  return `<div class="card"><h3>3 · Fit-all (no overflow)</h3>
    <p>With the lifting rules alone, algorithms 1–2 leave <b>${int(base)}</b> items without a slot. Fit-all designs its own cabinet layout so that ${over ? `only <b>${int(over)}</b> items are left (the most this room can hold)` : '<b>every active item gets a slot</b>'}. To do that it allows shelves that fail the lifting rules, as few as possible, and marks them <span class="pill assist">🤝 lift assist</span>: use a second person or a lift aid. The least-retrieved items go there. The Large shelf opening is ${fcfg.classes.L.clearMm} mm in this layout (Large cases are 515–570 mm tall).</p>
    <ol class="math-steps">
      <li>Access tier of a shelf at surface ${tex('z')} for class ${tex('k')}: ${tex(`\\tau(z,k) = \\cases{0 \\ \\text{(floor)} & \\text{all lifting rules pass from the floor} \\\\ 1 \\ \\text{(staircase)} & \\text{too high, passes from the step}${stairOn ? '' : '\\text{ (off)}'} \\\\ 2 \\ \\text{(lift assist)} & \\text{fails, but } V_r \\le h_{\\text{reach}}${fcfg.fitAll.nioshRangeOnly ? ' \\text{ and } V_r \\le 175' : ''}}`)}</li>
      <li>Every whole-cabinet stack ${tex('p')} (bottom → top, any class order) that fits ${tex('H')} is enumerated with its tiers. Per count vector ${tex('\\left( \\sigma_{p,L} , \\sigma_{p,M} , \\sigma_{p,T} \\right)')} the stack with the fewest lift-assist shelves ${tex('A_p')}, then staircase shelves, is kept; dominated vectors are dropped → ${int(fit.profiles.length)} stacks.</li>
      <li>Items of class ${tex('k')} sorted by ${tex('\\varphi')} take floor slots ${tex('F_k')} first, then staircase slots ${tex('S_k')}, then lift-assist slots: ${tex('a_k = \\min\\left( D_k , \\, n_k c_k \\right) - F_k - S_k')} items need an assist.</li>
      <li>Step A — dynamic programme over the ${nCab()} cabinets on (Large shelves, Mid shelves): ${tex('G_j(\\ell, m) = \\max_{p} \\left[ G_{j-1}\\left( \\ell - \\sigma_{p,L} , \\, m - \\sigma_{p,M} \\right) + \\sigma_{p,T} - \\mu \\, A_p \\right]')}, then the end state with the least overflow (largest ${tex('\\mu')} that keeps it; now ${tex(`\\mu = ${cap.mu}`)}).</li>
      <li>Step B — exchange search: replace the stacks of up to 3 cabinets at a time while (4.7) improves.</li>
      <li>Placement as in algorithm 1 (hottest items in the fastest cabinets, at elbow height), tier by tier.</li>
    </ol>
    ${eq('\\min_{x} \\ \\left( \\sum_k \\mathrm{overflow}_k , \\ \\sum_k \\lceil \\frac{a_k}{c_k} \\rceil , \\ \\Pi \\right) \\quad \\text{(lexicographic)}, \\qquad \\Pi = \\sum_k \\left( t_s \\sum_{i \\in \\text{stair}_k} \\varphi_i + t_a \\sum_{i \\in \\text{assist}_k} \\varphi_i \\right)', { tag: '(4.7)', caption: `Fit-all objective: first no overflow, then as few lift-assist shelves in use as possible, then the least extra time per year Π (now ${fx(cap.penaltySecPerYear / 3600, 1)} h/yr; t<sub>s</sub> = ${fx(fcfg.stair.penaltySec, 0)} s, t<sub>a</sub> = ${fx(fcfg.fitAll.assistSec, 0)} s).` })}
    <div class="kpis">
      <div class="kpi"><b>${int(over)}</b><span>overflow items (was ${int(base)})</span></div>
      <div class="kpi"><b>${int(cap.assistShelvesUsed)}</b><span>lift-assist shelves in use</span></div>
      <div class="kpi"><b>${int(m.assistItems)}</b><span>items need a lift assist · ${fx(m.assistRetrievalsPerYear, 1)} retrievals/yr</span></div>
      <div class="kpi"><b>${int(m.stairItems)}</b><span>items on staircase shelves · ${pct(m.stairShareOfRetrievals, 1)} of retrievals</span></div>
      ${cap.mix.map((x) => `<div class="kpi"><b>${x.profile.code} × ${x.count}</b><span>L${x.profile.totalCounts.L} M${x.profile.totalCounts.M} T${x.profile.totalCounts.T}${x.profile.assistShelves ? ` · ${x.profile.assistShelves} assist` : ''}${x.profile.stairShelves ? ` · ${x.profile.stairShelves} stair` : ''}</span></div>`).join('')}
    </div>
    ${pos.length ? `<h3>Lift-assist shelf positions</h3>
    <table><thead><tr><th>Class</th><th class="num">Level</th><th class="num">Surface</th><th class="num">Hand height</th><th class="num">Lifting index</th><th class="num">Cabinets</th><th>Why it fails</th></tr></thead><tbody>
    ${pos.map((r) => `<tr><td>${pill(r.s.cls)}</td><td class="num">${r.level}</td><td class="num">${r.s.surfaceMm} mm</td><td class="num">${fx(r.s.V)} cm${r.s.fromStep ? ` (${fx(r.s.Vr)} above the step)` : ''}</td><td class="num">${liFmt(r.s.li)}</td><td class="num">${r.cabinets}</td><td>${esc(r.s.reasons.join('; '))}</td></tr>`).join('')}
    </tbody></table>` : ''}
    ${outside.length ? `<div class="card warn" style="margin-top:10px"><b>Safety note:</b> ${outside.reduce((s, r) => s + r.cabinets, 0)} lift-assist shelves put the hand more than 175 cm above where the operator stands, outside the range of the NIOSH lifting equation. Use a lift aid or platform there, or tick “keep lift-assist shelves within the NIOSH range” in Parameters (fewer items will fit).</div>` : ''}
  </div>`;
}

/* ---- find */

function renderFind() {
  const P = state.P;
  const q = state.query.trim().toUpperCase();
  let hits = [];
  if (q.length >= 2) {
    hits = P.items.filter((it) => it.b.toUpperCase().includes(q) || it.name.toUpperCase().includes(q) || P.fam[it.i] === q).slice(0, 40);
  }
  return `<div class="card"><h2>Find item</h2>
    <input id="q" placeholder="Barcode, name or family (e.g. A4PC5560, CL65)" value="${esc(state.query)}" style="width:420px">
    <span class="muted">${q.length >= 2 ? `${hits.length}${hits.length === 40 ? '+' : ''} match(es)` : 'type at least 2 characters'}</span></div>
    ${hits.map((it) => itemCard(it.i)).join('')}`;
}

function itemCard(i) {
  const P = state.P;
  const it = P.items[i];
  const block = (algo, title) => {
    const p = placement(algo, i);
    return `<div><h3>${title}: ${p ? `<a class="link" data-cab="${p.cab.idx}" data-algo-go="${algo}">${p.cab.id}</a> · level ${p.shelf.level} · slot ${p.slot}` : `<span class="pill grey">${statusOf(algo, i) === 'overflow' ? 'OVERFLOW' : 'EXCLUDED'}</span>`}</h3><div class="why">${placementReason(algo, i)}</div></div>`;
  };
  return `<div class="card">
    <div class="shelf-head"><div><b class="mono">${esc(it.b)}</b> · ${esc(it.name)}</div><div>${pill(P.cls[i])}</div></div>
    <div class="muted">${esc(it.type)} · ${esc(it.system)} · family <b>${esc(P.fam[i])}</b> (${esc(P.plat[i])}) · status ${esc(it.status)} · ${esc(it.loc)}</div>
    <div class="muted">Old location ${esc(it.cab)} / level ${esc(it.dr) || '—'} / slot ${esc(it.slot) || '—'} · retrievals: month ${it.r.m}, year ${it.r.y}, 3 yr ${it.r.y3}, 5 yr ${it.r.y5}, all ${it.r.all} → barcode score ${fx(P.itemF[i], 2)}/yr</div>
    <h3>Size class</h3><div class="why">${classReason(i)}</div>
    <div class="grid2">${block('frequency', '1 · Frequency')}${block('family', '2 · Family')}</div>
    ${P.results.fitall ? `<div class="grid2" style="margin-top:8px">${block('fitall', '3 · Fit-all')}<div></div></div>` : ''}
  </div>`;
}

/* ------------------------------------------------------------------ parameters (per project) */

const isPlainObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Keeps only the values that differ from DEFAULTS, so a project stores just its own choices. */
function diffFromDefaults(value, base) {
  if (isPlainObj(value) && isPlainObj(base)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const d = diffFromDefaults(v, base[k]);
      if (d !== undefined) out[k] = d;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return JSON.stringify(value) === JSON.stringify(base) ? undefined : value;
}

function mergeDeep(base, over) {
  if (!isPlainObj(over)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) out[k] = isPlainObj(v) && isPlainObj(out[k]) ? mergeDeep(out[k], v) : structuredClone(v);
  return out;
}

async function saveProject(patch, { busyText = 'Saving project…' } = {}) {
  busy(busyText);
  try {
    const { project, warnings } = await api(`/api/projects/${encodeURIComponent(state.project.id)}`, { method: 'PUT', body: patch });
    state.project = project;
    renderHeader();
    return warnings;
  } finally {
    busy(null);
  }
}

function openSettings() {
  if (!state.project) return;
  const P = state.P;
  const cfg = mergeDeep(DEFAULTS, state.project.settings ?? {});
  const statuses = new Map();
  (P?.items ?? state.items ?? []).forEach((it) => statuses.set(it.status, (statuses.get(it.status) ?? 0) + 1));
  for (const s of cfg.statusExclude) if (!statuses.has(s)) statuses.set(s, 0);
  const num = (name, val, lbl, step = 'any', placeholder = '', extra = '') =>
    `<label>${lbl}<input type="number" step="${step}" name="${name}" value="${val ?? ''}" placeholder="${placeholder}" ${extra}>${extra.includes('data-hint') ? '<small class="hint"></small>' : ''}</label>`;
  const lc = P?.layout.cabinet ?? state.project.layout.cabinet ?? {};
  const dlg = $('#settings');
  dlg.innerHTML = `<form method="dialog" id="setForm"><div class="set-body"><h2>Parameters · ${esc(state.project.name)}</h2>
    <fieldset class="key"><legend>Key parameters</legend><div class="form">
      ${num('operator.statureCm', cfg.operator.statureCm, 'Operator height (cm)', '1', '', 'min="120" max="220" required')}
      ${num('access.walkSpeedMps', cfg.access.walkSpeedMps, 'Walking speed (m/s)', 'any', '', 'min="0.1" max="5" required data-hint="walk"')}
      ${num('access.pickSec', cfg.access.pickSec, 'Picking time at the cabinet (s)', 'any', '', 'min="0" required')}
      ${num('access.carriageMoveSec', cfg.access.carriageMoveSec, 'Time per carriage move (s)', 'any', '', 'min="0" required')}
      ${num('access.returnSec', cfg.access.returnSec, 'Put-back time at the cabinet (s)', 'any', `same as picking (${cfg.access.pickSec})`, 'min="0"')}
      ${num('access.blockerSec', cfg.access.blockerSec, 'Time per blocking case moved (s)', 'any', '', 'min="0" required')}
    </div></fieldset>
    <fieldset class="key"><legend>Staircase (shelves above normal reach)</legend><div class="form">
      <label class="chk"><input type="checkbox" name="stair.enabled" ${cfg.stair.enabled ? 'checked' : ''}>Fill the space above normal reach, using the staircase</label>
      ${num('stair.stepCm', cfg.stair.stepCm, 'Step height (cm)', '1', '', 'min="0" max="150" required')}
      ${num('stair.penaltySec', cfg.stair.penaltySec, 'Extra time per staircase retrieval (s)', 'any', '', 'min="0" required')}
    </div>
    <p class="muted" style="margin:8px 0 4px">Size classes that may be stored on staircase shelves:</p>
    <div class="form">${CLASSES.map((c) => `<label class="chk"><input type="checkbox" name="stairClass" value="${c}" ${cfg.stair.classes.includes(c) ? 'checked' : ''}>${esc(cfg.classes[c].label)} (≤ ${cfg.classes[c].maxKg} kg)${c === 'L' ? ' — not recommended: heavy lifting on steps' : ''}</label>`).join('')}</div></fieldset>
    <fieldset class="key"><legend>3 · Fit-all / minimum overflow</legend><div class="form">
      <label class="chk"><input type="checkbox" name="fitAll.enabled" ${cfg.fitAll.enabled ? 'checked' : ''}>Show algorithm 3: minimize overflow, allowing marked lift-assist shelves</label>
      ${num('fitAll.largeClearMm', cfg.fitAll.largeClearMm, 'Large shelf opening in this layout (mm)', '1', '', 'min="100" required')}
      ${num('fitAll.assistSec', cfg.fitAll.assistSec, 'Extra time per lift-assist retrieval (s)', 'any', '', 'min="0" required')}
      <label class="chk"><input type="checkbox" name="fitAll.nioshRangeOnly" ${cfg.fitAll.nioshRangeOnly ? 'checked' : ''}>Keep lift-assist shelves within the NIOSH range (hand ≤ 175 cm above where the operator stands)</label>
    </div></fieldset>
    <fieldset><legend>Scope & scoring</legend><div class="form">
      <label>Retrieval score window<select name="frequency.window">${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}" ${k === cfg.frequency.window ? 'selected' : ''}>${esc(w.label)}</option>`).join('')}</select></label>
      ${num('access.verticalSecPerCm', cfg.access.verticalSecPerCm, 'Extra seconds per cm away from elbow height')}
    </div>
    <p class="muted" style="margin:8px 0 4px">Exclude statuses (not placed in the room):</p>
    <div class="form">${[...statuses].sort((a, b) => b[1] - a[1]).map(([s, n]) => `<label class="chk"><input type="checkbox" name="exclude" value="${esc(s)}" ${cfg.statusExclude.includes(s) ? 'checked' : ''}>${esc(s)} (${n})</label>`).join('')}</div></fieldset>
    <fieldset><legend>Size classification</legend>
    <label class="chk"><input type="checkbox" name="planning.caseAware" ${cfg.planning.caseAware ? 'checked' : ''}>Use box-aware classification and reassignment (measured boxes → validated occupancy when enabled → type/tester estimates → shelf-density fallback)</label>
    <label class="chk"><input type="checkbox" name="planning.volumeOnly" ${cfg.planning.volumeOnly ? 'checked' : ''}>Volume / space only: defer weight, lifting and reach validation; test cabinet/shelf occupancy evidence</label>
    <label class="chk"><input type="checkbox" name="planning.frontRowTrial" ${cfg.planning.frontRowTrial ? 'checked' : ''}>Experimental per-box front-row packing: shortest base edge out, F/B-only two-row shelves, assumed Mike tray grouping</label>
    <label class="chk"><input type="checkbox" name="planning.matchedPack" ${cfg.planning.matchedPack ? 'checked' : ''}>Matched-case precise packing: plan only hardware with a matched case type (known size), packed by exact dimensions to save space</label>
    <label class="chk"><input type="checkbox" name="planning.allowBehind" ${cfg.planning.allowBehind ? 'checked' : ''}>Matched-case packing: allow boxes to be stored behind other boxes (off = single front row, every box reachable from the aisle)</label>
    <label class="chk"><input type="checkbox" name="planning.stackInTray" ${cfg.planning.stackInTray !== false ? 'checked' : ''}>Matched-case packing: small cases may be stacked in layers inside a tray box (off = one layer per tray)</label>
    <label class="chk"><input type="checkbox" name="planning.cylinderStack" ${cfg.planning.cylinderStack ? 'checked' : ''}>Matched-case packing: stack identical cylindrical cases (most retrieved on top)</label>
    <label class="chk"><input type="checkbox" name="planning.cylinderRows" ${cfg.planning.cylinderRows ? 'checked' : ''}>Matched-case packing: cylindrical cases / stacks may stand in several rows on their own shelves (busiest at the front)</label>
    <label class="chk"><input type="checkbox" name="planning.measuredOnly" ${cfg.planning.measuredOnly ? 'checked' : ''}>Matched-case packing: measured hardware only (leave out small hardware on shelves without entered trays, which only has the assumed average size)</label>
    <label class="chk"><input type="checkbox" name="planning.spaceFirst" ${cfg.planning.spaceFirst ? 'checked' : ''}>Matched-case packing: also show “3 · Space-saving”: same storage rules, but least wasted shelf space first, with families and case types kept together (retrieval scores and retrieval time ignored)</label>
    <label class="chk"><input type="checkbox" name="planning.asStored" ${cfg.planning.asStored ? 'checked' : ''}>Also show “0 · As stored now”: every barcode in the room cabinet with its recorded Hardware Map cabinet name, on its recorded shelf level (not with matched-case packing or the front-row trial)</label>
    <label class="chk"><input type="checkbox" name="planning.standardSet" ${cfg.planning.standardSet ? 'checked' : ''}>Standard comparison set: plan only hardware with a matched, measured case from ${esc(STANDARD_SCOPE)}, whatever its status (the same hardware in every project with this option; replaces the source cabinets and the status filter)</label>
    <div class="form">
      ${num('stacking.maxLayers', cfg.stacking.maxLayers, 'Max cases per cylinder stack', '1', '', 'min="1" max="20" required')}
      ${num('stacking.maxHeightMm', cfg.stacking.maxHeightMm, 'Max cylinder stack height (mm)', '1', '', 'min="1" required')}
      ${num('stacking.maxKg', cfg.stacking.maxKg, 'Max cylinder stack weight (kg)', 'any', '', 'min="0.1" required')}
    </div>
    <p style="margin:8px 0 4px"><b>Matched-case packing: lowest shelf levels only</b></p>
    <div class="form">
      ${num('floorOnly.levels', cfg.floorOnly.levels ?? 1, 'Lowest levels allowed (a second level is used only when there are more such shelves than cabinets)', '1', '', 'min="1" max="5" required')}
      <label style="grid-column:1/-1">Case types, comma-separated (exact case names)<input name="floorOnlyNames" value="${esc((cfg.floorOnly.caseNames ?? []).join(', '))}" placeholder="e.g. Blue Box, Greybig"></label>
      ${CLASSES.map((c) => `<label class="chk"><input type="checkbox" name="floorOnlyClass" value="${c}" ${(cfg.floorOnly.classes ?? []).includes(c) ? 'checked' : ''}>All ${esc(cfg.classes[c].label)} boxes</label>`).join('')}
      <label class="chk" style="grid-column:1/-1"><input type="checkbox" name="floorOnly.nioshFail" ${cfg.floorOnly.nioshFail ? 'checked' : ''}>Boxes that fail reach / NIOSH lifting at every height go on the first level; no lift-assist shelves above the first level</label>
    </div><div class="form">
      ${num('classify.largeBelow', cfg.classify.largeBelow, 'Large if items/shelf below', '1')}
      ${num('classify.minShelfItems', cfg.classify.minShelfItems, 'Ignore shelves with fewer than', '1')}
    </div></fieldset>
    ${CLASSES.map((c) => `<fieldset><legend>${cfg.classes[c].label}</legend><div class="form">
      ${num(`classes.${c}.maxKg`, cfg.classes[c].maxKg, 'Max weight checked (kg)')}
      ${num(`classes.${c}.clearMm`, cfg.classes[c].clearMm, 'Shelf opening (mm)', '1')}
      ${num(`classes.${c}.gripMm`, cfg.classes[c].gripMm, 'Grip height above shelf (mm)', '1')}
      ${num(`classes.${c}.hCm`, cfg.classes[c].hCm, 'NIOSH horizontal distance H (cm)')}
      ${num(`classes.${c}.capacity`, cfg.classes[c].capacity, 'Items per shelf (blank = data median)', '1', P ? `auto: ${P.cap[c]}` : 'auto')}
    </div></fieldset>`).join('')}
    <fieldset><legend>NIOSH lifting equation</legend><div class="form">
      ${num('niosh.destinationCm', cfg.niosh.destinationCm, 'Destination height: trolley (cm)')}
      ${num('niosh.asymmetryDeg', cfg.niosh.asymmetryDeg, 'Trunk twist A (°)')}
      ${num('niosh.fm', cfg.niosh.fm, 'Frequency multiplier FM')}
      <label>Coupling<select name="niosh.coupling">${['good', 'fair', 'poor'].map((v) => `<option ${v === cfg.niosh.coupling ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      ${num('niosh.maxLI', cfg.niosh.maxLI, 'Max lifting index')}
    </div></fieldset>
    <fieldset><legend>Cabinet (from the layout file)</legend>
      <p class="muted" style="margin:0">Height ${lc.heightMm} mm · width ${lc.widthMm} mm · depth ${lc.depthMm} mm · shelf ${lc.shelfThicknessMm} mm · lowest shelf ${lc.plinthMm} mm</p>
    </fieldset>
    </div><div class="set-foot"><button type="button" id="setReset">Reset to defaults</button><span><button value="cancel">Cancel</button> <button class="primary" id="setApply" value="apply">Save</button></span></div></form>`;
  const walkInput = dlg.querySelector('input[data-hint="walk"]');
  const caseMode = dlg.querySelector('[name="planning.caseAware"]');
  const volumeMode = dlg.querySelector('[name="planning.volumeOnly"]');
  const rowMode = dlg.querySelector('[name="planning.frontRowTrial"]');
  const matchedMode = dlg.querySelector('[name="planning.matchedPack"]');
  caseMode.addEventListener('change', () => { if (!caseMode.checked) { volumeMode.checked = false; rowMode.checked = false; matchedMode.checked = false; } });
  volumeMode.addEventListener('change', () => { if (volumeMode.checked) caseMode.checked = true; else rowMode.checked = false; });
  rowMode.addEventListener('change', () => { if (rowMode.checked) { caseMode.checked = true; volumeMode.checked = true; matchedMode.checked = false; } });
  matchedMode.addEventListener('change', () => { if (matchedMode.checked) { caseMode.checked = true; rowMode.checked = false; } });
  const updateHint = () => {
    const v = Number(walkInput.value);
    walkInput.nextElementSibling.textContent = v > 0 ? `= ${fx(1 / v, 2)} s per metre walked` : '';
  };
  walkInput.addEventListener('input', updateHint);
  updateHint();
  $('#setReset').onclick = async () => {
    if (!confirm('Reset every parameter of this project to the defaults?')) return;
    dlg.close();
    await saveProject({ settings: {} });
    withBusy(recompute);
  };
  $('#setApply').onclick = async (e) => {
    e.preventDefault();
    const form = $('#setForm');
    if (!form.reportValidity()) return;
    const over = {};
    const setPath = (path, v) => {
      const ks = path.split('.');
      let o = over;
      ks.slice(0, -1).forEach((k) => (o = o[k] ??= {}));
      o[ks[ks.length - 1]] = v;
    };
    for (const el of form.querySelectorAll('input[type=number], select')) {
      if (!el.name) continue;
      const raw = el.value.trim();
      if (el.name.endsWith('.capacity') || el.name === 'access.returnSec') setPath(el.name, raw === '' ? null : Number(raw));
      else if (el.tagName === 'SELECT') setPath(el.name, raw);
      else if (raw !== '') setPath(el.name, Number(raw));
    }
    over.statusExclude = [...form.querySelectorAll('input[name=exclude]:checked')].map((x) => x.value);
    over.stair = {
      ...(over.stair ?? {}),
      enabled: form.querySelector('input[name="stair.enabled"]').checked,
      classes: [...form.querySelectorAll('input[name=stairClass]:checked')].map((x) => x.value),
    };
    over.fitAll = {
      ...(over.fitAll ?? {}),
      enabled: form.querySelector('input[name="fitAll.enabled"]').checked,
      nioshRangeOnly: form.querySelector('input[name="fitAll.nioshRangeOnly"]').checked,
    };
    over.planning = { caseAware: form.querySelector('input[name="planning.caseAware"]').checked,
      volumeOnly: form.querySelector('input[name="planning.volumeOnly"]').checked,
      frontRowTrial: form.querySelector('input[name="planning.frontRowTrial"]').checked,
      matchedPack: form.querySelector('input[name="planning.matchedPack"]').checked,
      allowBehind: form.querySelector('input[name="planning.allowBehind"]').checked,
      stackInTray: form.querySelector('input[name="planning.stackInTray"]').checked,
      cylinderStack: form.querySelector('input[name="planning.cylinderStack"]').checked,
      cylinderRows: form.querySelector('input[name="planning.cylinderRows"]').checked,
      measuredOnly: form.querySelector('input[name="planning.measuredOnly"]').checked,
      spaceFirst: form.querySelector('input[name="planning.spaceFirst"]').checked,
      asStored: form.querySelector('input[name="planning.asStored"]').checked,
      standardSet: form.querySelector('input[name="planning.standardSet"]').checked };
    over.floorOnly = {
      caseNames: form.querySelector('input[name="floorOnlyNames"]').value.split(',').map((s) => s.trim()).filter(Boolean),
      classes: [...form.querySelectorAll('input[name=floorOnlyClass]:checked')].map((x) => x.value),
      nioshFail: form.querySelector('input[name="floorOnly.nioshFail"]').checked,
      levels: Math.max(1, Math.floor(Number(form.querySelector('input[name="floorOnly.levels"]').value) || 1)),
    };
    const settings = diffFromDefaults(mergeDeep(DEFAULTS, over), DEFAULTS) ?? {};
    dlg.close();
    try {
      await saveProject({ settings });
      withBusy(recompute);
    } catch (err) {
      alert(`Could not save the parameters: ${err.message}`);
    }
  };
  dlg.showModal();
}

/* ------------------------------------------------------------------ project dialog (edit) */

function editProject() {
  if (!state.project) return;
  openProjectDialog({
    dialog: $('#projectDlg'),
    mode: 'edit',
    project: state.project,
    getItems: () => state.items,
    onSaved: (project) => {
      state.project = project;
      state.sel = null;
      renderHeader();
      if (state.items) withBusy(recompute);
    },
    onDeleted: () => {
      // The project is gone: send this window back to the home page.
      location.href = './';
    },
  });
}

function withBusy(fn) {
  busy('Recomputing plan…');
  setTimeout(() => {
    try {
      fn();
    } finally {
      busy(null);
    }
  }, 20);
}

/* ------------------------------------------------------------------ export */

function exportCsv() {
  const P = state.P;
  if (!P) return;
  const algo = state.algo;
  const head = ['barcode', 'name', 'type', 'system', 'family', 'platform', 'size_class', 'class_source', 'status', 'old_cabinet', 'old_level', 'old_slot', 'retrieval_score', 'last_year', 'new_cabinet', 'new_level', 'shelf_surface_mm', 'hand_height_cm', 'lifting_index', 'new_slot', 'staircase_access', 'lift_assist', 'placement',
    'planning_mode', 'storage_unit', 'unit_members', 'box_a_mm', 'box_b_mm', 'box_height_mm', 'box_size_source', 'box_dimensions_estimated', 'unit_retrieval_score', 'blocked_reason', 'case_snapshot', 'lifting_validation'];
  if (P.rowTrial) head.push('row', 'facing_width_mm', 'depth_mm', 'row_x_mm', 'row_y_mm', 'two_row_eligible', 'assumed_outer_tray', 'tray_nesting_conflict');
  if (P.matchedPack) head.push('matched_case', 'shelf_x_mm', 'shelf_y_mm', 'facing_width_mm', 'depth_mm', 'stored_behind_another_box', 'shelf_opening_mm', 'shelf_used_m3', 'shelf_filled_m3', 'shelf_wasted_m3', 'weight_kg', 'weight_source', 'cylinder_stack', 'stack_case_from_bottom');
  head.push('modeled_retrieval_s', 'modeled_return_s', 'blocking_cases');
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.join(',')];
  for (const it of P.items) {
    const i = it.i;
    const p = placement(algo, i);
    const u = P.measured?.byItem[i];
    lines.push(
      [it.b, it.name, it.type, it.system, P.fam[i], P.plat[i], label(P.cls[i]), P.classification.result[i].src, it.status, it.cab, it.dr, it.slot, P.itemF[i].toFixed(2), it.r.y,
        p?.cab.id ?? '', p?.shelf.level ?? '', p?.shelf.surfaceMm ?? '', p && !P.cfg.planning.volumeOnly ? p.shelf.V.toFixed(1) : '', p?.shelf.li != null ? (Number.isFinite(p.shelf.li) ? p.shelf.li.toFixed(2) : 'inf') : '', p?.slot ?? '', p ? (P.cfg.planning.volumeOnly ? 'not assessed' : p.shelf.stair ? 'yes' : 'no') : '', p ? (P.cfg.planning.volumeOnly ? 'not assessed' : p.shelf.assist ? 'yes' : 'no') : '', p ? 'housed' : statusOf(algo, i),
        P.matchedPack ? 'matched-case-packing' : P.rowTrial ? 'front-row-trial' : P.cfg.planning.volumeOnly ? 'volume-space-only' : P.measured ? 'box-aware' : 'legacy', u?.id, u?.members.map((m) => P.items[m].b).join(';'), ...(u?.dims ?? ['', '', '']),
        u?.source, u ? u.estimated ? 'yes' : 'no' : '', u ? P.f[u.rep] : '', u?.blocked, P.measured?.generatedAt, P.cfg.planning.volumeOnly ? 'DEFERRED: weight, reach and lifting not assessed' : 'configured class lifting model',
        ...(P.rowTrial ? [P.results[algo].position[i]?.row, P.results[algo].position[i]?.widthMm, P.results[algo].position[i]?.depthMm,
          P.results[algo].position[i]?.xMm, p ? P.results[algo].position[i].row === 2 ? p.shelf.rows[0].depthMm : 0 : '',
          u.twoRows ? 'yes' : 'no', u.trialAssumedTray ? 'Mike (assumed)' : '', u.nestingConflict ? 'YES: unverified internal fit' : ''] : []),
        ...(P.matchedPack ? (() => {
          const pos = P.results[algo].position[i];
          return [u.matched ? 'yes' : `no: ${u.unmatched}`, pos?.xMm, pos?.yMm, pos?.widthMm, pos?.depthMm, pos ? pos.behind ? 'yes' : 'no' : '',
            p?.shelf.clearMm, p ? (p.shelf.usedMm3 / 1e9).toFixed(4) : '', p ? (p.shelf.filledMm3 / 1e9).toFixed(4) : '',
            p ? ((p.shelf.usedMm3 - p.shelf.filledMm3) / 1e9).toFixed(4) : '', u.matched ? u.kg.toFixed(2) : '', u.matched ? u.kgSource : '',
            pos?.stack ? `S${pos.stack.no}` : '', pos?.stack ? `${pos.stack.layer}/${pos.stack.layers}` : ''];
        })() : []),
        ...(() => {
          const t = p ? unitTimes(P, algo, i) : null;
          return t ? [t.retrievalSec.toFixed(1), t.returnSec.toFixed(1), P.matchedPack ? t.blockers : 'not modeled'] : ['', '', ''];
        })()]
        .map(q)
        .join(','),
    );
  }
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${state.project.id}-plan-${algo}.csv` });
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ------------------------------------------------------------------ events */

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  state.tab = b.dataset.tab;
  render();
});
$('#btnRefresh').onclick = () => loadData(true);
$('#btnRefreshCases').onclick = () => refreshMatchedCases();
$('#btnSettings').onclick = () => openSettings();
$('#btnExport').onclick = exportCsv;
$('#btnEditProject').onclick = () => editProject();
$('#btnLayoutEditor').href = `layout-editor.html?id=${encodeURIComponent(PROJECT_ID)}`;
$('#btnLayoutEditor').target = `hwc-layout-${PROJECT_ID}`;
// The room layout editor saves in its own window; reload the layout and recalculate here.
new BroadcastChannel('hwc-planner').addEventListener('message', async (event) => {
  if (event.data?.type !== 'layout-saved' || event.data.id !== PROJECT_ID) return;
  await loadProject();
  state.sel = null;
  if (state.items) withBusy(recompute);
});

$('#main').addEventListener('click', async (e) => {
  if (e.target.closest('[data-reassign]')) return withBusy(recompute);
  const tabGo = e.target.closest('[data-tab-go]');
  if (tabGo) {
    state.tab = tabGo.dataset.tabGo;
    return render();
  }
  if (e.target.closest('[data-compare-projects]')) return compareProjects();
  const spareAlgo = e.target.closest('[data-spare-algo]');
  if (spareAlgo) {
    state.spareAlgo = spareAlgo.dataset.spareAlgo;
    return render();
  }
  if (e.target.closest('[data-obs-csv]')) return observationsCsv();
  const obsDel = e.target.closest('[data-obs-del]');
  if (obsDel) {
    if (!confirm('Delete this observation?')) return;
    return saveObservations((state.project.observations ?? []).filter((o) => o.id !== obsDel.dataset.obsDel));
  }
  const packedView = e.target.closest('[data-packed-view]');
  if (packedView) {
    state.packedView = packedView.dataset.packedView;
    return render();
  }
  if (e.target.closest('[data-packed-search]')) {
    state.packedQuery = $('#packedQuery').value;
    state.packedPage = 1;
    state.packedShelf = null;
    return render();
  }
  const packedPage = e.target.closest('[data-packed-page]');
  if (packedPage) {
    state.packedPage = Number(packedPage.dataset.packedPage);
    state.packedShelf = null;
    return render();
  }
  const packedShelf = e.target.closest('[data-packed-shelf]');
  if (packedShelf) {
    state.packedShelf = state.packedAnalysis.shelves[Number(packedShelf.dataset.packedShelf)].key;
    render();
    $('#packedShelfDetail').scrollIntoView({ block: 'start' });
    return;
  }
  if (e.target.closest('[data-volume-evidence]')) {
    state.tab = 'algorithms';
    state.algorithmTab = 'volume';
    return render();
  }
  const occupancyView = e.target.closest('[data-occupancy-view]');
  if (occupancyView) {
    state.occupancyView = occupancyView.dataset.occupancyView;
    state.occupancyPage = 1;
    return render();
  }
  const occupancyPage = e.target.closest('[data-occupancy-page]');
  if (occupancyPage) {
    state.occupancyPage = Number(occupancyPage.dataset.occupancyPage);
    return render();
  }
  if (e.target.closest('[data-refresh-cases]')) return refreshMatchedCases();
  if (e.target.closest('[data-show-cases]')) {
    state.tab = 'cases';
    return render();
  }
  if (e.target.closest('[data-case-method]')) {
    state.tab = 'algorithms';
    state.algorithmTab = 'cases';
    return render();
  }
  const caseTab = e.target.closest('[data-case-tab]');
  if (caseTab) {
    state.casesTab = caseTab.dataset.caseTab;
    state.casePage = 1;
    state.caseQuery = '';
    return render();
  }
  const casePage = e.target.closest('[data-case-page]');
  if (casePage) {
    state.casePage = Number(casePage.dataset.casePage);
    return render();
  }
  const algorithmTab = e.target.closest('[data-algorithm-tab]');
  if (algorithmTab) {
    state.algorithmTab = algorithmTab.dataset.algorithmTab;
    return render();
  }
  const open = e.target.closest('[data-open]');
  if (open) return open.dataset.open === 'project' ? editProject() : openSettings();
  const algoBtn = e.target.closest('[data-algo]');
  if (algoBtn) {
    state.algo = algoBtn.dataset.algo;
    state.hardwarePage = 1;
    if (state.algo === 'family' && state.color === 'heat') state.color = 'platform';
    if (state.algo !== 'family' && state.color === 'platform') state.color = 'heat';
    return render();
  }
  const hardwarePage = e.target.closest('[data-hardware-page]');
  if (hardwarePage) {
    state.hardwarePage = Number(hardwarePage.dataset.hardwarePage);
    return render();
  }
  const retrievalPage = e.target.closest('[data-retrieval-page]');
  if (retrievalPage) {
    state.retrievalPage = Number(retrievalPage.dataset.retrievalPage);
    return render();
  }
  const colorBtn = e.target.closest('[data-color]');
  if (colorBtn) {
    state.color = colorBtn.dataset.color;
    return render();
  }
  const find = e.target.closest('[data-find]');
  if (find) {
    state.query = find.dataset.find;
    state.tab = 'find';
    return render();
  }
  const cab = e.target.closest('[data-cab]');
  if (cab) {
    const idx = Number(cab.dataset.cab);
    if (cab.dataset.algoGo) state.algo = cab.dataset.algoGo;
    state.sel = state.tab === 'floor' && state.sel === idx ? null : idx;
    state.tab = 'floor';
    render();
  }
});

$('#main').addEventListener('submit', (e) => {
  if (e.target.id !== 'obsForm') return;
  e.preventDefault();
  const fd = new FormData(e.target);
  const num = (k) => (fd.get(k) === '' ? null : Number(fd.get(k)));
  const o = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, date: fd.get('date'), operator: fd.get('operator').trim(),
    algo: state.algo, barcode: fd.get('barcode').trim(), cabinet: fd.get('cabinet').trim(), retrievalSec: num('retrievalSec'), returnSec: num('returnSec'),
    blockersMoved: num('blockersMoved'), condition: fd.get('condition'), difficulty: num('difficulty'), notes: fd.get('notes').trim() };
  if (!o.barcode && !o.cabinet && o.retrievalSec == null && o.returnSec == null && !o.notes && !o.condition && o.difficulty == null) {
    alert('Fill in at least one measurement, condition or feedback.');
    return;
  }
  saveObservations([...(state.project.observations ?? []), o]);
});

let qTimer;
$('#main').addEventListener('input', (e) => {
  if (e.target.id === 'caseQuery') {
    state.caseQuery = e.target.value;
    state.casePage = 1;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      if (state.tab !== 'cases') return;
      state.caseSearchFocus = { start: e.target.selectionStart, end: e.target.selectionEnd };
      render();
    }, 250);
    return;
  }
  if (e.target.id === 'hardwareQuery') {
    state.hardwareQuery = e.target.value;
    state.hardwarePage = 1;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      if (state.tab !== 'hardware') return;
      state.hardwareSearchFocus = { start: e.target.selectionStart, end: e.target.selectionEnd };
      render();
    }, 250);
    return;
  }
  if (e.target.id === 'retrievalQuery') {
    state.retrievalQuery = e.target.value;
    state.retrievalPage = 1;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      if (state.tab !== 'retrievals') return;
      state.retrievalSearchFocus = { start: e.target.selectionStart, end: e.target.selectionEnd };
      render();
    }, 250);
    return;
  }
  if (e.target.id !== 'q') return;
  state.query = e.target.value;
  clearTimeout(qTimer);
  qTimer = setTimeout(render, 250);
});
$('#main').addEventListener('change', (e) => {
  if (e.target.matches('[data-compare-with]')) {
    state.compareWith = e.target.value;
    return;
  }
  if (e.target.id === 'hardwareEvidence') {
    state.hardwareEvidence = e.target.checked;
    render();
    return;
  }
  if (e.target.id === 'caseSort') {
    state.caseSort = e.target.value;
    state.casePage = 1;
    render();
    return;
  }
  if (e.target.id === 'retrievalSort') {
    state.retrievalSort = e.target.value;
    state.retrievalPage = 1;
    render();
    return;
  }
  if (e.target.id !== 'hardwareCabinet') return;
  state.hardwareCabinet = e.target.value;
  state.hardwarePage = 1;
  render();
});

(async () => {
  if (!PROJECT_ID) {
    location.replace('./');
    return;
  }
  try {
    await loadProject();
  } catch (err) {
    $('#main').innerHTML = `<div class="card warn">Could not open this project: ${esc(err.message)}<br><br><a class="link" href="./">← Back to all projects</a></div>`;
    $('#projectName').textContent = 'Project not found';
    return;
  }
  await loadData();
})();
