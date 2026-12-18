// The `hist` table records wall-clock times from the Sunnyvale server, which
// observes US Pacific daylight saving (UTC-7 in summer, UTC-8 in winter). The
// MySQL driver returns those values as bare strings with no offset, so they must
// be interpreted against that zone rather than the Node process zone.
const SOURCE_TIME_ZONE = 'America/Los_Angeles';

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SOURCE_TIME_ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

// How far the source zone is from UTC at a given instant, in milliseconds.
function zoneOffsetMs(instantMs) {
  const parts = formatter.formatToParts(new Date(instantMs));
  const f = {};
  for (const p of parts) f[p.type] = p.value;

  const hour = Number(f.hour) % 24; // some engines report midnight as 24
  const asIfUtc = Date.UTC(
    Number(f.year),
    Number(f.month) - 1,
    Number(f.day),
    hour,
    Number(f.minute),
    Number(f.second)
  );
  return asIfUtc - instantMs;
}

// US DST transitions land on an hour boundary, so the offset is constant within
// any given wall-clock hour. Caching per hour keeps a full rebuild from running
// hundreds of thousands of Intl lookups.
const offsetCache = new Map();

const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;

// Converts a 'YYYY-MM-DD HH:mm:ss' wall-clock string in the source zone to a
// Unix epoch in seconds. Returns NaN for unparseable values such as MySQL's
// '0000-00-00 00:00:00' zero date.
function sourceTimestampToEpochSeconds(timestamp) {
  if (!timestamp) return NaN;

  const match = TIMESTAMP_PATTERN.exec(String(timestamp));
  if (!match) return NaN;

  const [, year, month, day, hour, minute, second] = match.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;

  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);

  const cacheKey = wallAsUtc - (wallAsUtc % 3600000);
  let offset = offsetCache.get(cacheKey);

  if (offset === undefined) {
    // Resolve the offset by fixed point: the first guess can be wrong near a
    // transition, so re-derive it from the corrected instant.
    offset = zoneOffsetMs(wallAsUtc);
    offset = zoneOffsetMs(wallAsUtc - offset);
    offsetCache.set(cacheKey, offset);
  }

  return Math.floor((wallAsUtc - offset) / 1000);
}

module.exports = { SOURCE_TIME_ZONE, sourceTimestampToEpochSeconds };
