import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULTS, mergeConfig } from '../public/lib/config.js';
import { naturalBreak2Log } from '../public/lib/stats.js';
import { classifyItems, isLevelDrawer } from '../public/lib/classify.js';
import { niosh, checkShelf, enumerateProfiles, landmarks } from '../public/lib/ergonomics.js';
import { buildRoom, validateLayout, blockGeometry, cabinetRect, walkRoute } from '../public/lib/room.js';
import { familyKey, platformOf } from '../public/lib/family.js';
import { parseScope } from '../public/lib/scope.js';
import { joinSources } from '../server/dataset.js';
import { runPlan, projectConfig } from '../public/lib/plan.js';
import { ProjectStore } from '../server/projects.js';

const readLayout = (f) => JSON.parse(readFileSync(new URL(`../public/layouts/${f}`, import.meta.url), 'utf8'));
const HWC = readLayout('hwc-new-room.json');
const STATIC = readLayout('example-static-room.json');
const cfg = projectConfig({ settings: {} }, validateLayout(HWC).layout);

/* ---------------------------------------------------------------- scope */

test('scope expressions: ranges, single cabinets, prefixes', () => {
  const s = parseScope('WS1-74, J, K; L O');
  for (const c of ['WS1', 'ws9 ', 'WS10', 'WS74', 'J', 'K', 'L', 'O']) assert.ok(s.test(c), c);
  for (const c of ['WS0', 'WS75', 'WS100', 'JA', 'KGU1', 'M', 'WS']) assert.ok(!s.test(c), c);
  assert.ok(parseScope('WS1-WS3').test('WS2'));
  assert.ok(parseScope('KGU*').test('KGU12') && !parseScope('KGU*').test('KG'));
  assert.ok(parseScope('*').test('ANYTHING'));
  assert.equal(parseScope('WS9-3').errors.length, 1);
  assert.equal(parseScope('WS1-K3').errors.length, 1);
  assert.ok(parseScope('  ').empty);
});

test('joinSources keeps every cabinet and attaches retrieval counts + status', () => {
  const inv = {
    hardware: [
      { barcode: 'A1', name: 'CL65/Z/A', type: 'DEDICATED PROBECARD', system: 'TER uFLEX', cabinet: 'ws3 ', drawer: '2f', location: 'HARDWARE CONTROL' },
      { barcode: 'A2', name: 'X', type: 'T', system: 'S', cabinet: 'WS80', drawer: '1' },
      { barcode: 'A3', name: 'Y', type: 'T', system: 'S', cabinet: '', drawer: '1' },
    ],
  };
  const ret = { hardware: [{ BARCODE: 'A1', STAT: 'RELEASED TO PRODUCTION', retrievals: { last_month: 1, last_year: 5, last_3_years: 9, last_5_years: 10, all_time: 20 } }] };
  const ds = joinSources(inv, ret);
  assert.equal(ds.items.length, 2);
  assert.deepEqual(ds.items[0].slice(4, 13), ['WS3', '2F', 'RELEASED TO PRODUCTION', 'HARDWARE CONTROL', 1, 5, 9, 10, 20]);
  assert.equal(ds.items[1][6], 'UNKNOWN');
});

