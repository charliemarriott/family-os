// Dates, repeating events, calendar files, syncing, planning and encryption.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { occurrences, occurrencesIn, wall, fromWall, dayKey, dayStart } from '../js/shared/recur.js';
import { buildIcs, readRule } from '../js/shared/ics.js';
import { diff, merge, byId } from '../js/backend/sync.js';
import { planFamily, nextWake, isGoodTime } from '../server/plan.js';
import { clashes, clashText } from '../js/shared/clash.js';
import { liftsToSort, bringNote } from '../js/shared/lifts.js';
import { canChase, asQuestion, tooLate } from '../js/shared/chase.js';
import { kitOn, schoolOut, nextDate } from '../js/shared/routines.js';
import { readCalendar, isPublic, cleanUrl } from '../server/feeds.js';
import { encrypt, allowedEndpoint, makeVapidKeys, vapidHeader } from '../server/webpush.js';

const TZ = 'Europe/London';
const HOUR = 3600e3; const DAY = 24 * HOUR;
const at = (y, mo, d, h = 0, mi = 0) => fromWall(y, mo - 1, d, h, mi, TZ);
const ev = (start, hours, extra = {}) => ({ id: 'e1', title: 'Swimming', people: ['sam'], start, end: start + hours * HOUR, allDay: false, skips: [], ...extra });
const days = (list) => list.map((e) => dayKey(e.start, TZ));

test('UK wall clock, winter and summer', () => {
  assert.equal(at(2026, 1, 10, 9), Date.UTC(2026, 0, 10, 9));
  assert.equal(at(2026, 7, 10, 9), Date.UTC(2026, 6, 10, 8));
  assert.equal(wall(Date.UTC(2026, 6, 10, 23, 30), TZ).d, 11);
  assert.equal(dayStart(at(2026, 3, 29, 12), TZ, 1) - dayStart(at(2026, 3, 29, 12), TZ), 23 * HOUR); // clocks go forward
});

test('a weekly event stays at the same time when the clocks change', () => {
  const list = occurrences(ev(at(2026, 3, 23, 16, 30), 1, { repeat: 'week' }), at(2026, 3, 20), at(2026, 4, 10), TZ);
  assert.deepEqual(list.map((e) => [dayKey(e.start, TZ), wall(e.start, TZ).h]), [['2026-03-23', 16], ['2026-03-30', 16], ['2026-04-06', 16]]);
});

