// Reading what people type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret, parseLetter } from '../js/parser.js';

const people = [{ id: 'mum', name: 'Mum', role: 'parent', aliases: [] }, { id: 'sam', name: 'Sam', role: 'child', aliases: [] }];
const now = new Date(2026, 4, 6, 9, 0).getTime(); // a Wednesday
const read = (s) => interpret(s, { people, meId: 'mum', now });
const when = (ms) => { const d = new Date(ms); return `${d.getDate()}/${d.getMonth() + 1} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

test('one-off events', () => {
  const r = read('Sam dentist Thursday 3pm');
  assert.deepEqual([r.type, r.title, r.people, when(r.start), r.repeat || null], ['event', 'Dentist', ['sam'], '7/5 15:00', null]);
});

for (const [said, title, start, repeat] of [
  ['Sam swimming every Tuesday 4:30pm', 'Swimming', '12/5 16:30', 'week'],
  ['Bins out every other Friday 7am', 'Bins out', '8/5 7:00', 'fortnight'],
  ['Pilates every Wednesday at 6pm', 'Pilates', '6/5 18:00', 'week'],
  ['Book club monthly on 14 May 7pm', 'Book club', '14/5 19:00', 'month'],
]) {
  test(said, () => {
    const r = read(said);
    assert.deepEqual([r.type, r.title, when(r.start), r.repeat], ['event', title, start, repeat]);
  });
}

test('messages', () => {
  const r = read('ask Sam what he wants for tea');
  assert.deepEqual([r.type, r.kind, r.to], ['relay', 'ask', ['sam']]);
});

test('what a yes would put in the calendar', () => {
  const plan = (t) => { const r = read(t); return r.plan && [r.to[0], r.plan.title, when(r.plan.start), r.plan.people, r.plan.them]; };
  assert.deepEqual(plan('ask Sam to pick me up from the station Friday 5pm'), ['sam', 'Pick Mum up from the station', '8/5 17:00', ['mum'], true]);
  assert.deepEqual(plan('can Sam pick me up from the station Friday at 5?'), ['sam', 'Pick Mum up from the station', '8/5 17:00', ['mum'], true]);
  assert.deepEqual(plan('ask Sam if I can go to the cinema on Saturday'), ['sam', 'Go to the cinema', '9/5 0:00', ['mum'], false]);
  assert.equal(plan('ask Sam about my black tie'), null);
  assert.equal(plan('ask Sam what he wants for tea on Friday'), null);
  assert.equal(read('can Sam eat peanuts?').plan, undefined);
});

const letter = (text) => parseLetter(text, { people, meId: 'mum', now }).map((e) => [e.title, when(e.start), when(e.end), e.allDay, e.location, e.notes]);
test('a school letter with lots of dates', () => {
  assert.deepEqual(letter(`Subject: Summer news
Sent: 5 May 2026
Dear parents,
- Tuesday 12 May: Years 5/6 trip to the science museum, 9am to 3:30pm. Please bring a packed lunch and a coat.
- Friday 22 May: Sam's class assembly at 9:15am
- Monday 25 to Friday 29 May: Half term
Please return the trip form and £12.50 by Friday 8 May.
Thanks, the school office 01234 567890`), [
    ['Return the trip form and £12.50', '8/5 0:00', '9/5 0:00', true, '', ''],
    ['Years 5/6 trip to the science museum', '12/5 9:00', '12/5 15:30', false, '', 'Please bring a packed lunch and a coat.'],
    ['Class assembly', '22/5 9:15', '22/5 10:15', false, '', ''],
    ['Half term', '25/5 0:00', '30/5 0:00', true, '', ''],
  ].map((r, i) => (i ? r : [`Deadline: ${r[0]}`, ...r.slice(1)])));
});
test('a letter in sentences, with the time and place on their own lines', () => {
  assert.deepEqual(letter(`Sports Day
Date: Thursday 11 June 2026
Time: 1pm to 3pm
Venue: School field
Pupils should wear their PE kit.

Our summer fair will be held on Saturday 4th July from 11am. We hope to see you on 4 July!`), [
    ['Sports Day', '11/6 13:00', '11/6 15:00', false, 'School field', 'Pupils should wear their PE kit.'],
    ['Summer fair', '4/7 11:00', '4/7 12:00', false, '', ''],
  ]);
});
test('a single booking still uses its subject', () => {
  assert.deepEqual(letter(`From: Smile Dental <a@example.com>
Sent: Monday, 4 May 2026 09:12
Subject: Appointment reminder for Sam

Sam has a check-up booked on Thursday 14th May at 4:15pm.`).map((r) => r.slice(0, 2)), [['Appointment reminder for Sam', '14/5 16:15']]);
  assert.deepEqual(letter('No dates in here at all.'), []);
});

test('days with names, and two days at once', () => {
  assert.equal(when(read('Gran round Boxing Day 1pm').start), '26/12 13:00');
  assert.equal(when(read('party New Year’s Eve 8pm').start), '31/12 20:00');
  assert.deepEqual(letter('Parents’ Evening will take place on Wednesday 27th and Thursday 28th May between 3.30pm and 7pm in the hall.').map((r) => r.slice(0, 3)),
    [['Parents’ Evening', '27/5 15:30', '27/5 19:00'], ['Parents’ Evening', '28/5 15:30', '28/5 19:00']]);
});

test('times are right on the Sunday the clocks change', () => {
  const p = [{ id: 'mum', name: 'Mum', role: 'parent', aliases: [] }];
  for (const [y, mo, d] of [[2027, 2, 27], [2027, 9, 30]]) {
    const r = interpret('football tomorrow 4pm', { people: p, meId: 'mum', now: new Date(y, mo, d, 10).getTime() });
    assert.equal(new Date(r.start).getHours(), 16);
  }
  // There's no 1.30am the night the clocks go forward, but it still has to end after it starts.
  const at = (text) => interpret(text, { people: p, meId: 'mum', now: new Date(2027, 2, 26, 10).getTime() });
  for (const x of ['taxi sunday 1:30am', 'taxi sunday 1am', 'taxi sunday 1am to 2am']) assert.equal(at(x).end - at(x).start, 3600e3, x);
});
