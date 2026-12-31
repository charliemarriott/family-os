// Tapping in a normal week. All made up.
process.env.TZ = 'Europe/London';
import test from 'node:test';
import assert from 'node:assert/strict';

const { weekly } = await import('../js/firstday.js');
const { occurrencesIn } = await import('../js/shared/recur.js');
const at = (mo, d, h = 0, m = 0) => new Date(2027, mo, d, h, m).getTime();
const make = (x) => weekly({ title: 'Swimming', people: ['kit'], days: [2], from: '16:00', to: '17:00', first: at(0, 4), ...x }); // from Monday 4 January

test('each day ticked starts on the first one after the date picked', () => {
  assert.deepEqual(make({ days: [1, 4, 0] }).map((e) => e.start), [at(0, 4, 16), at(0, 7, 16), at(0, 10, 16)]);
});

test('no finish time means an hour, and a night shift ends the next morning', () => {
  assert.equal(make({ to: '' })[0].end, at(0, 5, 17));
  assert.equal(make({ from: '22:00', to: '06:00' })[0].end, at(0, 6, 6));
});

test('it stays at the same time when the clocks change', () => {
  assert.equal(occurrencesIn(make({}), at(3, 5), at(3, 10))[0].start, at(3, 6, 16));
});
