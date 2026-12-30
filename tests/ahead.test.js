// Spotting problems early, and what to suggest. All names are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spot, sortedId, shareLifts, usualDriver, worthSaying, fit, stillToBuy } from '../js/shared/ahead.js';
import { fromWall, dayKey } from '../js/shared/recur.js';
import { onTheDay } from '../js/shared/chase.js';
import { planFamily } from '../server/plan.js';

const TZ = 'Europe/London';
const HOUR = 3600e3; const DAY = 24 * HOUR;
const at = (d, h = 0, mi = 0) => fromWall(2026, 4, d, h, mi, TZ); // May 2026. The 6th is a Wednesday.
const now = at(6, 9);
const people = [
  { id: 'jo', name: 'Jo', role: 'parent' }, { id: 'al', name: 'Al', role: 'parent' },
  { id: 'sam', name: 'Sam', role: 'child' }, { id: 'kit', name: 'Kit', role: 'child' }, { id: 'max', name: 'Max', role: 'child', independent: true },
];
const ev = (id, title, who, start, hours = 1, extra = {}) => ({ id, title, people: who, start, end: start + hours * HOUR, allDay: false, skips: [], repeat: null, ...extra });
const day = (id, title, who, d, n = 1) => ({ ...ev(id, title, who, at(d)), end: at(d + n), allDay: true });
const lift = (event, d, by) => ({ id: `l-${event}-${d}`, kind: 'lift', event, day: dayKey(at(d), TZ), by });
const ask = (e, from, to, extra = {}) => ({ id: `r-${e.id}`, from, to, kind: 'ask', text: 'x', status: 'delivered', reply: null, action: { type: 'lift', event: e.id, start: e.start }, ...extra });
const see = (o, who = 'jo', t = now, options) => spot({ people, events: [], items: [], relays: [], ...o }, who, t, TZ, options);
const labels = (p) => p.fixes.map((f) => f.label);

test('a lift nobody is doing goes to whoever is free', () => {
  const swim = ev('swim', 'Swimming', ['sam'], at(6, 16));
  const both = see({ events: [swim] });
  assert.equal(both.length, 1);
  assert.equal(both[0].say, 'Nobody’s taking Sam to Swimming at 4pm today.');
  assert.deepEqual(labels(both[0]), ['I’ll take them', 'Ask Al', 'No lift needed']);
  const busy = see({ events: [swim, ev('m', 'Meeting', ['jo'], at(6, 15), 3)] })[0];
  assert.match(busy.why, /Only Al is free then/);
  assert.deepEqual(labels(busy), ['Ask Al', 'I’ll take them', 'No lift needed']);
  assert.deepEqual(see({ events: [swim] }, 'sam'), []); // not a child's problem
  assert.deepEqual(see({ events: [swim], items: [lift('swim', 6, 'al')] }), []);
});

test('lifts are shared fairly, and by habit', () => {
  const swim = ev('swim', 'Swimming', ['sam'], at(6, 16));
  const done = ['a', 'b'].map((x, i) => ev(x, `Club ${x}`, ['kit'], at(4 + i, 17)));
  const items = [lift('a', 4, 'jo'), lift('b', 5, 'jo')];
  const p = see({ events: [swim, ...done], items })[0];
  assert.match(p.why, /Al has fewer lifts this week/);
  assert.equal(p.fixes[0].to, 'al');
  const weekly = { ...swim, repeat: 'week', start: at(6, 16) - 28 * DAY, end: at(6, 17) - 28 * DAY };
  const habit = [{ kind: 'lift', event: 'swim', day: '2026-04-22', by: 'jo' }, { kind: 'lift', event: 'swim', day: '2026-04-29', by: 'jo' }];
  assert.equal(usualDriver(weekly, habit, now, TZ), 'jo');
  assert.deepEqual(see({ events: [weekly], items: habit })[0].fixes[0], { type: 'lift', label: 'I’ll do it every time', event: 'swim', at: at(6, 16), by: 'jo', always: true });
  assert.equal(usualDriver(weekly, [habit[0], { ...habit[1], by: 'al' }], now, TZ), null);
});

