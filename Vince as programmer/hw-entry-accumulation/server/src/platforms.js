// Tester platform classification. Anything not listed as growth is legacy.
//
// Matching is normalised (trimmed, upper-cased, inner whitespace collapsed)
// because hw_inventory contains values with trailing spaces such as
// 'LTX TS88 ' and 'EAGLE ETS364 '.
//
// The client mirrors this list in client/js/common.js for the colour tabs —
// keep the two in sync.
const GROWTH_TESTERS = new Set([
  'EAGLE ETS88',
  'EAGLE88',
  'EAGLE ETS364',
  'TER UFLEX',
  'TER FLEX',
  'TER FLEX MQ',
  'MICROFLEX',
  'ULTRAFLEX',
  'SPEA DOT400',
  'SPEA C430X',
  'SPEA SVM400',
  'LTX',
  'LTX MX',
  'LTX MX SSIP',
  'LTX TS88',
  'LTX CX',
  'NIGP3',
]);

const PLATFORMS = ['growth', 'legacy'];

function normaliseTester(tester) {
  return String(tester ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function platformOf(tester) {
  return GROWTH_TESTERS.has(normaliseTester(tester)) ? 'growth' : 'legacy';
}

// Parses a ?platform=growth,legacy query value into a Set, or null when the
// filter isn't in use.
function parsePlatformFilter(value) {
  if (!value) return null;
  const selected = String(value)
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => PLATFORMS.includes(p));
  return selected.length ? new Set(selected) : null;
}

module.exports = { GROWTH_TESTERS, PLATFORMS, platformOf, parsePlatformFilter };
