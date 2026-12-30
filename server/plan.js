// Decides which notifications to send right now, and when to look again. Has no
// side effects, so it can be tested. server/notify.js does the sending.
//
// Quiet by design: messages wait for the good moment the app already picked,
// and every alert has a key so it is only ever sent once.

import { wall, fromWall, dayStart, dayKey, occurrencesIn } from '../js/shared/recur.js';
import { clashes, clashText } from '../js/shared/clash.js';
import { needsLift, liftFor, liftsToSort, liftsBy, bringNote } from '../js/shared/lifts.js';
import { kitOn, isPacked, kitText, renewals, mentionToday, runsOut } from '../js/shared/routines.js';
import { canChase, chaseGap, isYes, asQuestion, onTheDay } from '../js/shared/chase.js';
import { weatherSays } from '../js/shared/weather.js';
import { spot, worthSaying, fit } from '../js/shared/ahead.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const WEEK_HOUR = 18;
const EVENING_HOUR = 20;
const LATE = 6 * HOUR; // don't announce things that went stale while the server was away

const clock = (ms, tz) => {
  const { h, mi } = wall(ms, tz);
  return `${h % 12 || 12}${mi ? `:${String(mi).padStart(2, '0')}` : ''}${h >= 12 ? 'pm' : 'am'}`;
};
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const isFor = (e, id) => e.people.includes('all') || e.people.includes(id);
const clip = (s, n = 180) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function isGoodTime(person, events, now, tz) {
  const w = wall(now, tz);
  const mins = w.h * 60 + w.mi;
  const windows = person.goodTimes?.length ? person.goodTimes : [[480, 1200]];
  if (!windows.some(([a, b]) => mins >= a && mins < b)) return false;
  return !occurrencesIn(events, now - 10 * MIN, now + 10 * MIN, tz).some((e) => !e.allDay && isFor(e, person.id));
}

function relayText(r, names, now, tz) {
  const from = names[r.from] || 'Someone';
  const t = onTheDay(r, now, tz);
  if (r.self) return ['Your to-do', capital(t.replace(/^to\s+/i, ''))];
  if (r.kind === 'ask') return [`${from} wants to ask you`, asQuestion(t, names[r.to])];
  if (r.kind === 'tell') return [`${from} says`, capital(t.replace(/^that\s+/i, ''))];
  return [`${from} asked me to remind you`, capital(t.replace(/^to\s+/i, ''))];
}