test('once someone has been asked, it waits for them, and a no is remembered', () => {
  const swim = ev('swim', 'Swimming', ['sam'], at(6, 16));
  const open = [ask(swim, 'jo', 'al')];
  assert.match(see({ events: [swim], relays: open })[0].why, /You’ve asked Al/);
  assert.deepEqual(see({ events: [swim], relays: open }, 'al'), []); // the question itself is on their screen
  // One further off isn't mentioned until it's gone quiet.
  const later = ev('swim', 'Swimming', ['sam'], at(8, 16));
  assert.deepEqual(see({ events: [later], relays: [ask(later, 'jo', 'al', { deliveredAt: now - HOUR })] }), []);
  assert.equal(see({ events: [later], relays: [ask(later, 'jo', 'al', { deliveredAt: now - 21 * HOUR })] }).length, 1);
  const no = [ask(swim, 'jo', 'al', { status: 'done', reply: 'Sorry, can’t' })];
  const p = see({ events: [swim], relays: no })[0];
  assert.match(p.why, /Al can’t do it/);
  assert.deepEqual(labels(p), ['I’ll take them', 'No lift needed']);
});

test('nobody free: who could do one end, what could move, who else to ask', () => {
  const party = ev('p', 'Gymnastics', ['sam'], at(7, 11), 2);
  const p = see({ events: [party, ev('g', 'Gym', ['jo'], at(7, 11, 30)), ev('w', 'Work call', ['al'], at(7, 11), 1)] })[0];
  assert.match(p.why, /you could drop off and Al could pick up|you could drop off and pick up/);
  assert.deepEqual(labels(p), ['Move Gym to 1:30pm', 'Ask Max', 'I’ll take them', 'No lift needed']);
});

test('three or more lifts become one card, apart from any nobody can do', () => {
  const events = [7, 8, 9, 10].map((d) => ev(`e${d}`, `Club ${d}`, ['sam'], at(d, 16)));
  const list = see({ events });
  assert.deepEqual(list.map((p) => [p.kind, p.title]), [['lifts', '4 lifts to sort this week']]);
  assert.deepEqual(see({ events: [...events, ev('m', 'Away day', ['jo', 'al'], at(10, 15), 4)] }).map((p) => p.title), ['3 lifts to sort this week', 'Nobody’s taking Sam to Club 10']);
  assert.equal(see({ events }, 'jo', now, { group: false }).length, 4);
});

test('sharing out splits evenly, never double-books, and leaves out what’s been asked', () => {
  const events = [ev('a', 'A', ['sam'], at(7, 16)), ev('b', 'B', ['kit'], at(7, 16)), ev('c', 'C', ['sam'], at(8, 16)), ev('d', 'D', ['kit'], at(9, 16)), ev('m', 'Trip', ['jo', 'al'], at(9, 15), 4)];
  const plan = shareLifts({ people, events, items: [], relays: [] }, 'jo', now, TZ);
  assert.deepEqual(plan.map((x) => [x.e.id, x.by]), [['a', 'jo'], ['b', 'al'], ['c', 'jo'], ['d', null]]);
  assert.equal(shareLifts({ people, events, items: [], relays: [ask(events[0], 'jo', 'al')] }, 'jo', now, TZ).length, 3);
});

test('two places at once: move what can move, hand over a lift, or open it', () => {
  const dentist = ev('d', 'Dentist', ['jo'], at(7, 10));
  const run = see({ events: [dentist, ev('r', 'Run', ['jo'], at(7, 10, 30))] })[0];
  assert.equal(run.title, 'You have Dentist and Run at the same time');
  assert.equal(run.fixes[0].label, 'Move Run to 11:30am');
  const lesson = see({ events: [dentist, ev('l', 'Piano lesson', ['jo'], at(7, 10, 30))] })[0];
  assert.deepEqual(labels(lesson), ['Change Piano lesson', 'Change Dentist']);
  const swim = ev('s', 'Swimming', ['sam'], at(7, 10));
  const events = [dentist, swim]; const items = [lift('s', 7, 'jo')];
  assert.deepEqual(see({ events, items })[0].fixes[0], { type: 'ask-lift', label: 'Ask Al to take Sam', event: 's', at: at(7, 10), to: 'al' });
  assert.equal(see({ events, items }, 'al')[0].fixes[0].label, 'I’ll take Sam');
  const linked = { ...ev('x', 'Standup', ['jo'], at(7, 10)), source: 'feed:1' };
  assert.deepEqual(see({ events: [linked, { ...linked, id: 'y', title: 'Review' }] })[0].fixes, []);
  // A child sees their own clash, but can't tick it off for everyone.
  const kid = see({ events: [swim, ev('t', 'Drama', ['sam'], at(7, 10))] }, 'sam');
  assert.equal(kid.length, 1); assert.equal(kid[0].sorted, false);
  assert.deepEqual(see({ events }, 'kit'), []);
});