test('month ends, leap days, weekdays, skips and end dates', () => {
  assert.deepEqual(days(occurrences(ev(at(2026, 1, 31, 9), 1, { repeat: 'month' }), at(2026, 1, 1), at(2026, 5, 1), TZ)), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(days(occurrences(ev(at(2024, 2, 29, 9), 1, { repeat: 'year' }), at(2027, 1, 1), at(2029, 1, 1), TZ)), ['2027-02-28', '2028-02-29']);
  assert.deepEqual(days(occurrences(ev(at(2026, 5, 7, 9), 1, { repeat: 'weekday' }), at(2026, 5, 7), at(2026, 5, 13), TZ)), ['2026-05-07', '2026-05-08', '2026-05-11', '2026-05-12']);
  assert.deepEqual(days(occurrences(ev(at(2026, 5, 7, 9), 1, { repeat: 'day', skips: ['2026-05-08'], repeatUntil: at(2026, 5, 9, 9) }), at(2026, 5, 1), at(2026, 6, 1), TZ)), ['2026-05-07', '2026-05-09']);
});

test('an old daily event is still found years later', () => {
  assert.equal(occurrences(ev(at(2016, 1, 1, 9), 1, { repeat: 'day' }), at(2026, 6, 1), at(2026, 6, 4), TZ).length, 3);
});

test('calendar file', () => {
  const ics = buildIcs({
    name: 'Us, all', tz: TZ, who: () => 'Sam',
    events: [ev(at(2026, 7, 1, 16, 30), 1, { repeat: 'week', skips: ['2026-07-08'], location: 'Pool; deep end\nLane 2' }), { ...ev(at(2026, 7, 5), 24), id: 'e2', title: 'x'.repeat(100), allDay: true }],
  });
  assert.match(ics, /DTSTART;TZID=Europe\/London:20260701T163000\r\n/);
  assert.match(ics, /RRULE:FREQ=WEEKLY\r\n/);
  assert.match(ics, /EXDATE;TZID=Europe\/London:20260708T163000/);
  assert.match(ics, /LOCATION:Pool\\; deep end\\nLane 2/);
  assert.match(ics, /DTSTART;VALUE=DATE:20260705\r\nDTEND;VALUE=DATE:20260706/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.equal(readRule('FREQ=WEEKLY;INTERVAL=2', at(2026, 7, 1)), 'fortnight');
  assert.equal(readRule('FREQ=WEEKLY;COUNT=3', at(2026, 7, 1)), null);
});

test('syncing keeps both people’s changes', () => {
  const m = (...rows) => byId(rows);
  const base = m({ id: 'a', title: 'Tea', where: 'home' }, { id: 'b', title: 'Gone' }, { id: 'd', title: 'Mine to delete' });
  const local = m({ id: 'a', title: 'Dinner', where: 'home' }, { id: 'b', title: 'Gone' }, { id: 'c', title: 'New' });
  const d = diff(base, local);
  assert.deepEqual(d.inserts.map((r) => r.id), ['c']);
  assert.deepEqual(d.updates.map((u) => u.patch), [{ title: 'Dinner' }]);
  assert.deepEqual(d.removes, ['d']);
  const out = merge(base, local, m({ id: 'a', title: 'Tea', where: 'Gran’s' }, { id: 'd', title: 'Mine to delete' }, { id: 'e', title: 'Theirs' }));
  assert.deepEqual([...out.values()], [{ id: 'a', title: 'Dinner', where: 'Gran’s' }, { id: 'e', title: 'Theirs' }, { id: 'c', title: 'New' }]);
});

const people = [
  { id: 'jo', name: 'Jo', role: 'parent', goodTimes: [[1200, 1260]] },
  { id: 'sam', name: 'Sam', role: 'child', goodTimes: [[960, 1080]] },
];
const members = [{ userId: 'u-jo', personId: 'jo', prefs: {} }, { userId: 'u-sam', personId: 'sam', prefs: {} }];
const relay = (o) => ({ id: 'r1', from: 'jo', to: 'sam', kind: 'remind', text: 'to pack your kit', status: 'queued', deliverAt: null, deliveredAt: null, reply: null, repliedAt: null, chases: 0, lastNudgedAt: null, self: false, ...o });

test('messages wait for the good moment, then go once', () => {
  const r = relay({ deliverAt: at(2026, 5, 6, 16) });
  assert.equal(planFamily({ people, events: [], relays: [r] }, members, at(2026, 5, 6, 15, 59)).pushes.length, 0);
  const due = planFamily({ people, events: [], relays: [r] }, members, at(2026, 5, 6, 16));
  assert.deepEqual(due.pushes.map((p) => [p.userId, p.key, p.title, p.body]), [['u-sam', 'relay-r1-0', 'Jo asked me to remind you', 'Pack your kit']]);
  assert.equal(due.updates[0].patch.status, 'delivered');
});

test('events are announced an hour before, to parents too', () => {
  const e = ev(at(2026, 5, 6, 12), 1);
  const { pushes } = planFamily({ people, events: [e], relays: [] }, members, at(2026, 5, 6, 11, 1));
  assert.deepEqual(pushes.map((p) => p.title).sort(), ['Sam: Swimming at 12pm', 'Swimming at 12pm']);
  assert.equal(planFamily({ people, events: [e], relays: [] }, [{ ...members[1], prefs: { pushEvents: false } }], at(2026, 5, 6, 11, 1)).pushes.length, 0);
});

test('the next wake-up is exactly when something is due', () => {
  const now = at(2026, 5, 6, 9);
  const none = members.map((m) => ({ ...m, prefs: { pushRundown: false, pushWeek: false, pushTomorrow: false } }));
  assert.equal(nextWake({ people, events: [], relays: [] }, none, now), null);
  assert.equal(nextWake({ people, events: [], relays: [] }, members, now), at(2026, 5, 6, 20)); // the night-before look ahead
  assert.equal(nextWake({ people, events: [], relays: [] }, members, at(2026, 5, 6, 21)), at(2026, 5, 7, 7));
  assert.equal(nextWake({ people, events: [ev(at(2026, 5, 6, 12), 1)], relays: [] }, members, now), at(2026, 5, 6, 11));
  assert.equal(nextWake({ people, events: [], relays: [relay({ deliverAt: at(2026, 5, 6, 10, 15) })] }, none, now), at(2026, 5, 6, 10, 15));
  const chase = nextWake({ people, events: [], relays: [relay({ status: 'delivered', lastNudgedAt: at(2026, 5, 6, 8) })] }, none, now);
  assert.equal(chase, at(2026, 5, 6, 16)); // three hours on is 11am, but Sam's good time starts at 4
});

test('following the wake-ups through a week misses nothing', () => {
  const events = [ev(at(2026, 3, 27, 16, 30), 1, { repeat: 'day' })]; // across a clock change
  const from = at(2026, 3, 27, 0); const to = from + 7 * DAY;
  const keys = (step) => { const seen = new Set(); for (let t = from; t && t < to; t = step(t)) planFamily({ people, events, relays: [] }, members, t).pushes.forEach((p) => seen.add(p.userId + p.key)); return [...seen].sort(); };
  const everyMinute = keys((t) => t + 60e3);
  const onlyWakes = keys((t) => nextWake({ people, events, relays: [] }, members, t));
  assert.ok(everyMinute.length >= 28);
  assert.deepEqual(onlyWakes, everyMinute);
});

test('good times avoid events', () => {
  const t = at(2026, 5, 6, 16, 30);
  assert.equal(isGoodTime(people[1], [], t, TZ), true);
  assert.equal(isGoodTime(people[1], [ev(t, 1)], t, TZ), false);
  assert.equal(occurrencesIn([], 0, 1, TZ).length, 0);
});

test('clashes: two places at once, or no parent free', () => {
  const t = at(2026, 5, 6, 16);
  const list = [
    { ...ev(t, 1), id: 'a', title: 'Dentist' }, { ...ev(t + HOUR / 2, 1), id: 'b', title: 'Football' },
    { ...ev(t + 5 * HOUR, 1), id: 'c', title: 'Party' }, { ...ev(t + 5 * HOUR, 2), id: 'd', title: 'Meeting', people: ['jo'] },
    { ...ev(t + 8 * HOUR, 1), id: 'e' }, { ...ev(t + 9 * HOUR, 1), id: 'f', title: 'Straight after' },
  ];
  const found = clashes(people, list, t - HOUR, t + DAY, TZ);
  const name = (id) => people.find((p) => p.id === id).name;
  assert.deepEqual(found.map((c) => clashText(c, name)), ['Sam has Dentist and Football at the same time', 'Sam has Party, but no parent is free then']);
});

test('parents get the week ahead on Sunday at six', () => {
  const sunday = at(2026, 5, 10, 18);
  const e = { ...ev(at(2026, 5, 12, 16), 1), id: 'a' }; const b = { ...ev(at(2026, 5, 12, 16), 1), id: 'b', title: 'Football' };
  const { pushes } = planFamily({ people, events: [e, b], relays: [], items: [{ kind: 'meal', date: '2026-05-11' }] }, members, sunday);
  assert.deepEqual(pushes.map((p) => [p.userId, p.key, p.body]), [['u-jo', 'week-2026-05-10', '2 things on. Tuesday: Sam has Swimming and Football at the same time. 2 lifts to sort. 6 dinners to plan.']]);
  assert.equal(nextWake({ people, events: [], relays: [] }, [{ ...members[0], prefs: { pushRundown: false, pushTomorrow: false } }], at(2026, 5, 6, 9)), sunday);
});

const vcal = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
test('reading a linked calendar', () => {
  const read = (...e) => readCalendar(vcal(...e), at(2026, 3, 1), at(2026, 5, 1)).map((x) => [x.title, dayKey(x.start, TZ), wall(x.start, TZ).h, x.allDay]);
  assert.deepEqual(read(['UID:1', 'SUMMARY:Work', 'DTSTART;TZID=America/New_York:20260310T090000', 'DTEND;TZID=America/New_York:20260310T100000']), [['Work', '2026-03-10', 13, false]]);
  assert.deepEqual(read(['UID:1', 'SUMMARY:Half term', 'DTSTART;VALUE=DATE:20260406', 'DTEND;VALUE=DATE:20260411']), [['Half term', '2026-04-06', 0, true]]);
  // First Monday of the month, with one moved and one cancelled, across a clock change.
  assert.deepEqual(read(
    ['UID:2', 'SUMMARY:Club', 'DTSTART;TZID=Europe/London:20260105T170000', 'DTEND;TZID=Europe/London:20260105T180000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20260402T230000Z', 'EXDATE;TZID=Europe/London:20260309T170000'],
    ['UID:2', 'SUMMARY:Club (moved)', 'RECURRENCE-ID;TZID=Europe/London:20260330T170000', 'DTSTART;TZID=Europe/London:20260331T190000', 'DTEND;TZID=Europe/London:20260331T200000'],
  ), [['Club', '2026-03-02', 17, false], ['Club', '2026-03-05', 17, false], ['Club', '2026-03-12', 17, false], ['Club', '2026-03-16', 17, false], ['Club', '2026-03-19', 17, false], ['Club', '2026-03-23', 17, false], ['Club', '2026-03-26', 17, false], ['Club (moved)', '2026-03-31', 19, false], ['Club', '2026-04-02', 17, false]]);
  assert.deepEqual(read(['UID:3', 'STATUS:CANCELLED', 'SUMMARY:Off', 'DTSTART:20260310T090000Z']), []);
  // Our own export reads back the same.
  const own = readCalendar(buildIcs({ name: 'x', who: () => '', tz: TZ, events: [ev(at(2026, 3, 24, 16, 30), 1, { repeat: 'week', skips: ['2026-03-31'] })] }), at(2026, 3, 1), at(2026, 4, 15));
  assert.deepEqual(own.map((x) => [dayKey(x.start, TZ), wall(x.start, TZ).h]), [['2026-03-24', 16], ['2026-04-07', 16], ['2026-04-14', 16]]);
  assert.throws(() => readCalendar('<html>Sign in</html>', 0, 1), /isn’t a calendar/);
});

test('linked calendars can only be on the public internet', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '172.20.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '100.100.0.1', '0.0.0.0']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['142.250.180.14', '2a00:1450:4009:80b::200e']) assert.equal(isPublic(ip), true, ip);
  assert.equal(cleanUrl(' webcal://p01.icloud.com/x '), 'https://p01.icloud.com/x');
  for (const bad of ['', 'file:///etc/passwd', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://a.com:8080/x', 'https://2130706433/']) assert.throws(() => cleanUrl(bad), undefined, bad);
});

test('lifts: asked once, settled, and counted as busy', () => {
  const e = { ...ev(at(2026, 5, 7, 16), 1, { repeat: 'week' }), id: 'swim' };
  const list = (items, events = [e], who = people) => liftsToSort(who, events, items, at(2026, 5, 6), at(2026, 5, 16), TZ).map((x) => dayKey(x.start, TZ));
  const lift = (o) => ({ id: 'l', kind: 'lift', event: 'swim', day: null, by: 'jo', ...o });
  assert.deepEqual(list([]), ['2026-05-07', '2026-05-14']);
  assert.deepEqual(list([lift({ day: '2026-05-07' })]), ['2026-05-14']);
  assert.deepEqual(list([lift()]), []);
  assert.deepEqual(list([lift({ by: 'none' })]), []);
  assert.deepEqual(list([lift({ by: 'gone' })]), ['2026-05-07', '2026-05-14']); // whoever it was has left
  assert.deepEqual(list([], [e], people.map((p) => ({ ...p, independent: true }))), []);
  // Linked calendars give every date its own id, so "every time" goes by name.
  const fed = [{ ...e, id: 'f1', repeat: null, source: 'feed:x' }, { ...e, id: 'f2', repeat: null, source: 'feed:x', start: e.start + 7 * DAY, end: e.end + 7 * DAY }];
  assert.deepEqual(list([lift({ event: 'f1', source: 'feed:x', title: 'Swimming' })], fed), []);
  // The driver can't be somewhere else, and a settled lift isn't a clash.
  const meeting = { ...e, id: 'm', title: 'Meeting', people: ['jo'], repeat: null };
  const kinds = (items) => clashes(people, [{ ...e, repeat: null }, meeting], e.start - HOUR, e.end + HOUR, TZ, items).map((c) => c.kind);
  assert.deepEqual([kinds([]), kinds([lift()]), kinds([lift({ by: 'none' })])], [['nobody-free'], ['double'], []]);
  assert.equal(bringNote({ notes: 'See you there. Please bring a packed lunch and a coat.' }), 'Bring a packed lunch and a coat');
});

test('notifications know who is driving, and look ahead at 8pm', () => {
  const e = { ...ev(at(2026, 5, 7, 16), 1), id: 'swim', notes: 'Bring goggles' };
  const two = [...people, { id: 'al', name: 'Al', role: 'parent' }]; const all = [...members, { userId: 'u-al', personId: 'al', prefs: {} }];
  const plan = (items, now) => planFamily({ people: two, events: [e], relays: [], items }, all, now).pushes.map((p) => [p.userId, p.title, p.body]);
  const mine = [{ kind: 'lift', event: 'swim', day: '2026-05-07', by: 'al' }];
  assert.deepEqual(plan([], e.start - HOUR), [['u-sam', 'Swimming at 4pm', 'In an hour'], ['u-jo', 'Sam: Swimming at 4pm', 'In an hour. Nobody’s down to take them.'], ['u-al', 'Sam: Swimming at 4pm', 'In an hour. Nobody’s down to take them.']]);
  assert.deepEqual(plan(mine, e.start - HOUR), [['u-sam', 'Swimming at 4pm', 'In an hour'], ['u-al', 'Take Sam to Swimming at 4pm', 'In an hour']]);
  const eve = at(2026, 5, 6, 20);
  assert.deepEqual(plan([], eve), [['u-jo', 'Tomorrow: one thing to sort', 'Nobody’s taking Sam to Swimming at 4pm. Swimming: bring goggles.'], ['u-sam', 'Tomorrow', 'Swimming 4pm. Swimming: bring goggles.'], ['u-al', 'Tomorrow: one thing to sort', 'Nobody’s taking Sam to Swimming at 4pm. Swimming: bring goggles.']]);
  assert.deepEqual(plan(mine, eve)[2], ['u-al', 'Tomorrow', 'You’re taking Sam to Swimming at 4pm. Swimming: bring goggles.']);
  assert.deepEqual(plan([], at(2026, 5, 8, 20)), []); // nothing on, nothing sent
});

test('unanswered questions are asked again twice, then left', () => {
  const r = relay({ kind: 'ask', status: 'delivered', deliveredAt: 0, lastNudgedAt: 0, chases: 0 });
  assert.ok(canChase(r, 1)); assert.ok(!canChase({ ...r, chases: 2 }, 1));
  assert.ok(!canChase({ ...r, action: { start: 5 } }, 6)); assert.ok(canChase({ ...r, action: { start: 5 } }, 4));
  assert.ok(!canChase({ ...r, kind: 'tell' }, 1)); assert.ok(canChase({ ...r, kind: 'remind', chases: 9 }, 1));
});

test('a phone can read an encrypted notification', async () => {
  const phone = createECDH('prime256v1'); phone.generateKeys();
  const auth = randomBytes(16);
  const sealed = Buffer.from(await encrypt('{"title":"Hello é"}', { p256dh: phone.getPublicKey('base64url'), auth: auth.toString('base64url') }));
  const salt = sealed.subarray(0, 16); const ours = sealed.subarray(21, 86); const data = sealed.subarray(86);
  const ikm = Buffer.from(hkdfSync('sha256', phone.computeSecret(ours), auth, Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), ours]), 32));
  const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)));
  d.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  assert.equal(plain.toString(), '{"title":"Hello é"}\x02');
  assert.match(await vapidHeader('https://web.push.apple.com/abc', { ...await makeVapidKeys(), subject: 'https://example.com' }), /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
});