test('joinSources adds located ADI-only hardware, keyed by barcode or ADI hardware ID', () => {
  const inv = {
    hardware: [{ barcode: 'M1', name: 'Maxim', type: 'T', system: 'S', cabinet: 'WS50', drawer: '1' }],
    adiHardware: [
      { barcode: '', adiHardwareId: 'P11532', name: 'L-89978 (#4)', type: 'PRBCARD', system: 'LTX', location: 'TGWHSE1', cabinet: 'WS50', drawer: '2', slot: '-' },
      { barcode: 'A4PC1', adiHardwareId: 'P2', name: 'Retrieved', type: 'DUTBD', system: '', location: 'TGSTAGING', cabinet: 'WS51', drawer: '1', slot: '3' },
      { barcode: 'm1', adiHardwareId: 'P3', name: 'Already in Maxim', cabinet: 'WS50', drawer: '1' },
      { barcode: '', adiHardwareId: 'P4', name: 'Unlocated', location: 'TGWHSE1', cabinet: '', drawer: '' },
    ],
  };
  const ret = { hardware: [{ BARCODE: 'A4PC1', STAT: 'RELEASED TO PRODUCTION', retrievals: { last_year: 4 } }] };
  const ds = joinSources(inv, ret);
  assert.deepEqual(ds.items.map((it) => [it[0], it[4], it[5], it[6]]), [
    ['M1', 'WS50', '1', 'UNKNOWN'], ['P11532', 'WS50', '2', 'ADI TGWHSE1'], ['A4PC1', 'WS51', '1', 'RELEASED TO PRODUCTION'],
  ]);
  assert.equal(ds.items[2][9], 4);
  assert.equal(ds.stats.adiItems, 2);
});

/* ---------------------------------------------------------------- layout */

test('bundled layouts validate', () => {
  const a = validateLayout(HWC);
  assert.deepEqual(a.errors, []);
  assert.equal(a.cabinetCount, 80);
  const b = validateLayout(STATIC);
  assert.deepEqual(b.errors, []);
  assert.equal(b.cabinetCount, 48);
});

test('layout validation reports clear errors', () => {
  assert.ok(validateLayout(null).errors.length);
  const noExit = structuredClone(HWC);
  delete noExit.exit;
  assert.ok(validateLayout(noExit).errors.some((e) => e.includes('exit')));
  const badParked = structuredClone(HWC);
  badParked.blocks[0].parkedAisle = 9;
  assert.ok(validateLayout(badParked).errors.some((e) => e.includes('parkedAisle')));
  const deadSide = structuredClone(STATIC);
  deadSide.blocks[0].racks[0] = { type: 'double', depthMm: 1600, name: 'Wall double' };
  assert.ok(validateLayout(deadSide).errors.some((e) => e.includes('faces no aisle')));
  const dupNames = structuredClone(HWC);
  dupNames.blocks[1].naming = { prefix: 'WS', start: 1 };
  assert.ok(validateLayout(dupNames).errors.some((e) => e.includes('used twice')));
  const outside = structuredClone(STATIC);
  outside.blocks[0].originMm.x = 5000;
  const v = validateLayout(outside);
  assert.deepEqual(v.errors, []);
  assert.ok(v.warnings.some((w) => w.includes('outside the room')));
});

test('HWC layout: 80 named cabinets, geometry closes to the 9500 mm room, access order', () => {
  const room = buildRoom(validateLayout(HWC).layout, cfg);
  assert.equal(room.cabinets.length, 80);
  assert.deepEqual(room.cabinets.map((c) => c.id), Array.from({ length: 80 }, (_, i) => `WS${i + 1}`));
  const b = room.blockById.get('N');
  for (let g = 0; g <= 4; g++) assert.ok(Math.abs(blockGeometry(b, g).u1 + 65 - 9500) < 1e-6);
  const east = room.cabinets.find((c) => c.id === 'WS37'); // north, east fixed row, next to the aisle
  const west = room.cabinets.find((c) => c.id === 'WS4'); // north, west fixed row, against the wall
  assert.ok(east.accessSec < west.accessSec);
  assert.equal(east.moves, 0);
  assert.equal(west.moves, 4);
  assert.equal(east.rowName, 'East fixed row');
  assert.equal(room.cabinets[4].rowName, 'Carriage 1 · west side');
});

test('static layout with rows along x: faces, no carriage moves, route ends at the cabinet', () => {
  const room = buildRoom(validateLayout(STATIC).layout, cfg);
  assert.ok(room.cabinets.every((c) => c.moves === 0 && c.kind === 'fixed'));
  const r1 = room.cabinets[0];
  assert.equal(r1.id, 'R1');
  assert.equal(r1.face, 'S');
  assert.ok(Math.abs(r1.walkM - 9.1) < 1e-9);
  const rect = cabinetRect(room, r1, r1.gap);
  const route = walkRoute(room, r1);
  const end = route[route.length - 1];
  assert.ok(end.x > rect.x0 && end.x < rect.x1, 'route ends in front of the cabinet');
  assert.ok(end.y > rect.y1, 'route ends in the aisle south of the cabinet');
});

