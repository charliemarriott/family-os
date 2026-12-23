// Decides which notifications to send right now, and when to look again. Has no
// side effects, so it can be tested. server/notify.js does the sending.
//
// Quiet by design: messages wait for the good moment the app already picked,
// and every alert has a key so it is only ever sent once.

import { wall, fromWall, dayStart, dayKey, occurrencesIn } from '../js/shared/recur.js';
import { clashes, clashText } from '../js/shared/clash.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
// Remind again after three hours, then only once a day so it never becomes nagging.
const chaseGap = (chases) => (chases < 3 ? 3 * HOUR : 20 * HOUR);
const WEEK_HOUR = 18;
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

function relayText(r, names) {
  const from = names[r.from] || 'Someone';
  const t = r.text.trim();
  if (r.self) return ['Your to-do', capital(t.replace(/^to\s+/i, ''))];
  if (r.kind === 'ask') return [`${from} wants to ask you`, capital(t)];
  if (r.kind === 'tell') return [`${from} says`, capital(t.replace(/^that\s+/i, ''))];
  return [`${from} asked me to remind you`, capital(t.replace(/^to\s+/i, ''))];
}

// family: { people, events, relays, items }; members: [{ userId, personId, prefs }]
// Returns { updates: [{ id, was, patch }], pushes: [{ userId, key, title, body, url }] }.
export function planFamily({ people, events, relays, items = [] }, members, now, tz = 'Europe/London') {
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
      push(r.to, 'pushMessages', `relay-${r.id}-0`, ...relayText(r, names), 'messages');
    } else if (r.status === 'delivered') {
      const quietFor = now - (r.lastNudgedAt ?? r.deliveredAt ?? 0);
      if (r.kind === 'remind' && quietFor >= chaseGap(r.chases) && isGoodTime(person, events, now, tz)) {
        updates.push({ id: r.id, was: { status: 'delivered', chases: r.chases }, patch: { chases: r.chases + 1, last_nudged_at: now } });
        push(r.to, 'pushMessages', `relay-${r.id}-${r.chases + 1}`, ...relayText(r, names), 'messages');
      } else if (quietFor < LATE) {
        // The app may have marked it delivered first, so make sure the alert still goes.
        push(r.to, 'pushMessages', `relay-${r.id}-${r.chases}`, ...relayText(r, names), 'messages');
      }
    } else if (r.status === 'done' && r.reply && !r.self && now - (r.repliedAt ?? 0) < LATE) {
      push(r.from, 'pushMessages', `reply-${r.id}`, `${names[r.to]} replied`, r.reply, 'messages');
    }
  }

  // An hour before anything with a time. Parents hear about the kids' things too.
  const parents = people.filter((p) => p.role === 'parent').map((p) => p.id);
  for (const e of occurrencesIn(events, now, now + HOUR + 1, tz)) {
    if (e.allDay || e.start <= now || e.start > now + HOUR) continue;
    const going = e.people.includes('all') ? people.map((p) => p.id) : e.people;
    const kidsOnly = going.length > 0 && going.every((id) => byId[id]?.role !== 'parent');
    for (const id of new Set([...going, ...(kidsOnly ? parents : [])])) {
      const mine = going.includes(id);
      const who = mine ? '' : `${list(going.map((x) => names[x]).filter(Boolean))}: `;
      const left = Math.round((e.start - now) / MIN);
      push(id, 'pushEvents', `event-${e.id}-${e.start}`, `${who}${e.title} at ${clock(e.start, tz)}`, `In ${left >= 55 ? 'an hour' : `${left} minutes`}${e.location ? `, ${e.location}` : ''}`, 'calendar');
    }
  }

  // Each person's morning rundown, during the hour they chose.
  const today = dayKey(now, tz);
  const d0 = dayStart(now, tz);
  const d1 = dayStart(now, tz, 1);
  for (const m of members) {
    const person = byId[m.personId];
    if (!person || wall(now, tz).h !== +(m.prefs?.rundownHour ?? 7)) continue;
    const mine = occurrencesIn(events, d0, d1, tz).filter((e) => isFor(e, person.id));
    const parts = [mine.length
      ? `${capital(list(mine.slice(0, 4).map((e) => (e.allDay ? e.title : `${e.title} ${clock(e.start, tz)}`))))}${mine.length > 4 ? ` and ${mine.length - 4} more` : ''}.`
      : 'Nothing in your calendar today.'];
    const dinner = items.find((x) => x.kind === 'meal' && x.date === today);
    if (dinner) parts.push(`Dinner: ${dinner.title}.`);
    const waiting = relays.filter((r) => r.to === person.id && r.status === 'delivered').length;
    if (waiting) parts.push(`${waiting} message${waiting > 1 ? 's' : ''} waiting.`);
    push(person.id, 'pushRundown', `rundown-${today}`, `Good morning, ${person.name}`, parts.join(' '), 'today');
  }

  // Sunday at 6pm, parents get the week ahead: how busy it is and what needs sorting.
  const w = wall(now, tz);
  if (w.wd === 0 && w.h === WEEK_HOUR) {
    const to = dayStart(now, tz, 8);
    const week = occurrencesIn(events, d1, to, tz).filter((e) => e.start >= d1);
    const bad = clashes(people, events, d1, to, tz);
    const perDay = {};
    for (const e of week) perDay[dayKey(e.start, tz)] = (perDay[dayKey(e.start, tz)] || 0) + 1;
    const busiest = Object.entries(perDay).sort((a, b) => b[1] - a[1])[0];
    const weekday = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', timeZone: tz });
    const parts = [week.length ? `${week.length} thing${week.length > 1 ? 's' : ''} on${busiest[1] > 2 ? `, busiest ${weekday(week.find((e) => dayKey(e.start, tz) === busiest[0]).start)}` : ''}.` : 'Nothing in the calendar yet.'];
    if (bad.length) parts.push(`${weekday(bad[0].start)}: ${clashText(bad[0], (id) => names[id] || 'Someone')}.${bad.length > 1 ? ` ${bad.length - 1} more to look at.` : ''}`);
    const days = new Set(items.filter((x) => x.kind === 'meal' && x.date > today && x.date <= dayKey(to - HOUR, tz)).map((x) => x.date)).size;
    if (days < 7) parts.push(days ? `${7 - days} dinners to plan.` : 'No dinners planned.');
    for (const p of people.filter((x) => x.role === 'parent')) push(p.id, 'pushWeek', `week-${today}`, 'The week ahead', parts.join(' '), 'calendar');
  }
  return { updates, pushes };
}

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
    else if (r.status === 'delivered' && r.kind === 'remind') moments.push(goodFrom(person, (r.lastNudgedAt ?? r.deliveredAt ?? now) + chaseGap(r.chases)));
  }
  for (const e of occurrencesIn(events, now, now + 3 * 24 * HOUR, tz)) if (!e.allDay) moments.push(e.start - HOUR);
  for (const m of members) {
    if (!byId[m.personId] || m.prefs?.pushRundown === false) continue;
    const hour = +(m.prefs?.rundownHour ?? 7);
    const w = wall(now, tz);
    moments.push(fromWall(w.y, w.mo, w.d, hour, 0, tz), fromWall(w.y, w.mo, w.d + 1, hour, 0, tz));
  }
  const parent = members.some((m) => byId[m.personId]?.role === 'parent' && m.prefs?.pushWeek !== false);
  if (parent) { const w = wall(now, tz); for (const plus of [(7 - w.wd) % 7, 7]) moments.push(fromWall(w.y, w.mo, w.d + plus, WEEK_HOUR, 0, tz)); }
  const next = Math.min(...moments.filter((t) => t > now));
  return Number.isFinite(next) ? next : null;
}
