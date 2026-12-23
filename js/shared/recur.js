// Dates that work the same in the browser and on the server, and repeating
// events. The browser uses its own time zone; the server passes 'Europe/London',
// because its own clock is on UTC and would be an hour out all summer.

const DAY = 864e5;
const formatters = new Map();

function formatter(tz) {
  if (!formatters.has(tz)) {
    formatters.set(tz, new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  return formatters.get(tz);
}

// The clock on the wall at a moment: { y, mo (0-11), d, h, mi, wd (0 = Sunday) }.
export function wall(ms, tz) {
  if (!tz) {
    const t = new Date(ms);
    return { y: t.getFullYear(), mo: t.getMonth(), d: t.getDate(), h: t.getHours(), mi: t.getMinutes(), wd: t.getDay() };
  }
  const p = Object.fromEntries(formatter(tz).formatToParts(ms).map((x) => [x.type, +x.value]));
  return { y: p.year, mo: p.month - 1, d: p.day, h: p.hour, mi: p.minute, wd: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}

// The other way round. Days past the end of a month roll over, like Date does.
export function fromWall(y, mo, d, h = 0, mi = 0, tz) {
  if (!tz) return new Date(y, mo, d, h, mi).getTime();
  const guess = Date.UTC(y, mo, d, h, mi);
  const offset = (ms) => { const w = wall(ms, tz); return Date.UTC(w.y, w.mo, w.d, w.h, w.mi) - Math.floor(ms / 60e3) * 60e3; };
  const first = guess - offset(guess);
  return guess - offset(first);
}

export const dayStart = (ms, tz, plus = 0) => { const w = wall(ms, tz); return fromWall(w.y, w.mo, w.d + plus, 0, 0, tz); };
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (ms, tz) => { const w = wall(ms, tz); return `${w.y}-${pad(w.mo + 1)}-${pad(w.d)}`; };

export const REPEATS = {
  day: 'Every day', weekday: 'Every weekday', week: 'Every week', fortnight: 'Every two weeks', month: 'Every month', year: 'Every year',
};

// Every time an event happens between two moments. A one-off gives itself.
export function occurrences(e, from, to, tz) {
  if (!e.repeat) return e.end > from && e.start < to ? [e] : [];
  const out = [];
  const length = e.end - e.start;
  const days = Math.max(1, Math.round(length / DAY));
  const s = wall(e.start, tz);
  const until = e.repeatUntil ?? Infinity;
  const skips = e.skips || [];
  const step = { day: 1, weekday: 1, week: 7, fortnight: 14 }[e.repeat];

  const at = (n) => {
    if (step) return fromWall(s.y, s.mo, s.d + n * step, s.h, s.mi, tz);
    const y = e.repeat === 'year' ? s.y + n : s.y;
    const mo = e.repeat === 'month' ? s.mo + n : s.mo;
    // The 31st (or 29 February) uses the last day of shorter months.
    const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return fromWall(y, mo, Math.min(s.d, last), s.h, s.mi, tz);
  };

  // Jump close to `from` rather than counting up from years ago.
  const approx = { month: 31 * DAY, year: 366 * DAY }[e.repeat] || step * DAY;
  let n = Math.max(0, Math.floor((from - length - e.start) / approx) - 1);
  for (let guard = 0; guard < 1500; guard++, n++) {
    const start = at(n);
    if (start >= to || start > until) break;
    const end = e.allDay ? dayStart(start, tz, days) : start + length;
    if (end <= from) continue;
    if (e.repeat === 'weekday' && [0, 6].includes(wall(start, tz).wd)) continue;
    const key = dayKey(start, tz);
    if (skips.includes(key)) continue;
    out.push({ ...e, start, end, occ: key });
  }
  return out;
}

export function occurrencesIn(events, from, to, tz) {
  return events.flatMap((e) => occurrences(e, from, to, tz)).sort((a, b) => a.start - b.start);
}