test('ticked off means gone for everyone, and a weekly clash stays gone', () => {
  const a = ev('a', 'Choir', ['jo'], at(7, 19), 1, { repeat: 'week' }); const b = ev('b', 'Book group', ['jo'], at(7, 19), 1, { repeat: 'week' });
  const [p] = see({ events: [a, b] });
  assert.ok(p.forever); assert.match(sortedId(p.key), /^[\w-]{5,60}$/);
  const items = [{ id: sortedId(p.key), kind: 'sorted', until: now + 180 * DAY }];
  assert.deepEqual(see({ events: [a, b], items }), []);
  assert.deepEqual(see({ events: [a, b], items }, 'al'), []);
  assert.deepEqual(see({ events: [a, b], items }, 'jo', now + 7 * DAY), []);
  assert.equal(see({ events: [a, { ...b, start: b.start + HOUR / 2 }], items }).length, 1); // it changed, so it's new
});

test('no time between two places', () => {
  const a = ev('a', 'Dentist', ['jo'], at(7, 10), 1, { location: 'High Street' }); const b = ev('b', 'Assembly', ['jo'], at(7, 11, 5), 1, { location: 'School hall' });
  assert.equal(see({ events: [a, b] })[0].title, 'You have 5 minutes to get from Dentist to Assembly');
  assert.deepEqual(see({ events: [a, { ...b, location: 'high street' }] }), []);
  assert.deepEqual(see({ events: [a, { ...b, location: null }] }), []);
});

test('no school and nobody home', () => {
  const events = [day('i', 'INSET day', ['sam'], 15), ev('j', 'Meeting', ['jo'], at(15, 10), 2), ev('k', 'Site visit', ['al'], at(15, 11), 2)];
  const [p] = see({ events });
  assert.equal(p.title, 'No school for Sam on Fri 15 May, and nobody’s free at 11am');
  assert.deepEqual(labels(p), ['Ask Al', 'Change Meeting']);
  assert.deepEqual(see({ events: events.slice(0, 2) }), []);
  const text = p.fixes[0].text;
  const said = (reply) => see({ events, relays: [{ id: 'r', from: 'jo', to: 'al', text, kind: 'ask', status: 'done', reply }] });
  assert.deepEqual(said('Yes'), []);
  assert.match(said('No')[0].why, /Al can’t/); assert.deepEqual(labels(said('No')[0]), ['Change Meeting']);
  // At the weekend there's no school anyway.
  assert.deepEqual(see({ events: [day('i', 'Half term', ['all'], 9), ev('j', 'M', ['jo'], at(9, 10)), ev('k', 'N', ['al'], at(9, 10))] }), []);
});

test('tonight’s dinner still on the shopping list', () => {
  const items = [{ id: 'm', kind: 'meal', date: '2026-05-06', title: 'Fajitas', ingredients: ['Chicken', 'Wraps', 'Peppers'] },
    { id: 's1', kind: 'shop', text: 'Wrap', done: false }, { id: 's2', kind: 'shop', text: 'Peppers', done: true }, { id: 's3', kind: 'shop', text: 'chicken', done: false }];
  assert.deepEqual(stillToBuy(items, now, TZ).need.map((x) => x.id), ['s1', 's3']);
  const [p] = see({ items });
  assert.equal(p.title, 'Still to buy for tonight: wrap and chicken');
  assert.deepEqual(see({ items }, 'jo', at(6, 20)), []);
  const yes = [{ id: 'r', from: 'jo', to: 'al', text: p.fixes[1].text, kind: 'ask', status: 'done', reply: 'Yes' }];
  assert.deepEqual(see({ items, relays: yes }), []);
  assert.match(see({ items, relays: yes }, 'al')[0].why, /You said you’d get it/);
});