test('notifications only go to real notification services', () => {
  assert.ok(allowedEndpoint('https://web.push.apple.com/x'));
  assert.ok(allowedEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  for (const bad of ['http://web.push.apple.com/x', 'https://evil.com/push.apple.com', 'https://notpush.apple.com.evil.com/', 'https://169.254.169.254/', 'https://web.push.apple.com:8080/x', 'nope']) assert.equal(allowedEndpoint(bad), false, bad);
});

test('school kit is packed the night before, but not for holidays', () => {
  const kit = [{ id: 'k', kind: 'kit', title: 'PE kit', who: 'sam', days: [4], holidays: false }];
  const thu = at(2026, 5, 7, 10); const wed = at(2026, 5, 6, 20);
  const plan = (events, items = kit, now = wed) => planFamily({ people, events, relays: [], items }, members, now).pushes.map((p) => [p.userId, p.body]);
  assert.deepEqual(plan([]), [['u-jo', 'To pack. Sam: PE kit.'], ['u-sam', 'Pack PE kit.']]);
  assert.deepEqual(plan([], [{ ...kit[0], log: ['2026-05-07'] }]), []);
  const off = { id: 'h', title: 'Half term', people: ['all'], start: at(2026, 5, 4, 0), end: at(2026, 5, 9, 0), allDay: true };
  assert.ok(schoolOut('sam', thu, [off], TZ));
  assert.equal(kitOn(thu, kit, [off], people, TZ).length, 0);
  assert.equal(kitOn(thu, [{ ...kit[0], holidays: true }], [off], people, TZ).length, 1);
  assert.equal(kitOn(at(2026, 5, 8, 10), kit, [], people, TZ).length, 0);
});

test('renewals are mentioned in good time and roll on', () => {
  const mot = { id: 'm', kind: 'renewal', title: 'MOT', who: 'jo', date: '2026-06-03', months: 12, ahead: 28 };
  const morning = (day, date = mot.date) => planFamily({ people, events: [], relays: [], items: [{ ...mot, date }] }, members, at(2026, 5, day, 7)).pushes.find((p) => p.userId === 'u-jo').body;
  assert.match(morning(6), /MOT runs out in 4 weeks/);
  assert.doesNotMatch(morning(7), /MOT/);
  assert.match(morning(7, '2026-05-08'), /MOT runs out tomorrow/);
  assert.match(morning(8, '2026-05-01'), /MOT ran out 7 days ago/);
  assert.equal(nextDate(mot, at(2026, 5, 20, 9), TZ), '2027-06-03');
  assert.equal(nextDate({ ...mot, date: '2023-08-31', months: 6 }, at(2026, 5, 20, 9), TZ), '2026-08-31');
});

test('a calendar file can’t be broken by what someone typed, or tie up the server', async () => {
  const { buildIcs } = await import('../js/shared/ics.js');
  const ics = buildIcs({ name: 'x', events: [{ id: 'a', title: 'Tea\rEND:VEVENT\r\nX', start: 0, end: 36e5, people: ['all'] }], who: () => '', tz: 'Europe/London' });
  assert.match(ics, /SUMMARY:Tea\\nEND:VEVENT\\nX\r\n/);
  const { readCalendar } = await import('../server/feeds.js');
  const t = Date.now();
  const busy = Array.from({ length: 400 }, (_, i) => `BEGIN:VEVENT\r\nUID:${i}\r\nDTSTART:20300101T000000Z\r\nRRULE:FREQ=SECONDLY\r\nEND:VEVENT\r\n`).join('');
  assert.throws(() => readCalendar(`BEGIN:VCALENDAR\r\n${busy}END:VCALENDAR`, Date.UTC(2030, 0, 1), Date.UTC(2030, 6, 1)), /too many/);
  assert.ok(Date.now() - t < 12000);
});

test('what someone was asked reads as a question to them', () => {
  for (const [text, to, out] of [
    ['if I can have the car on Saturday', 'Mum', 'Can I have the car on Saturday?'],
    ['if he can take me to football', 'Dad', 'Can you take me to football?'],
    ['if you could get milk?', 'Harry', 'Could you get milk?'],
    ['to pick Harry up', 'Mum', 'Can you pick Harry up?'],
    ['if he can come too', 'Mum', 'If he can come too'], // someone else
    ['if she can come too', 'Harry', 'If she can come too'],
    ['what we need from the shops', 'Mum', 'What we need from the shops'],
    ['about my black tie', 'Mum', 'About my black tie'],
  ]) assert.equal(asQuestion(text, to), out);
});

test('a yes after the event has been and gone is too late', () => {
  assert.equal(tooLate({ action: { type: 'lift', start: 5 } }, 6), true);
  assert.equal(tooLate({ action: { type: 'event', start: 5, end: 9 } }, 6), false);
  assert.equal(tooLate({ action: null }, 6), false);
});