test('picking time and walking speed change the round trip but not the cabinet order', () => {
  const L = validateLayout(HWC).layout;
  const base = buildRoom(L, { access: { walkSpeedMps: 1.2, carriageMoveSec: 6, pickSec: 0 } });
  const slow = buildRoom(L, { access: { walkSpeedMps: 0.6, carriageMoveSec: 6, pickSec: 20 } });
  base.cabinets.forEach((c, i) => {
    const s = slow.cabinets[i];
    assert.ok(Math.abs(s.accessSec - (c.walkSec * 2 + c.moveSec + 20)) < 1e-9);
  });
  const walkOnly = buildRoom(L, { access: { walkSpeedMps: 1.2, carriageMoveSec: 0, pickSec: 30 } });
  const walkOnly0 = buildRoom(L, { access: { walkSpeedMps: 1.2, carriageMoveSec: 0, pickSec: 0 } });
  assert.deepEqual(walkOnly.cabinets.map((c) => c.accessRank), walkOnly0.cabinets.map((c) => c.accessRank));
});

/* ---------------------------------------------------------------- engine */

test('natural break separates two log-clusters', () => {
  const nb = naturalBreak2Log([20, 22, 25, 30, 35, 40, 100, 120, 150, 170]);
  assert.ok(nb.threshold > 40 && nb.threshold <= 100, `threshold ${nb.threshold}`);
});

test('classification: <20 large, natural break for tiny, fallback by type+system', () => {
  assert.ok(isLevelDrawer('2F') && isLevelDrawer('12') && !isLevelDrawer('O') && !isLevelDrawer('.'));
  const items = [];
  const shelf = (cab, dr, n, type) => {
    for (let k = 0; k < n; k++) items.push({ cab, dr, type, system: 'SYS' });
  };
  shelf('WS11', '1F', 15, 'MB');
  shelf('WS12', '1F', 12, 'MB');
  shelf('WS40', '2', 30, 'DUT');
  shelf('WS41', '2', 35, 'DUT');
  shelf('WS42', '2', 25, 'DUT');
  shelf('WS1', '1', 150, 'PC');
  shelf('WS2', '1', 120, 'PC');
  shelf('WS3', '1', 100, 'PC');
  shelf('O', 'O', 5, 'MB');
  shelf('WS99', '3', 1, 'PC');
  const r = classifyItems(items, DEFAULTS.classify);
  assert.ok(r.tinyFrom > 35 && r.tinyFrom <= 100);
  const byType = (t, src) => r.result.filter((x, i) => items[i].type === t && x.src === src).map((x) => x.cls);
  assert.ok(byType('MB', 'shelf').every((c) => c === 'L'));
  assert.ok(byType('DUT', 'shelf').every((c) => c === 'M'));
  assert.ok(byType('PC', 'shelf').every((c) => c === 'T'));
  assert.deepEqual([...new Set(byType('MB', 'type+system'))], ['L']);
  assert.deepEqual([...new Set(byType('PC', 'type+system'))], ['T']);
});

test('NIOSH reference: ideal lift gives RWL = 23 kg', () => {
  const n = niosh({ Vcm: 75, Hcm: 25, Dcm: 25, A: 0, FM: 1, coupling: 'good', LC: 23, V0: 75 });
  assert.ok(Math.abs(n.RWL - 23) < 1e-9);
  assert.equal(niosh({ Vcm: 180, Hcm: 25, Dcm: 25 }).RWL, 0);
});

test('landmarks scale with stature', () => {
  const lm = landmarks(cfg.operator);
  assert.ok(Math.abs(lm.shoulder - 135) < 0.5 && Math.abs(lm.knee - 47) < 0.5);
});