test('parties need presents, unless it’s theirs or a grown-up’s', () => {
  const party = (title, who = ['sam']) => see({ events: [ev('p', title, who, at(9, 11))], items: [lift('p', 9, 'jo')] }).map((p) => p.kind);
  assert.deepEqual(party('Lily’s party'), ['party']);
  assert.deepEqual(party('Sam’s friend’s party'), ['party']);
  for (const t of ['Sam’s party', 'Sam’s birthday party', 'Sam’s 8th birthday party', 'Work party', 'Christmas party', 'Swimming']) assert.deepEqual(party(t), [], t);
  const [p] = see({ events: [ev('p', 'Lily’s party', ['sam'], at(9, 11))], items: [lift('p', 9, 'jo')] });
  assert.deepEqual(p.fixes[0].items, ['Present for Lily’s party']);
});

test('a grown-up’s own party isn’t a present to buy', () => {
  assert.deepEqual(see({ events: [ev('p', 'Party', ['jo'], at(6, 22), 4)] }), []);
  assert.deepEqual(see({ events: [ev('p', 'Lily’s party', ['max'], at(6, 22), 4)] }), []);
});

test('a parent who’s away for the day can’t drive', () => {
  const swim = ev('swim', 'Swimming', ['sam'], at(7, 16));
  const first = (title, extra = {}) => labels(see({ events: [swim, { ...day('a', title, ['al'], 7), ...extra }] })[0]);
  for (const t of ['Al in Leeds', 'Work trip', 'Conference', 'Away with work', 'Flying to Spain']) assert.ok(/Only you are free/.test(see({ events: [swim, day('a', t, ['al'], 7)] })[0].why), t);
  for (const t of ['Al’s birthday', 'Bin day', 'Book holiday', 'Costume in School', 'School trip money', 'Bank holiday']) assert.ok(/both free/.test(see({ events: [swim, day('a', t, ['al'], 7)] })[0].why), t);
  assert.ok(first('Al in Leeds').includes('I’ll take them'));
  const both = see({ events: [swim, day('a', 'Al in Leeds', ['al'], 7), ev('m', 'Meeting', ['jo'], at(7, 15), 3)] })[0];
  assert.equal(both.why, '4pm tomorrow. Al is away and nobody else is free.');
});

test('last week’s yes to picking things up doesn’t count tonight', () => {
  const items = [{ id: 'm', kind: 'meal', date: '2026-05-06', title: 'Fajitas', ingredients: ['Wraps'] }, { id: 's', kind: 'shop', text: 'Wraps', done: false }];
  const text = 'if you can pick up wraps for tonight';
  const yes = (created) => see({ items, relays: [{ id: 'r', from: 'jo', to: 'al', kind: 'ask', text, status: 'done', reply: 'Yes', created }] }).length;
  assert.equal(yes(at(6, 8)), 0); assert.equal(yes(at(1, 8)), 1);
});

test('“tonight” in a message means the night it was written', () => {
  const say = (kind, text, d) => onTheDay({ kind, text, created: at(4, 10) }, at(d, 9), TZ); // written on a Monday
  assert.equal(say('remind', 'to take the bins out tonight', 4), 'to take the bins out tonight');
  assert.equal(say('remind', 'to take the bins out tonight', 6), 'to take the bins out');
  assert.equal(say('remind', 'to finish it by tomorrow please', 5), 'to finish it by today please');
  assert.equal(say('remind', 'to finish it by tomorrow please', 7), 'to finish it please');
  assert.equal(say('tell', 'that I’ll be late tonight', 5), 'that I’ll be late on Monday night');
  assert.equal(say('ask', 'if you can collect me tomorrow night', 5), 'if you can collect me tonight');
  assert.equal(say('ask', 'if you can collect me tomorrow morning', 7), 'if you can collect me on Tuesday morning');
  assert.equal(say('tell', 'that it’s today', 14), 'that it’s on Monday the 4th');
  assert.equal(say('ask', 'about today’s match', 6), 'about today’s match');
  const r = { id: 'b', from: 'jo', to: 'sam', kind: 'remind', text: 'to take the bins out tonight', status: 'delivered', created: at(4, 10), deliveredAt: at(4, 16), lastNudgedAt: at(5, 12), chases: 3 };
  const p = planFamily({ people, events: [], relays: [r], items: [] }, [{ userId: 'u', personId: 'sam', prefs: {} }], at(6, 10), TZ).pushes;
  assert.equal(p[0].body, 'Take the bins out');
});

