// Turns events into a calendar file that Apple, Google and Outlook understand.
// Used for "Export" in the app and for the private calendar link on the server.

import { wall, dayKey } from './recur.js';

const TZ = 'Europe/London';
const pad = (n) => String(n).padStart(2, '0');
const text = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').replace(/([,;])/g, '\\$1');
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const date = (ms, tz) => dayKey(ms, tz).replace(/-/g, '');
const local = (ms) => { const w = wall(ms, TZ); return `${w.y}${pad(w.mo + 1)}${pad(w.d)}T${pad(w.h)}${pad(w.mi)}00`; };
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// Lines can't be longer than 75 bytes, so long ones are folded.
function fold(line) {
  const bytes = new TextEncoder();
  let out = ''; let len = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    if (len + n > 74) { out += '\r\n '; len = 1; }
    out += ch; len += n;
  }
  return out;
}

const RULES = { day: 'FREQ=DAILY', weekday: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', week: 'FREQ=WEEKLY', fortnight: 'FREQ=WEEKLY;INTERVAL=2', month: 'FREQ=MONTHLY', year: 'FREQ=YEARLY' };

function rule(e, tz) {
  let r = RULES[e.repeat];
  const w = wall(e.start, tz);
  // Match the app: the 31st falls on the last day of shorter months.
  if (e.repeat === 'month' && w.d > 28) r += `;BYMONTHDAY=${Array.from({ length: w.d - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`;
  if (e.repeat === 'year' && w.mo === 1 && w.d === 29) r += ';BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1';
  if (e.repeatUntil) r += `;UNTIL=${e.allDay ? date(e.repeatUntil, tz) : utc(e.repeatUntil)}`;
  return r;
}

// `tz` is the time zone the all-day dates were made in (the browser's own if left out).
export function buildIcs({ name, events, who, tz }) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family OS//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${text(name || 'Family OS')}`, `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE', `TZID:${TZ}`,
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0100', 'TZNAME:BST', 'DTSTART:19700329T010000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0000', 'TZNAME:GMT', 'DTSTART:19701025T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@familyos`, `DTSTAMP:${utc(e.updated || Date.now())}`);
    if (e.allDay) lines.push(`DTSTART;VALUE=DATE:${date(e.start, tz)}`, `DTEND;VALUE=DATE:${date(e.end, tz)}`);
    else lines.push(`DTSTART;TZID=${TZ}:${local(e.start)}`, `DTEND;TZID=${TZ}:${local(e.end)}`);
    if (e.repeat) {
      lines.push(`RRULE:${rule(e, tz)}`);
      for (const k of e.skips || []) {
        lines.push(e.allDay ? `EXDATE;VALUE=DATE:${k.replace(/-/g, '')}` : `EXDATE;TZID=${TZ}:${k.replace(/-/g, '')}${local(e.start).slice(8)}`);
      }
    }
    const label = who(e);
    lines.push(`SUMMARY:${text(label ? `${e.title} (${label})` : e.title)}`);
    if (e.notes) lines.push(`DESCRIPTION:${text(e.notes)}`);
    if (e.location) lines.push(`LOCATION:${text(e.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

// Reads a repeat rule from an imported file. Rules we can't show exactly come
// back as null, and the import says so rather than getting the dates wrong.
export function readRule(value, startMs) {
  const p = Object.fromEntries(value.toUpperCase().split(';').map((x) => x.split('=')));
  const every = +(p.INTERVAL || 1);
  const days = p.BYDAY ? p.BYDAY.split(',') : null;
  if (p.COUNT || p.BYSETPOS || p.BYMONTHDAY) return null;
  if (p.FREQ === 'DAILY' && every === 1 && !days) return 'day';
  if (p.FREQ === 'WEEKLY') {
    if (every === 1 && days?.length === 5 && !days.includes('SA') && !days.includes('SU')) return 'weekday';
    if (days && (days.length > 1 || days[0] !== BYDAY[wall(startMs).wd])) return null;
    return { 1: 'week', 2: 'fortnight' }[every] || null;
  }
  if (p.FREQ === 'MONTHLY' && every === 1 && !days) return 'month';
  if (p.FREQ === 'YEARLY' && every === 1 && !days) return 'year';
  return null;
}
