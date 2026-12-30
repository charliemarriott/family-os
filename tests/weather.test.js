// Weather is only mentioned when it changes what someone should do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { weatherSays, readHours, roughly } from '../js/shared/weather.js';
import { fromWall } from '../js/shared/recur.js';
import { forecast, placesFor } from '../server/weather.js';
import { planFamily, wantsWeather } from '../server/plan.js';

const TZ = 'Europe/London'; const HOUR = 3600e3;
const at = (d, h = 0, mi = 0) => fromWall(2026, 4, d, h, mi, TZ); // the 9th of May 2026 is a Saturday
const people = [{ id: 'jo', name: 'Jo', role: 'parent' }, { id: 'sam', name: 'Sam', role: 'child' }, { id: 'max', name: 'Max', role: 'child', independent: true }];
const ev = (title, who, start, extra = {}) => ({ id: title, title, people: who, start, end: start + HOUR, allDay: false, skips: [], ...extra });
const dry = { temp: 12, rain: 0, chance: 5, gust: 15, uv: 2, code: 2 };
// A forecast from midnight on the 9th, with some hours changed. `10` means ten to eleven.
const sky = (changes = {}, d = 9) => Array.from({ length: 24 }, (_, h) => ({ ...dry, end: at(d, h) + HOUR, ...changes[h] }));
const says = (hours, events, who = 'jo', d = 9, now = at(d, 7), items = []) => weatherSays(hours, { people, events, items }, who, at(d, 7), now, TZ);
const rain = { rain: 2, chance: 80 };

test('an ordinary day says nothing, and neither does rain nobody is out in', () => {
  assert.deepEqual(says(sky(), [ev('Football', ['jo'], at(9, 10))]), []);
  assert.deepEqual(says(sky({ 10: rain }), []), []);
  assert.deepEqual(says(sky({ 10: rain }), [ev('Work call', ['jo'], at(9, 10))]), []);
  assert.deepEqual(says(sky({ 14: rain }), [ev('Football', ['jo'], at(9, 10))]), []);
  assert.deepEqual(says(sky({ 10: { rain: 0.1, chance: 90 } }), [ev('Football', ['jo'], at(9, 10))]), []);
  assert.deepEqual(says(null, []), []);
});

test('rain at something outdoors, for whoever is going or driving', () => {
  const e = ev('Football', ['sam'], at(9, 10)); const wet = sky({ 10: rain });
  assert.deepEqual(says(wet, [e], 'sam'), ['Rain is likely for Football at 10am, so take a coat.']);
  assert.deepEqual(says(wet, [e]), []);
  assert.equal(says(wet, [e], 'jo', 9, at(9, 7), [{ kind: 'lift', event: 'Football', day: '2026-05-09', by: 'jo' }]).length, 1);
  assert.deepEqual(says(wet, [e], 'sam', 9, at(9, 11, 5)), []); // been and gone
});

test('the school run counts on school days', () => {
  const wet = sky({ 15: rain }, 11); // a Monday
  const kit = [{ kind: 'kit', title: 'PE kit', who: 'sam', days: [2], holidays: false }];
  const says = (h, e, who, d, now = at(d, 7)) => weatherSays(h, { people, events: e, items: kit }, who, at(d, 7), now, TZ);
  assert.deepEqual(weatherSays(wet, { people, events: [] }, 'jo', at(11, 7), at(11, 7), TZ), []); // nobody's mentioned school
  const xmas = wet.map((h) => ({ ...h, end: h.end - at(11) + Date.UTC(2026, 11, 21) }));
  assert.deepEqual(weatherSays(xmas, { people, events: [], items: kit }, 'jo', Date.UTC(2026, 11, 21, 7), Date.UTC(2026, 11, 21, 7), TZ), []);
  assert.deepEqual(says(wet, [], 'jo', 11), ['Rain is likely coming home from school, so send coats.']);
  assert.deepEqual(says(wet, [], 'sam', 11), ['Rain is likely coming home from school, so take a coat.']);
  assert.deepEqual(says(wet, [], 'max', 11), []);
  assert.deepEqual(says(wet, [{ ...ev('Half term', ['all'], at(11)), end: at(16), allDay: true }], 'jo', 11), []);
});

