// Reading pages, and working out what's running low.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reflow, rowsFrom } from '../js/shared/reflow.js';
import { parseLetter } from '../js/parser.js';
import { bought, notBought, runningLow } from '../js/shared/usuals.js';

const DAY = 864e5;
// A page 100 letters wide, one row every 12.
const page = (...rows) => rows.map((r, i) => (typeof r === 'string' ? { text: r, left: 0, right: r.length, top: i * 12, height: 10 } : { ...r, left: 0, right: r.text.length, height: 10 }));

test('sentences cut by the edge of the page are joined up', () => {
  const wide = 'We are pleased to say the trip to the science museum will be going ahead as planned this year, on';
  assert.equal(reflow(page(wide, 'Tuesday 12 January, from 9am.')), `${wide} Tuesday 12 January, from 9am.`);
  assert.equal(reflow(page(wide, '- Friday 15 January: assembly')), `${wide}\n- Friday 15 January: assembly`);
});
test('short lines, lists and dates stay on their own', () => {
  const list = ['Dates for your diary this term, which we hope will be useful to all of our families here at school', 'Mon 4 Jan: back to school', 'Fri 15 Jan: assembly', 'Half term 15 to 19 Feb'];
  assert.equal(reflow(page(...list)), list.join('\n'));
  assert.equal(reflow([]), '');
});
test('scraps of a PDF become rows', () => {
  const bit = (str, x, y, width) => ({ str, width, height: 10, transform: [1, 0, 0, 1, x, y] });
  assert.deepEqual(rowsFrom([bit('at 3pm', 60, 700.5, 30), bit('Dentist', 10, 700, 40), bit('Bring a form', 10, 680, 60), bit(' ', 0, 0, 0)]).map((r) => r.text), ['Dentist at 3pm', 'Bring a form']);
});

test('things bought every week are suggested when a week’s gone by', () => {
  let t = {}; const start = 1.8e12;
  for (const d of [0, 7, 14]) t = bought(t, 'Eggs', start + d * DAY);
  t = bought(t, 'Birthday candles', start);
  const low = (d, have = []) => runningLow(t, have, start + d * DAY).map((x) => x.text);
  assert.deepEqual(low(15), []);
  assert.deepEqual(low(20), ['Eggs']);
  assert.deepEqual(low(20, ['egg']), []);
  assert.deepEqual(low(90), []); // nobody's bought them for months
});
test('ticking by mistake is forgotten, and twice in a day counts once', () => {
  const start = 1.8e12;
  const one = bought({}, 'Milk', start);
  assert.deepEqual(notBought(one, 'Milk', start + 60e3), {});
  assert.equal(bought(one, 'milk', start + 3600e3), one);
  const two = bought(one, 'Milk', start + 5 * DAY);
  assert.equal(two.milk.gap, 5);
  assert.equal(notBought(two, 'Milk', start + 5 * DAY).milk.n, 1);
});

test('the polite bit at the start isn’t part of the title', () => {
  const read = (t) => parseLetter(t, { people: [{ id: 'mum', name: 'Mum' }], meId: 'mum', now: new Date(2026, 11, 30, 9).getTime() })[0].title;
  assert.equal(read('Just to say the Year 5 trip to the museum is on Tuesday 12 January from 9am to 3pm.'), 'Year 5 trip to the museum');
  assert.equal(read('Just to let you know that swimming is on Friday 15 January.'), 'Swimming');
});