test('a passport that won’t last the trip', () => {
  const passport = { id: 'x', kind: 'renewal', title: 'Sam’s passport', who: 'jo', date: '2026-08-01', months: 0, ahead: 28 };
  const trip = (title, d) => ({ id: 'c', kind: 'countdown', title, date: at(d) });
  assert.match(see({ items: [passport, trip('Summer holiday', 100)] })[0].title, /runs out before Summer holiday/);
  assert.match(see({ items: [passport, trip('Ski trip', 40)] })[0].title, /runs out soon after Ski trip/);
  assert.deepEqual(see({ items: [passport, trip('School holidays', 40)] }), []);
  assert.deepEqual(see({ items: [passport, trip('Ski trip', 40)] }, 'al'), []);
  assert.deepEqual(see({ items: [{ ...passport, date: '2028-01-01' }, trip('Ski trip', 40)] }), []);
});

test('notifications lead with what needs doing, and nothing extra is sent', () => {
  const members = [{ userId: 'u-jo', personId: 'jo', prefs: {} }];
  const events = [ev('s', 'Swimming', ['sam'], at(6, 16)), ev('m', 'Meeting', ['jo'], at(6, 15, 30))];
  const morning = planFamily({ people, events, relays: [], items: [] }, members, at(6, 7), TZ).pushes;
  assert.deepEqual(morning.map((p) => [p.title, p.body]), [['Morning, Jo. One thing to sort', 'Nobody’s taking Sam to Swimming at 4pm today. Al is free. Meeting 3:30pm.']]);
  assert.equal(planFamily({ people, events, relays: [], items: [] }, members, at(6, 9), TZ).pushes.length, 0);
  // A clash tomorrow is in the 8pm note.
  const eve = planFamily({ people, events: [ev('a', 'Dentist', ['jo'], at(7, 10)), ev('b', 'Assembly', ['jo'], at(7, 10))], relays: [], items: [] }, members, at(6, 20), TZ).pushes;
  assert.match(eve[0].body, /^Jo has Dentist and Assembly at the same time\.|^You have Dentist and Assembly at the same time\./);
  // A no says what's left to do.
  const no = [ask(events[0], 'jo', 'al', { status: 'done', reply: 'No', repliedAt: at(6, 9) })];
  assert.equal(planFamily({ people, events, relays: no, items: [] }, members, at(6, 9), TZ).pushes[0].body, 'No · Nobody’s taking Sam to Swimming at 4pm today.');
  assert.ok(worthSaying({ start: at(9, 10) }, now, TZ)); assert.ok(!worthSaying({ start: at(8, 10) }, now, TZ));
  assert.equal(fit(['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(50)]), `${'a'.repeat(100)} ${'c'.repeat(50)}`);
});

test('a costume or cakes are remembered a week before', () => {
  const book = day('b', 'World Book Day', ['sam'], 9);
  const [p] = see({ events: [book] });
  assert.match(p.say, /^World Book Day is .*, so Sam may need a costume\.$/);
  assert.deepEqual(p.fixes[0].items, ['A costume for World Book Day']);
  assert.deepEqual(see({ events: [book], items: [{ id: 's', kind: 'shop', text: 'A costume for World Book Day' }] }), []);
  assert.deepEqual(see({ events: [book] }, 'sam'), []);
  assert.deepEqual(see({ events: [day('c', 'Cake sale cancelled', ['sam'], 9)] }), []);
  assert.deepEqual(see({ events: [day('d', 'Fancy dress', ['jo'], 9)] }), []);
});