test('ice, snow, wind and sun', () => {
  const early = [ev('Rugby', ['jo'], at(9, 9))];
  assert.deepEqual(says(sky({ 6: { temp: -2 } }), early), ['It’ll be icy first thing, so leave time to clear the car.']);
  assert.deepEqual(says(sky({ 6: { temp: -2 } }), [ev('Rugby', ['jo'], at(9, 14))]), []);
  assert.deepEqual(says(sky({ 9: { ...rain, code: 73 } }), early), ['Snow is likely, so check before you travel.']);
  assert.deepEqual(says(sky({ 12: { gust: 81 } }), early), ['Very windy, with gusts up to 50mph, so leave extra time.']);
  assert.deepEqual(says(sky({ 9: { uv: 7 } }), early), ['Strong sun for Rugby at 9am, so pack suncream.']);
  assert.equal(says(sky({ 6: { temp: -2 }, 9: rain, 12: { gust: 81 } }), early).length, 2);
});

test('notifications carry the weather, but it never sends one', () => {
  const members = [{ userId: 'u', personId: 'jo', prefs: {} }];
  const plan = (events, now, hours) => planFamily({ people, events, relays: [], items: [] }, members, now, TZ, { jo: hours }).pushes.map((p) => p.body);
  assert.deepEqual(plan([ev('Rugby', ['jo'], at(9, 14))], at(9, 7), sky({ 14: rain })), ['Rugby 2pm. Rain is likely for Rugby at 2pm, so take a coat.']);
  assert.deepEqual(plan([ev('Rugby', ['jo'], at(9, 9))], at(8, 20), sky({ 6: { temp: -1 } })), ['Rugby 9am. It’ll be icy first thing, so leave time to clear the car.']);
  assert.deepEqual(plan([], at(10, 20), sky({ 15: rain }, 11)), []);
  assert.equal(wantsWeather(members, at(9, 7), TZ).length, 1); assert.equal(wantsWeather(members, at(9, 12), TZ).length, 0);
  assert.equal(wantsWeather([{ ...members[0], prefs: { pushRundown: false } }], at(9, 7), TZ).length, 0);
});

test('the forecast is asked for roughly, once, and can fail', async () => {
  const urls = [];
  const get = async (u) => { urls.push(u); return { ok: true, json: async () => ({ hourly: { time: [1000], temperature_2m: [3] } }) }; };
  const place = { name: 'Secret Village', lat: 51.23456, lon: -0.98765 };
  assert.equal((await forecast(place, 1e9, get))[0].end, 1e6);
  await forecast({ ...place, lat: 51.2401 }, 1e9 + 60e3, get);
  assert.equal(urls.length, 1); assert.match(urls[0], /latitude=51\.2&longitude=-1&/); assert.doesNotMatch(urls[0], /Secret|51\.23/);
  assert.equal(await forecast({ lat: 1, lon: 1 }, 1e9, async () => { throw new Error('down'); }), null);
  assert.equal(await forecast({ lat: 2, lon: 1 }, 1e9, async () => ({ ok: false, status: 429 })), null);
  for (const bad of [null, {}, { lat: '51&x=1', lon: 0 }, { lat: 91, lon: 0 }, { lat: NaN, lon: 0 }]) assert.equal(await forecast(bad, 1e9, get), null);
  assert.equal(roughly(-0.1278), -0.1); assert.deepEqual(readHours(undefined, Number), []);
});

test('a town set by one person at home does for the others there, not for anyone away', () => {
  const m = (personId, weatherPlace) => ({ personId, prefs: { weatherPlace } });
  const home = { name: 'A', lat: 51, lon: 0 }; const away = { name: 'B', lat: 50, lon: -3 };
  assert.deepEqual(placesFor([m('jo', home), m('sam'), m('max')], people), { jo: home, sam: home });
  assert.deepEqual(placesFor([m('jo'), m('max', away)], people), { max: away });
});
