// Everyday sentences about things already in the family's lists. All made up.
process.env.TZ = 'Europe/London';
import test from 'node:test';
import assert from 'node:assert/strict';

const { store } = await import('../js/store.js');
const { demoAnswer } = await import('../js/ai.js');
const { trySay, applyChange } = await import('../js/say.js');
const { away, freeParents } = await import('../js/shared/lifts.js');
const { spot } = await import('../js/shared/ahead.js');

const NOW = new Date(2026, 4, 6, 9).getTime(); // Wednesday
const at = (d, h = 0, m = 0) => new Date(2026, 4, d, h, m).getTime();
const people = [['mum', 'Mum', 'parent'], ['dad', 'Dad', 'parent'], ['sam', 'Sam', 'child'], ['kit', 'Kit', 'child']].map(([id, name, role]) => ({ id, name, role, goodTimes: [] }));
const ev = (id, title, who, start, extra = {}) => ({ id, title, people: who, start, end: start + 36e5, allDay: false, repeat: null, repeatUntil: null, skips: [], ...extra });
const day = (id, title, who, d, n = 1) => ({ ...ev(id, title, who, at(d)), end: at(d + n), allDay: true });
const chore = (id, title, who) => ({ id, kind: 'chore', title, who, every: 'day', stars: 1, log: [] });

function family(t, extra = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  store.state = { people, meId: 'mum', relays: [], memories: [], chat: [], settings: {}, prefs: {}, events: [ev('f', 'Football', ['sam'], at(7, 17)), ev('s', 'Swimming', ['kit'], at(8, 10), { repeat: 'week' })], items: [chore('a', 'Empty dishwasher', 'sam'), chore('b', 'Feed the dog', 'kit')], ...extra };
  store.save = () => {};
  return store.state;
}
const say = (text) => { const r = demoAnswer(text); return r.did.length ? r.did.join(' ') : r.reply; };
const done = (s) => s.items.filter((x) => x.log?.length).map((x) => x.id).join();

test('saying a chore is done ticks it off for whoever it belongs to', (t) => {
  for (const [text, want] of [['Sam’s done the dishwasher', 'a'], ['Sam has emptied the dishwasher', 'a'], ['the dog has been fed', 'b'], ['I emptied the dishwasher', 'a'], ['Kit has done all her jobs', 'b'], ["dishwasher's done", 'a'],
    ['Sam hasn’t done the dishwasher', ''], ['Sam needs to empty the dishwasher', ''], ['has Sam done the dishwasher?', ''], ['Sam did the dishwasher yesterday', '']]) {
    const s = family(t);
    const out = say(text);
    assert.equal(done(s), want, `${text} -> ${out}`);
    if (want) assert.equal(s.items.find((x) => x.id === want).log[0].by, s.items.find((x) => x.id === want).who);
    t.mock.timers.reset();
  }
});

test('asking whether a chore is done, and ticking off your own to-do', (t) => {
  const s = family(t, { relays: [{ id: 'r', from: 'mum', to: 'mum', self: true, kind: 'remind', text: 'to ring the school', status: 'delivered' }] });
  assert.match(say('has Sam done the dishwasher?'), /^Not yet/);
  say('Sam has done the dishwasher');
  assert.match(say('has Sam done the dishwasher?'), /^Yes/);
  assert.equal(say('I’ve rung the school'), 'Done: ring the school');
  assert.equal(s.relays[0].status, 'done');
});

test('a parent who can’t do a lift is offered the other one', (t) => {
  family(t);
  const r = demoAnswer('I can’t take Sam to football');
  assert.match(r.reply, /Who can take Sam to Football.*Dad is free then/);
  assert.equal(r.choices[0].label, 'Ask Dad');
  say(r.choices[0].text);
  assert.deepEqual(store.state.relays.map((x) => [x.to, x.action.type, x.action.event]), [['dad', 'lift', 'f']]);
});

