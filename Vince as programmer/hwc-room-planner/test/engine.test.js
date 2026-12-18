import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, mergeConfig } from '../public/lib/config.js';
import { naturalBreak2Log } from '../public/lib/stats.js';
import { classifyItems, isLevelDrawer } from '../public/lib/classify.js';
import { niosh, checkShelf, enumerateProfiles, landmarks } from '../public/lib/ergonomics.js';
import { buildRoom, layoutX, PLAN } from '../public/lib/room.js';
import { familyKey, platformOf } from '../public/lib/family.js';
import { inScopeCabinet } from '../public/lib/scope.js';
import { joinSources } from '../server/dataset.js';
import { runPlan } from '../public/lib/plan.js';

const cfg = mergeConfig(DEFAULTS, {});

test('scope covers WS1-WS74 and J/K/L/O only', () => {
  for (const c of ['WS1', 'WS9', 'WS10', 'WS74', 'J', 'K', 'L', 'O']) assert.ok(inScopeCabinet(c), c);
  for (const c of ['WS0', 'WS75', 'WS100', 'JA', 'KGU1', 'M', 'WS']) assert.ok(!inScopeCabinet(c), c);
});

test('joinSources filters scope and attaches retrieval counts + status', () => {
  const inv = {
    hardware: [
      { barcode: 'A1', name: 'CL65/Z/A', type: 'DEDICATED PROBECARD', system: 'TER uFLEX', cabinet: 'ws3 ', drawer: '2f', location: 'HARDWARE CONTROL' },
      { barcode: 'A2', name: 'X', type: 'T', system: 'S', cabinet: 'WS80', drawer: '1' },
    ],
  };
  const ret = { hardware: [{ BARCODE: 'A1', STAT: 'RELEASED TO PRODUCTION', retrievals: { last_month: 1, last_year: 5, last_3_years: 9, last_5_years: 10, all_time: 20 } }] };
  const ds = joinSources(inv, ret);
  assert.equal(ds.items.length, 1);
  assert.deepEqual(ds.items[0].slice(4, 13), ['WS3', '2F', 'RELEASED TO PRODUCTION', 'HARDWARE CONTROL', 1, 5, 9, 10, 20]);
});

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
  shelf('O', 'O', 5, 'MB'); // no level -> vote
  shelf('WS99', '3', 1, 'PC'); // sparse -> vote
  const r = classifyItems(items, cfg.classify);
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

test('every enumerated profile fits the cabinet and passes all lifting rules', () => {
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
  const short = enumerateProfiles(mergeConfig(DEFAULTS, { operator: { statureCm: 150 } }));
  const tall = enumerateProfiles(mergeConfig(DEFAULTS, { operator: { statureCm: 185 } }));
  const maxL = (r) => Math.max(...r.profiles.map((p) => p.counts.L));
  assert.ok(maxL(tall) >= maxL(short));
});

test('room has 80 uniquely named cabinets with sensible access costs', () => {
  const room = buildRoom(cfg);
  assert.equal(room.cabinets.length, 80);
  assert.equal(new Set(room.cabinets.map((c) => c.id)).size, 80);
  assert.deepEqual(room.cabinets.map((c) => c.id), Array.from({ length: 80 }, (_, i) => `WS${i + 1}`));
  for (let g = 0; g <= 4; g++) assert.ok(Math.abs(layoutX(g).endX + 65 - PLAN.widthMm) < 1e-6);
  const east = room.cabinets.find((c) => c.id === 'WS37'); // north, east fixed row, next to the aisle
  const west = room.cabinets.find((c) => c.id === 'WS4'); // north, west fixed row, against the wall
  assert.ok(east.accessSec < west.accessSec);
  assert.equal(east.moves, 0);
  assert.equal(west.moves, 4);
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
  return items;
}

test('full plan: capacity respected, no duplicates, only safe shelves, status filter honoured', () => {
  const items = synthItems();
  const P = runPlan(items, {});
  assert.ok(P.items.filter((it) => it.status === 'OBSOLETE').every((it) => P.status[it.i] === 'excluded'));
  for (const key of ['frequency', 'family']) {
    const R = P.results[key];
    const seen = new Set();
    let placed = 0;
    for (const cab of R.cabinets) {
      assert.ok(cab, `${key}: every cabinet has a profile`);
      for (const sh of cab.shelves) {
        assert.ok(sh.items.length <= P.cap[sh.cls]);
        assert.ok(checkShelf(sh.surfaceMm, sh.cls, P.cfg).ok);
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

test('frequency puts hot items closer than family; family keeps families tighter', () => {
  const P = runPlan(synthItems(), {});
  const fr = P.results.frequency.metrics;
  const fa = P.results.family.metrics;
  assert.ok(fr.weightedSec <= fa.weightedSec + 1e-9);
  assert.ok(fa.meanCabinetsPerFamily <= fr.meanCabinetsPerFamily + 1e-9);
});