// family: { people, events, relays, items }; members: [{ userId, personId, prefs }]
// Returns { updates: [{ id, was, patch }], pushes: [{ userId, key, title, body, url }] }.
// `forecasts` is { personId: hours }, and only needed when wantsWeather says so.
export function planFamily({ people, events, relays, items = [] }, members, now, tz = 'Europe/London', forecasts = {}) {
  const updates = [];
  const pushes = [];
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const byId = Object.fromEntries(people.map((p) => [p.id, p]));
  const account = Object.fromEntries(members.filter((m) => m.personId).map((m) => [m.personId, m]));
  const push = (personId, pref, key, title, body, url) => {
    const m = account[personId];
    if (m && m.prefs?.[pref] !== false) pushes.push({ userId: m.userId, key, title: clip(title, 80), body: clip(body), url });
  };

  for (const r of relays) {
    const person = byId[r.to];
    if (!person) continue;
    if (r.status === 'queued' && (r.deliverAt ?? 0) <= now) {
      if (r.deliverAt == null && !isGoodTime(person, events, now, tz)) continue;
      updates.push({ id: r.id, was: { status: 'queued' }, patch: { status: 'delivered', delivered_at: now, last_nudged_at: now } });
      push(r.to, 'pushMessages', `relay-${r.id}-0`, ...relayText(r, names, now, tz), 'messages');
    } else if (r.status === 'delivered') {
      const quietFor = now - (r.lastNudgedAt ?? r.deliveredAt ?? 0);
      if (canChase(r, now) && quietFor >= chaseGap(r) && isGoodTime(person, events, now, tz)) {
        updates.push({ id: r.id, was: { status: 'delivered', chases: r.chases }, patch: { chases: r.chases + 1, last_nudged_at: now } });
        push(r.to, 'pushMessages', `relay-${r.id}-${r.chases + 1}`, ...relayText(r, names, now, tz), 'messages');
      } else if (quietFor < LATE) {
        // The app may have marked it delivered first, so make sure the alert still goes.
        push(r.to, 'pushMessages', `relay-${r.id}-${r.chases}`, ...relayText(r, names, now, tz), 'messages');
      }
    } else if (r.status === 'done' && r.reply && !r.self && now - (r.repliedAt ?? 0) < LATE) {
      // A no to a lift means it's back to being nobody's.
      const still = ['lift', 'lifts'].includes(r.action?.type) && !isYes(r.reply) && spot({ people, events, relays, items }, r.from, now, tz, { group: false })
        .find((p) => p.kind === 'lift' && (r.action.list || [r.action]).some((x) => p.key === `lift|${x.event}|${x.start}`));
      push(r.from, 'pushMessages', `reply-${r.id}`, `${names[r.to]} replied`, still ? `${r.reply} · ${still.say}` : r.reply, still ? 'today' : 'messages');
    }
  }

  // "Harry to Dentist at 3pm"
  const kidsIn = (e) => list(e.people.map((x) => names[x]).filter(Boolean));
  const lift = (e) => `${kidsIn(e)} to ${e.title} at ${clock(e.start, tz)}`;

  // An hour before anything with a time. Parents hear about the kids' things
  // too, or just the one taking them once that's settled.
  const parents = people.filter((p) => p.role === 'parent').map((p) => p.id);
  for (const e of occurrencesIn(events, now, now + HOUR + 1, tz)) {
    if (e.allDay || e.start <= now || e.start > now + HOUR) continue;
    const going = e.people.includes('all') ? people.map((p) => p.id) : e.people;
    const by = liftFor(e, items, people, tz);
    const unsorted = !by && needsLift(e, people);
    for (const id of new Set([...going, ...(by && by !== 'none' ? [by] : unsorted ? parents : [])])) {
      const mine = going.includes(id);
      const title = mine ? `${e.title} at ${clock(e.start, tz)}` : by ? `Take ${lift(e)}` : `${kidsIn(e)}: ${e.title} at ${clock(e.start, tz)}`;
      const left = Math.round((e.start - now) / MIN);
      push(id, 'pushEvents', `event-${e.id}-${e.start}`, title, `In ${left >= 55 ? 'an hour' : `${left} minutes`}${e.location ? `, ${e.location}` : ''}${unsorted && !mine ? '. Nobody’s down to take them.' : ''}`, 'calendar');
    }
  }

  // Each person's morning rundown, during the hour they chose.
  const today = dayKey(now, tz);
  const d0 = dayStart(now, tz);
  const d1 = dayStart(now, tz, 1);
  for (const m of members) {
    const person = byId[m.personId];
    if (!person || wall(now, tz).h !== +(m.prefs?.rundownHour ?? 7)) continue;
    const mine = occurrencesIn(events, d0, d1, tz).filter((e) => isFor(e, person.id) && (e.allDay || e.end > now));
    // Anything that needs them goes first, where a phone won't cut it off.
    const due = spot({ people, events, relays, items }, person.id, now, tz, { group: false }).filter((p) => worthSaying(p, now, tz));
    const parts = [...due.slice(0, 2).map((p) => p.say), due.length > 2 ? `${due.length - 2} more to sort.` : '', mine.length
      ? `${capital(list(mine.slice(0, 4).map((e) => (e.allDay ? e.title : `${e.title} ${clock(e.start, tz)}`))))}${mine.length > 4 ? ` and ${mine.length - 4} more` : ''}.`
      : 'Nothing in your calendar today.'];
    const driving = liftsBy(person.id, people, events, items, d0, d1, tz);
    if (driving.length) parts.push(`You’re taking ${list(driving.slice(0, 3).map(lift))}.`);
    parts.push(...weatherSays(forecasts[person.id], { people, events, items }, person.id, now, now, tz));
    const dinner = items.find((x) => x.kind === 'meal' && x.date === today);
    if (dinner) parts.push(`Dinner: ${dinner.title}.`);
    const kit = kitOn(now, items, events, people, tz).filter((x) => x.who === person.id && !isPacked(x, now, tz));
    if (kit.length) parts.push(`Take ${list(kit.map((x) => x.title))}.`);
    for (const x of renewals(items, now, tz).filter((y) => y.who === person.id && mentionToday(y)).slice(0, 3)) parts.push(`${x.title} ${runsOut(x)}.`);
    const waiting = relays.filter((r) => r.to === person.id && r.status === 'delivered').length;
    if (waiting) parts.push(`${waiting} message${waiting > 1 ? 's' : ''} waiting.`);
    push(person.id, 'pushRundown', `rundown-${today}`, due.length ? `Morning, ${person.name}. ${due.length === 1 ? 'One thing' : `${due.length} things`} to sort` : `Good morning, ${person.name}`, fit(parts), 'today');
  }

  // At 8pm, what tomorrow needs. Nothing is sent when there's nothing on.
  if (wall(now, tz).h === EVENING_HOUR) {
    const d2 = dayStart(now, tz, 2);
    const next = occurrencesIn(events, d1, d2, tz).filter((e) => e.allDay || e.start >= d1); // not tonight's, running past midnight
    for (const m of members) {
      const person = byId[m.personId];
      if (!person) continue;
      const mine = next.filter((e) => isFor(e, person.id));
      const driving = liftsBy(person.id, people, events, items, d1, d2, tz);
      const due = spot({ people, events, relays, items }, person.id, now, tz, { group: false }).filter((p) => p.start >= d1 && p.start < d2 && p.kind !== 'party');
      const parts = due.slice(0, 2).map((p) => p.say.replace(/ tomorrow(?=[.,])/, ''));
      if (due.length > 2) parts.push(`${due.length - 2} more to sort.`);
      if (driving.length) parts.push(`You’re taking ${list(driving.slice(0, 3).map(lift))}.`);
      if (mine.length) parts.push(`${list(mine.slice(0, 4).map((e) => (e.allDay ? e.title : `${e.title} ${clock(e.start, tz)}`)))}${mine.length > 4 ? ` and ${mine.length - 4} more` : ''}.`);
      // Parents hear what the younger ones need to bring as well.
      const bring = next.filter((e) => mine.includes(e) || driving.includes(e) || (person.role === 'parent' && needsLift({ ...e, allDay: false }, people))).map((e) => [e, bringNote(e)]).filter(([, b]) => b);
      for (const [e, b] of bring.slice(0, 2)) parts.push(`${e.title}: ${b[0].toLowerCase()}${b.slice(1)}.`);
      // School bags: your own, and for parents the younger ones' too.
      const kit = kitOn(d1, items, events, people, tz).filter((x) => !isPacked(x, d1, tz) && (x.who === person.id || (person.role === 'parent' && byId[x.who].role !== 'parent' && !byId[x.who].independent)));
      if (kit.length) parts.push(kit.every((x) => x.who === person.id) ? `Pack ${list(kit.map((x) => x.title))}.` : `To pack. ${kitText(kit, (id) => names[id])}.`);
      // The weather is only ever added to something, never a reason to buzz a phone.
      if (parts.length) parts.splice(due.length ? Math.min(due.length, 2) + 1 : 1, 0, ...weatherSays(forecasts[person.id], { people, events, items }, person.id, d1, d1, tz));
      if (parts.length) push(person.id, 'pushTomorrow', `tomorrow-${today}`, due.length ? `Tomorrow: ${due.length === 1 ? 'one thing' : `${due.length} things`} to sort` : 'Tomorrow', fit(parts), 'today');
    }
  }

  // Sunday at 6pm, parents get the week ahead: how busy it is and what needs sorting.
  const w = wall(now, tz);
  if (w.wd === 0 && w.h === WEEK_HOUR) {
    const to = dayStart(now, tz, 8);
    const week = occurrencesIn(events, d1, to, tz).filter((e) => e.start >= d1);
    const bad = clashes(people, events, d1, to, tz, items);
    const open = liftsToSort(people, events, items, d1, to, tz).length;
    const perDay = {};
    for (const e of week) perDay[dayKey(e.start, tz)] = (perDay[dayKey(e.start, tz)] || 0) + 1;
    const busiest = Object.entries(perDay).sort((a, b) => b[1] - a[1])[0];
    const weekday = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', timeZone: tz });
    const parts = [week.length ? `${week.length} thing${week.length > 1 ? 's' : ''} on${busiest[1] > 2 ? `, busiest ${weekday(week.find((e) => dayKey(e.start, tz) === busiest[0]).start)}` : ''}.` : 'Nothing in the calendar yet.'];
    if (bad.length) parts.push(`${weekday(bad[0].start)}: ${clashText(bad[0], (id) => names[id] || 'Someone')}.${bad.length > 1 ? ` ${bad.length - 1} more to look at.` : ''}`);
    if (open) parts.push(`${open} lift${open > 1 ? 's' : ''} to sort.`);
    const days = new Set(items.filter((x) => x.kind === 'meal' && x.date > today && x.date <= dayKey(to - HOUR, tz)).map((x) => x.date)).size;
    if (days < 7) parts.push(days ? `${7 - days} dinners to plan.` : 'No dinners planned.');
    for (const p of people.filter((x) => x.role === 'parent')) push(p.id, 'pushWeek', `week-${today}`, 'The week ahead', parts.join(' '), 'calendar');
  }
  return { updates, pushes };
}