test('new times change the event, and only that week of a repeating one', (t) => {
  let s = family(t);
  say('football finishes at 7 tomorrow');
  assert.equal(s.events[0].end, at(7, 19));
  assert.equal(s.events[0].start, at(7, 17));
  say('swimming is an hour later this week');
  assert.deepEqual(s.events[1].skips, ['2026-05-08']);
  assert.deepEqual([s.events[2].title, s.events[2].start, s.events[2].repeat], ['Swimming', at(8, 11), null]);
  t.mock.timers.reset();
  s = family(t);
  const r = demoAnswer('no swimming this week');
  assert.equal(r.choices[0].op, 'delete');
  applyChange(r.choices[0]);
  assert.equal(s.events.length, 2);
  assert.deepEqual(s.events[1].skips, ['2026-05-08']);
  assert.equal(demoAnswer('swimming starts at 11').choices[0].op, 'open'); // every week, or once?
});

test('someone not going comes off it, and the others stay', (t) => {
  const s = family(t, { events: [ev('p', 'Party', ['sam', 'kit'], at(9, 14))] });
  const r = demoAnswer('Sam isn’t going to the party');
  applyChange(r.choices[0]);
  assert.deepEqual(s.events[0].people, ['kit']);
  assert.equal(trySay('Sam can’t find his shoes'), null);
});

test('who is free', (t) => {
  family(t, { events: [ev('f', 'Football', ['sam'], at(9, 10)), day('x', 'Away', ['dad'], 9, 2), day('b', 'Bin day', ['all'], 9)] });
  assert.equal(say('is anyone free Saturday morning?'), 'You and Kit are free on Saturday morning. Dad is away. Sam has Football at 10am.');
  assert.match(say('is Dad free on Friday at 3?'), /^Dad is free on Friday at 3pm/);
  assert.doesNotMatch(say('when are we all free?'), /Saturday|Sunday/);
});

test('things said as done, in other words', (t) => {
  for (const [text, want, reply] of [['Sam has done the hoovering', 'a', /Ticked off/], ['the stairs are hoovered', 'a', /Ticked off/], ['bins are done', '', /wasn’t on your lists/], ['the dentist is booked', '', /^(?!Good)/]]) {
    const s = family(t, { items: [chore('a', 'Hoover the stairs', 'sam'), chore('b', 'Feed the dog', 'kit')] });
    const out = say(text);
    assert.equal(done(s), want, `${text} -> ${out}`);
    assert.match(out, reply);
    assert.equal(s.relays.length, 0, text);
    t.mock.timers.reset();
  }
});

test('saying it twice doesn’t tick off somebody else’s job', (t) => {
  const s = family(t, { items: [chore('a', 'Hoover the stairs', 'sam'), chore('b', 'Hoover the lounge', 'kit')] });
  say('Sam has done the hoovering');
  assert.match(say('Sam has done the hoovering'), /ticked off already/);
  assert.equal(done(s), 'a');
});

test('a question with no question mark ticks nothing off', (t) => {
  const s = family(t);
  for (const x of ['did Kit feed the dog', 'has Sam done the dishwasher']) say(x);
  assert.equal(done(s), '');
});

test('at six instead of five moves it', (t) => {
  const s = family(t);
  say('football is at 6 instead of 5');
  assert.deepEqual([s.events.length, s.events[0].start], [2, at(7, 18)]);
});

test('one person drops out of something for everyone', (t) => {
  for (const text of ['Sam isn’t going to family lunch', 'Sam can’t make lunch on Sunday']) {
    const s = family(t, { events: [ev('l', 'Family lunch', ['all'], at(10, 13))] });
    const r = demoAnswer(text);
    assert.match(r.reply, /Take Sam off this/, text);
    applyChange(r.choices[0]);
    assert.deepEqual(s.events[0].people, ['mum', 'dad', 'kit'], text);
    t.mock.timers.reset();
  }
});

test('dinner being late isn’t a new dinner', (t) => {
  for (const text of ['dinner is an hour later tonight', 'dinner is late tonight', 'tea is half an hour earlier tonight']) {
    const s = family(t, { items: [{ id: 'm', kind: 'meal', date: '2026-05-06', title: 'Curry', ingredients: [] }] });
    const out = say(text);
    assert.equal(s.items[0].title, 'Curry', `${text} -> ${out}`);
    assert.equal(s.events.length, 2, text);
    assert.match(out, /let everyone know/, text);
    t.mock.timers.reset();
  }
});