test('every enumerated profile fits the cabinet from the layout and passes all lifting rules', () => {
  const { profiles } = enumerateProfiles(cfg);
  assert.ok(profiles.length > 0);
  for (const p of profiles) {
    let s = cfg.cabinet.plinthMm;
    for (const sh of p.shelves) {
      assert.equal(sh.surfaceMm, s);
      assert.ok(checkShelf(sh.surfaceMm, sh.cls, cfg).ok, `${p.code} ${sh.cls}@${sh.surfaceMm}`);
      s += sh.clearMm + cfg.cabinet.shelfMm;
    }
    assert.ok(p.usedTopMm <= cfg.cabinet.heightMm);
    assert.ok(p.counts.L <= 2, 'max 2 large shelves for a 165 cm operator');
  }
  assert.ok(!checkShelf(1300, 'L', cfg).ok, 'large items may not sit above shoulder');
});

test('a taller operator unlocks more large shelf positions, never fewer', () => {
  const L = validateLayout(HWC).layout;
  const short = enumerateProfiles(projectConfig({ settings: { operator: { statureCm: 150 } } }, L));
  const tall = enumerateProfiles(projectConfig({ settings: { operator: { statureCm: 185 } } }, L));
  const maxL = (r) => Math.max(...r.profiles.map((p) => p.counts.L));
  assert.ok(maxL(tall) >= maxL(short));
});

test('family keys and platforms', () => {
  assert.equal(familyKey('CL65/Z/BL OCTAL SITE'), 'CL65');
  assert.equal(familyKey('RT40-1/Z/BL CSP'), 'RT40');
  assert.equal(familyKey('YKW/WLP/110/A/CL65-T5-004244-02  #1610J1803'), 'CL65');
  assert.equal(familyKey('AP/SY/WLP/9/803-0008472-000B STFFENER'), 'AP/SY');
  assert.equal(familyKey('TCGTL/A MOTHERBOARD'), 'TCGTL');
  assert.equal(platformOf('TMT M310'), 'TMT');
  assert.equal(platformOf('EAGLE88'), 'EAGLE');
});

function synthItems() {
  const items = [];
  let i = 0;
  const add = (cab, dr, n, type, fam, y, status = 'RELEASED TO PRODUCTION') => {
    for (let k = 0; k < n; k++) {
      items.push({
        i: i++,
        b: `B${i}`,
        name: `${fam}/Z/A`,
        type,
        system: 'TMT M310',
        cab,
        dr,
        status,
        loc: 'HARDWARE CONTROL',
        r: { m: 0, y: (y * (k + 1)) % 50, y3: y * 3, y5: y * 5, all: y * 10 },
        slot: '',
      });
    }
  };
  for (let s = 0; s < 40; s++) add(`WS${11 + (s % 20)}`, `${1 + Math.floor(s / 20)}F`, 15, 'DEDICATED MOTHERBOARD', `MB${10 + (s % 30)}`, s);
  for (let s = 0; s < 10; s++) add(`WS${40 + s}`, '2', 30, 'DEDICATED DUTBOARD', `DB${10 + s}`, s);
  for (let s = 0; s < 20; s++) add(`WS${1 + (s % 9)}`, `${1 + Math.floor(s / 9)}`, 120, 'DEDICATED PROBECARD', `MB${10 + (s % 30)}`, s);
  add('O', 'O', 200, 'DEDICATED PROBECARD', 'ZZ99', 0, 'OBSOLETE');
  add('M', '1', 50, 'DEDICATED PROBECARD', 'QQ11', 3); // outside the default scope
  return items;
}

const project = (layout, settings = {}, scope = 'WS1-74, J, K, L, O') => ({ layout, scope, settings });