// Who is about to get a rundown or the night-before note.
export const wantsWeather = (members, now, tz = 'Europe/London') => {
  const { h } = wall(now, tz);
  return members.filter((m) => (h === +(m.prefs?.rundownHour ?? 7) && m.prefs?.pushRundown !== false) || (h === EVENING_HOUR && m.prefs?.pushTomorrow !== false));
};

// The next moment planFamily would have something to do, or null for nothing in
// the coming days. The server sleeps until then, so the free database can too.
export function nextWake({ people, events, relays }, members, now, tz = 'Europe/London') {
  const STEP = 10 * MIN;
  const moments = [];
  const byId = Object.fromEntries(people.map((p) => [p.id, p]));
  const goodFrom = (person, from) => {
    for (let t = Math.max(from, now + MIN), n = 0; n < 36 * 6; n++, t = Math.floor(t / STEP) * STEP + STEP) if (isGoodTime(person, events, t, tz)) return t;
    return now + 36 * HOUR; // look again then
  };
  for (const r of relays) {
    const person = byId[r.to];
    if (!person) continue;
    if (r.status === 'queued') moments.push(r.deliverAt ?? goodFrom(person, now));
    else if (canChase(r, now)) moments.push(goodFrom(person, (r.lastNudgedAt ?? r.deliveredAt ?? now) + chaseGap(r)));
  }
  for (const e of occurrencesIn(events, now, now + 3 * 24 * HOUR, tz)) if (!e.allDay) moments.push(e.start - HOUR);
  for (const m of members) {
    if (!byId[m.personId]) continue;
    const w = wall(now, tz);
    const daily = (hour) => moments.push(fromWall(w.y, w.mo, w.d, hour, 0, tz), fromWall(w.y, w.mo, w.d + 1, hour, 0, tz));
    if (m.prefs?.pushRundown !== false) daily(+(m.prefs?.rundownHour ?? 7));
    if (m.prefs?.pushTomorrow !== false) daily(EVENING_HOUR);
  }
  const parent = members.some((m) => byId[m.personId]?.role === 'parent' && m.prefs?.pushWeek !== false);
  if (parent) { const w = wall(now, tz); for (const plus of [(7 - w.wd) % 7, 7]) moments.push(fromWall(w.y, w.mo, w.d + plus, WEEK_HOUR, 0, tz)); }
  const next = Math.min(...moments.filter((t) => t > now));
  return Number.isFinite(next) ? next : null;
}
