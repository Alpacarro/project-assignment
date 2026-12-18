// Day boundaries and hour-of-day buckets are always Thailand time, regardless of
// where the Node process happens to be running. Thailand has no DST, so its
// offset is a constant +07:00.
const PLANT_TIME_ZONE = 'Asia/Bangkok';
const PLANT_UTC_OFFSET = '+07:00';

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: PLANT_TIME_ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function plantParts(date) {
  const out = {};
  for (const part of partsFormatter.formatToParts(date)) out[part.type] = part.value;
  return out;
}

// 'YYYY-MM-DD' for the given instant, in Thailand time.
function plantDateKey(date) {
  const p = plantParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

function plantHour(date) {
  return Number(plantParts(date).hour) % 24;
}

// Epoch seconds for Thailand midnight at the start of the day containing `date`.
function plantStartOfDayEpochSeconds(date = new Date()) {
  return Date.parse(`${plantDateKey(date)}T00:00:00${PLANT_UTC_OFFSET}`) / 1000;
}

module.exports = {
  PLANT_TIME_ZONE,
  plantDateKey,
  plantHour,
  plantStartOfDayEpochSeconds,
};