for (const [name, layout] of [['HWC', HWC], ['static', STATIC]]) {
  test(`full plan (${name} layout): capacity respected, no duplicates, only safe shelves, scope and status honoured`, () => {
    const P = runPlan(synthItems(), project(layout));
    assert.ok(P.items.every((it) => it.cab !== 'M'), 'out-of-scope cabinets are dropped');
    assert.ok(P.items.every((it, k) => it.i === k), 'items are re-indexed');
    assert.ok(P.items.filter((it) => it.status === 'OBSOLETE').every((it) => P.status[it.i] === 'excluded'));
    for (const key of ['frequency', 'family']) {
      const R = P.results[key];
      const seen = new Set();
      let placed = 0;
      assert.equal(R.cabinets.length, P.room.cabinets.length);
      for (const cab of R.cabinets) {
        assert.ok(cab, `${key}: every cabinet has a profile`);
        for (const sh of cab.shelves) {
          assert.ok(sh.items.length <= P.cap[sh.cls]);
          assert.ok(checkShelf(sh.surfaceMm, sh.cls, P.cfg, undefined, { stair: sh.stair }).ok);
          for (const it of sh.items) {
            assert.equal(P.cls[it], sh.cls, 'item sits on a shelf of its own size class');
            assert.ok(!seen.has(it));
            seen.add(it);
            placed++;
          }
        }
      }
      const housed = Object.values(P.capacity.housed).reduce((s, a) => s + a.length, 0);
      assert.equal(placed, housed, `${key}: every housed item placed exactly once`);
      const profileUse = new Map();
      R.cabinets.forEach((c) => profileUse.set(c.profileId, (profileUse.get(c.profileId) ?? 0) + 1));
      for (const m of P.capacity.mix) assert.equal(profileUse.get(m.profile.id), m.count);
    }
  });
}

test('frequency puts hot items closer than family; family keeps families tighter', () => {
  const P = runPlan(synthItems(), project(HWC));
  const fr = P.results.frequency.metrics;
  const fa = P.results.family.metrics;
  assert.ok(fr.weightedSec <= fa.weightedSec + 1e-9);
  assert.ok(fa.meanCabinetsPerFamily <= fr.meanCabinetsPerFamily + 1e-9);
});

test('project parameters flow into the plan', () => {
  const a = runPlan(synthItems(), project(HWC, { access: { pickSec: 0 } }));
  const b = runPlan(synthItems(), project(HWC, { access: { pickSec: 30 } }));
  assert.ok(Math.abs(b.results.frequency.metrics.weightedSec - a.results.frequency.metrics.weightedSec - 30) < 1e-6);
  const c = runPlan(synthItems(), project(HWC, { operator: { statureCm: 190 } }));
  assert.equal(c.cfg.operator.statureCm, 190);
  assert.equal(c.cfg.cabinet.heightMm, 2450, 'cabinet height comes from the layout');
  assert.throws(() => runPlan(synthItems(), project({ room: {} })), /Layout file/);
  assert.throws(() => runPlan(synthItems(), project(HWC, {}, 'NOPE1')), /No hardware/);
});

test('staircase: top-ups only fill space above reach; floor layout and default results unchanged', () => {
  const on = runPlan(synthItems(), project(HWC));
  const off = runPlan(synthItems(), project(HWC, { stair: { enabled: false } }));
  assert.deepEqual(on.capacity.mix.map((m) => [m.profile.floorId, m.count]), off.capacity.mix.map((m) => [m.profile.id, m.count]));
  for (const m of on.capacity.mix) {
    const floorTop = Math.max(...m.profile.shelves.filter((s) => !s.stair).map((s) => s.surfaceMm));
    for (const s of m.profile.shelves.filter((x) => x.stair)) {
      assert.ok(s.surfaceMm > floorTop, 'staircase shelves sit above the floor shelves');
      assert.ok(on.cfg.stair.classes.includes(s.cls), `${s.cls} may not be stored on the staircase`);
      assert.ok(!checkShelf(s.surfaceMm, s.cls, on.cfg).ok, 'a staircase shelf is out of reach from the floor');
      assert.ok(checkShelf(s.surfaceMm, s.cls, on.cfg, undefined, { stair: true }).ok);
    }
    assert.ok(m.profile.unusedTopMm <= off.capacity.mix.find((x) => x.profile.id === m.profile.floorId).profile.unusedTopMm);
  }
  // with enough floor slots nobody needs the staircase, so the timings are identical
  assert.equal(on.results.frequency.metrics.stairItems, 0);
  assert.equal(on.results.frequency.metrics.weightedSec, off.results.frequency.metrics.weightedSec);
  assert.equal(on.results.family.metrics.weightedSec, off.results.family.metrics.weightedSec);
});

