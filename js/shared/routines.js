// Two things that are easy to forget: what the kids need to take to school, and
// paperwork that runs out. Used by the app and by the server's notifications.
//
//   { kind: 'kit', title: 'PE kit', who, days: [1-5, 0 is Sunday], holidays, log: ['2027-01-12'] }
//   { kind: 'renewal', title: 'MOT', who, date: '2027-03-14', months: 12 (0 for one-off), ahead: 28 }

import { wall, dayStart, dayKey, occurrencesIn } from './recur.js';

const OFF = /\b(half[- ]?terms?|holidays?|inset|no school|school (?:is )?closed|bank holiday|(?:christmas|easter|summer|term) break)\b/i;

// An all-day "half term" or "INSET day" in the calendar means no school bag.
export function schoolOut(personId, day, events, tz) {
  return occurrencesIn(events.filter((e) => e.allDay && OFF.test(e.title)), dayStart(day, tz), dayStart(day, tz, 1), tz)
    .some((e) => e.people.includes('all') || e.people.includes(personId));
}

// What needs taking on the day that `ms` falls in.
export function kitOn(ms, items, events, people, tz) {
  const wd = wall(ms, tz).wd;
  return (items || []).filter((x) => x.kind === 'kit' && x.days?.includes(wd) && people.some((p) => p.id === x.who) && (x.holidays || !schoolOut(x.who, ms, events, tz)));
}
export const isPacked = (x, ms, tz) => (x.log || []).includes(dayKey(ms, tz));

// Whole days until something runs out. Negative once it has.
export function daysLeft(x, now, tz) {
  const [y, m, d] = x.date.split('-').map(Number);
  const w = wall(now, tz);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(w.y, w.mo, w.d)) / 864e5);
}
export const renewals = (items, now, tz) => (items || []).filter((x) => x.kind === 'renewal' && /^\d{4}-\d\d-\d\d$/.test(x.date))
  .map((x) => ({ ...x, days: daysLeft(x, now, tz) })).sort((a, b) => a.days - b.days);
export const renewalsDue = (items, now, tz) => renewals(items, now, tz).filter((x) => x.days <= (x.ahead ?? 28));

// Mornings when it's worth a mention: when the warning starts, a week before,
// the day before, on the day, and weekly once it's late.
export const mentionToday = (x) => [x.ahead ?? 28, 7, 1, 0].includes(x.days) || (x.days < 0 && x.days > -90 && x.days % 7 === 0);

export const runsOut = (x) => {
  const n = Math.abs(x.days);
  const long = n === 1 ? '1 day' : n < 14 ? `${n} days` : `${Math.round(n / 7)} weeks`;
  return x.days === 0 ? 'runs out today' : x.days === 1 ? 'runs out tomorrow' : x.days < 0 ? `ran out ${long} ago` : `runs out in ${long}`;
};

// The date after it's been renewed. Early renewals keep the old date.
export function nextDate(x, now, tz) {
  let [y, m, d] = x.date.split('-').map(Number);
  const today = dayKey(now, tz);
  let key = x.date;
  const pad = (n) => String(n).padStart(2, '0');
  for (let i = 1; i < 200 && (i === 1 || key <= today); i++) {
    const at = new Date(Date.UTC(y, m - 1 + x.months * i, 1));
    const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
    key = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
  }
  return key;
}

const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
// "Monty: PE kit and library book"
export function kitText(kit, nameOf) {
  const by = new Map();
  for (const x of kit) by.set(x.who, [...(by.get(x.who) || []), x.title]);
  return [...by].map(([who, what]) => `${nameOf(who)}: ${list(what)}`).join('. ');
}
