// Reading what people type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret } from '../js/parser.js';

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