test('staircase: overflow goes up the stairs least-retrieved first and costs the penalty', () => {
  const tight = { classes: { T: { capacity: 2 } } };
  const P = runPlan(synthItems(), project(HWC, tight));
  const off = runPlan(synthItems(), project(HWC, { ...tight, stair: { enabled: false } }));
  const free = runPlan(synthItems(), project(HWC, { ...tight, stair: { penaltySec: 0 } }));
  const stairT = P.capacity.stairHoused.T;
  assert.ok(stairT.length > 0, 'tiny overflow is housed on staircase shelves');
  assert.equal(P.capacity.stairHoused.L.length, 0, 'large is never stored on the staircase');
  assert.equal(P.capacity.housed.T.length, off.capacity.housed.T.length + stairT.length);
  const stairSet = new Set(stairT);
  const minFloor = Math.min(...P.capacity.housed.T.filter((i) => !stairSet.has(i)).map((i) => P.value[i]));
  assert.ok(stairT.every((i) => P.value[i] <= minFloor), 'only the least-retrieved items go on the staircase');
  for (const key of ['frequency', 'family']) {
    const R = P.results[key];
    const onStair = R.cabinets.flatMap((c) => c.shelves.filter((s) => s.stair).flatMap((s) => s.items));
    assert.deepEqual(new Set(onStair), stairSet, `${key}: exactly the staircase items sit on staircase shelves`);
    assert.equal(R.metrics.stairItems, stairT.length);
    const extra = R.metrics.weightedSec - free.results[key].metrics.weightedSec;
    assert.ok(Math.abs(extra - P.cfg.stair.penaltySec * R.metrics.stairShareOfRetrievals) < 1e-6, `${key}: +${P.cfg.stair.penaltySec} s per staircase retrieval`);
  }
});

/* ---------------------------------------------------------------- algorithm 3: fit-all */

test('fit-all: with enough safe space nothing needs a lift assist; it can be switched off', () => {
  const P = runPlan(synthItems(), project(HWC));
  const R = P.results.fitall;
  assert.ok(R, 'fit-all runs by default');
  assert.equal(Object.values(R.capacity.overflow).reduce((s, a) => s + a.length, 0), 0);
  assert.equal(R.metrics.assistItems, 0);
  assert.equal(R.metrics.itemsHoused, P.active.length);
  const off = runPlan(synthItems(), project(HWC, { fitAll: { enabled: false } }));
  assert.equal(off.results.fitall, undefined);
});