test('someone away can’t give lifts', () => {
  const f = ev('f', 'Football', ['sam'], at(7, 17));
  const gone = day('x', 'Away', ['dad'], 6, 3);
  assert.deepEqual(freeParents(f, people, [f, gone], []).map((p) => p.id), ['mum']);
  assert.equal(away(day('w', 'Working late', ['dad'], 7), at(7, 10)), false);
  assert.equal(away(day('w', 'Working late', ['dad'], 7), at(7, 17)), true);
  assert.equal(away(day('g', 'Away game', ['dad'], 7), at(7, 17)), false);
  const items = [{ id: 'l', kind: 'lift', event: 'f', day: '2026-05-07', by: 'dad' }];
  const [p] = spot({ people, events: [f, gone], items, relays: [] }, 'mum', NOW, 'Europe/London');
  assert.match(p.title, /^Dad is down to take Sam to Football, but is away$/);
  assert.equal(p.fixes[0].label, 'I’ll take Sam');
});

test('dinners said in passing', (t) => {
  const s = family(t);
  say('pasta tonight'); say('Friday pizza');
  assert.deepEqual(s.items.filter((x) => x.kind === 'meal').map((x) => [x.date, x.title]), [['2026-05-06', 'Pasta'], ['2026-05-08', 'Pizza']]);
});

test('"football is cancelled" is about the calendar, not a job', (t) => {
  for (const text of ['football is cancelled', 'football’s been cancelled', 'football has been called off']) {
    const s = family(t, { items: [chore('k', 'Wash football kit', 'sam')] });
    const r = demoAnswer(text);
    assert.equal(r.choices?.[0].op, 'delete', `${text} -> ${r.reply}`);
    assert.equal(done(s), '');
    t.mock.timers.reset();
  }
});

test('a new start time keeps how long it lasts', (t) => {
  const s = family(t);
  say('football starts at 4 tomorrow');
  assert.deepEqual([s.events[0].start, s.events[0].end], [at(7, 16), at(7, 17)]);
});

test('not being able to do any lifts that day offers each one', (t) => {
  family(t);
  const r = demoAnswer('I can’t do the lifts tomorrow');
  assert.equal(r.choices[0].label, 'Sam to Football, 5pm');
  say(r.choices[0].text);
  assert.equal(store.state.relays[0].action.event, 'f');
});

test('dinner called off, and shopping we already have', (t) => {
  for (const text of ['no dinner tonight', 'dinner is cancelled']) {
    const s = family(t, { items: [{ id: 'm', kind: 'meal', date: '2026-05-06', title: 'Curry', ingredients: [] }] });
    assert.match(say(text), /Curry/);
    assert.equal(s.items.length, 0, text);
    t.mock.timers.reset();
  }
  const s = family(t, { items: [{ id: 'x', kind: 'shop', text: 'Milk', done: false }] });
  say('we’ve got milk');
  assert.equal(s.items[0].done, true);
});

test('being ill, doing a run, and two people sharing a job', (t) => {
  let s = family(t);
  let r = demoAnswer('Kit isn’t well so no swimming on Friday');
  assert.deepEqual([r.choices[0].op, r.choices[0].event, s.events.length], ['delete', 's', 2]);
  r = demoAnswer('Kit isn’t well so no swimming tomorrow'); // it isn't on tomorrow
  assert.equal(r.choices[0].label, 'Tell everyone');
  say('I’ll do the football run');
  assert.deepEqual(s.items.filter((x) => x.kind === 'lift').map((x) => [x.event, x.by]), [['f', 'mum']]);
  say('Sam and Kit have done the dishwasher');
  assert.equal(done(s), 'a');
  t.mock.timers.reset();
  s = family(t);
  say('Sam and Kit have done their jobs');
  assert.equal(done(s), 'a,b');
});

test('ending at midnight, times that don’t exist, and how long things last', (t) => {
  const s = family(t, { events: [ev('p', 'Party', ['mum'], at(9, 20)), ev('f', 'Football', ['sam'], at(7, 17))] });
  say('party ends at midnight');
  assert.equal(s.events[0].end, at(10));
  const r = demoAnswer('football finishes at 25');
  assert.equal(r.reply, 'What time is that?');
  demoAnswer('7pm', r);
  assert.equal(s.events[1].end, at(7, 19));
  assert.equal(say('how long is football?'), 'Football is 2 hours, 5pm to 7pm tomorrow.');
  assert.equal(say('what time does football finish'), 'Football finishes at 7pm tomorrow.');
  assert.match(say('football is finished'), /^Good/);
  assert.equal(s.events.length, 2);
});