test('fit-all: houses everything, uses as few lift-assist shelves as possible, least-retrieved items go there', () => {
  const tight = { classes: { L: { capacity: 3 } } }; // 600 Large items → 200 Large shelves, more than the safe positions
  const P = runPlan(synthItems(), project(HWC, tight));
  const base = Object.values(P.capacity.overflow).reduce((s, a) => s + a.length, 0);
  assert.ok(base > 0, 'algorithms 1–2 overflow in this scenario');
  const R = P.results.fitall;
  const cap = R.capacity;
  assert.equal(Object.values(cap.overflow).reduce((s, a) => s + a.length, 0), 0, 'no overflow');
  assert.ok(R.metrics.assistItems > 0);
  assert.equal(R.cfg.classes.L.clearMm, 580);
  // Lift-assist shelves in use cannot be fewer than the Large shelves that do not fit safely.
  const safeL = cap.floorShelves.L + cap.stairShelves.L;
  assert.equal(cap.assistShelvesUsed, Math.ceil((P.demand.L.length - safeL * P.cap.L) / P.cap.L));
  const assist = new Set(cap.assistHoused.L);
  const minSafe = Math.min(...cap.housed.L.filter((i) => !assist.has(i)).map((i) => P.value[i]));
  assert.ok(cap.assistHoused.L.every((i) => P.value[i] <= minSafe), 'least-retrieved first');
  const assistAll = new Set(Object.values(cap.assistHoused).flat());
  const seen = new Set();
  for (const cab of R.cabinets) {
    for (const sh of cab.shelves) {
      assert.ok(sh.surfaceMm + sh.clearMm <= P.cfg.cabinet.heightMm, 'shelf fits the cabinet');
      if (sh.assist) {
        assert.ok(!checkShelf(sh.surfaceMm, sh.cls, R.cfg).ok, 'an assist shelf fails from the floor');
        assert.ok(!(R.cfg.stair.classes.includes(sh.cls) && checkShelf(sh.surfaceMm, sh.cls, R.cfg, undefined, { stair: true }).ok), '… and from the step');
        assert.ok(sh.reasons.length > 0);
      } else {
        assert.ok(checkShelf(sh.surfaceMm, sh.cls, R.cfg, undefined, { stair: sh.stair }).ok, 'other shelves pass the lifting rules');
      }
      for (const it of sh.items) {
        assert.equal(P.cls[it], sh.cls);
        assert.ok(!seen.has(it));
        seen.add(it);
        assert.equal(sh.assist, assistAll.has(it), 'exactly the planned items sit on lift-assist shelves');
      }
    }
  }
  assert.equal(seen.size, P.active.length, 'every active item placed exactly once');
  assert.equal(R.metrics.assistItems, assistAll.size);
});

test('fit-all: lift-assist shelves can be kept inside the NIOSH range', () => {
  const P = runPlan(synthItems(), project(HWC, { classes: { L: { capacity: 3 } }, fitAll: { nioshRangeOnly: true } }));
  for (const m of P.results.fitall.capacity.mix) for (const s of m.profile.shelves) if (s.assist && s.cls !== 'T') assert.ok(s.Vr <= 175 + 1e-9);
});

/* ---------------------------------------------------------------- project store */

test('project store: seed, create, update, validate, delete', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hwc-proj-'));
  try {
    const layoutsDir = path.join(dir, 'layouts');
    await mkdir(layoutsDir);
    await writeFile(path.join(layoutsDir, 'seed.json'), JSON.stringify(HWC));
    const store = new ProjectStore(path.join(dir, 'projects'), path.join(layoutsDir, 'seed.json'));
    await store.init();
    let list = await store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'new-hwc-room');
    assert.equal(list[0].cabinetCount, 80);

    await assert.rejects(store.remove('new-hwc-room'), /only project/);
    await assert.rejects(store.create({ name: 'X', layout: { room: {} } }), (e) => e.status === 400 && e.details.length > 0);
    await assert.rejects(store.create({ name: '', layout: STATIC }), /name/);
    await assert.rejects(store.create({ name: 'Bad scope', layout: STATIC, scope: 'WS9-1' }), /source cabinet/);

    const { project: p } = await store.create({ name: 'Room B', layout: STATIC, scope: 'WS1-36', settings: { access: { pickSec: 15 } } });
    assert.match(p.id, /^room-b-[0-9a-f]{6}$/);
    const copy = (await store.create({ name: 'Copy of seed', copyFrom: 'new-hwc-room' })).project;
    assert.equal(copy.layout.name, HWC.name);

    const { project: upd } = await store.update(p.id, { settings: { operator: { statureCm: 175 } }, name: 'Room B2' });
    assert.equal(upd.name, 'Room B2');
    assert.deepEqual(upd.settings, { operator: { statureCm: 175 } });
    await assert.rejects(store.update(p.id, { layout: { blocks: [] } }), /layout/);

    list = await store.list();
    assert.equal(list.length, 3);
    await store.remove(p.id);
    assert.equal((await store.list()).length, 2);
    await assert.rejects(store.get('../etc'), /not found/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
