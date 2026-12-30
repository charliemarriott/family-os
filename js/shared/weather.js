// Turns a forecast into something to do about it, or nothing at all. Used by the
// rundown in the app and the server's notifications. No network in here.

import { wall, dayStart, occurrencesIn } from './recur.js';
import { liftFor } from './lifts.js';
import { schoolOut } from './routines.js';
import { clock } from './ahead.js';

const HOUR = 3600e3;
const OUTDOORS = /\b(football|rugby|cricket|tennis|hockey|netball|golf|athletics|running|run|jog|walk|hike|cycling|bike|ride|park|picnic|bbq|barbecue|sports day|camping|beach|zoo|f[eê]te|fair|festival|garden(?:ing)?|allotment|sailing|fishing|bonfire|fireworks|scouts|cubs|beavers|school run)\b/i;
const INDOORS = /\b(indoors?|table tennis|car park|online|zoom|call|car service|film|quiz)\b/i;
const SNOW = [71, 73, 75, 77, 85, 86];

export const HOURLY = 'temperature_2m,precipitation,precipitation_probability,wind_gusts_10m,uv_index,weather_code';
// A town is near enough, so nobody's exact spot is sent: one decimal is about 10km.
export const roughly = (n) => Math.round(n * 10) / 10;
export const realPlace = (p) => typeof p?.lat === 'number' && typeof p.lon === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

// Open-Meteo's lists, as one row for each hour. Its rain, wind and sun are for the
// hour before the time given. `time` turns its times into milliseconds.
export const readHours = (h, time) => (h?.time || []).map((t, i) => ({
  end: time(t), temp: h.temperature_2m?.[i], rain: h.precipitation?.[i], chance: h.precipitation_probability?.[i], gust: h.wind_gusts_10m?.[i], uv: h.uv_index?.[i], code: h.weather_code?.[i],
})).filter((x) => Number.isFinite(x.end));

// At most two sentences for one person about the day `day` falls in, from `now` on.
export function weatherSays(hours, { people, events, items = [] }, personId, day, now, tz) {
  const me = people.find((p) => p.id === personId);
  if (!me || !hours?.length) return [];
  const d0 = dayStart(day, tz); const d1 = dayStart(day, tz, 1);
  const during = (from, to) => hours.filter((h) => h.end > Math.max(from, now) && h.end - HOUR < to);
  const wet = (h) => h.chance >= 60 && h.rain >= 0.3;
  const kid = (p) => p.role !== 'parent' && !p.independent;
  const drives = me.role === 'parent' || me.independent;

  // What they're going out for, including the children they're taking.
  const out = occurrencesIn(events, d0, d1, tz).filter((e) => !e.allDay && e.end > now && !INDOORS.test(e.title)
    && (e.people.includes('all') || e.people.includes(personId) || liftFor(e, items, people, tz) === personId));
  const outside = out.filter((e) => OUTDOORS.test(e.title));
  // On a school day the children, and whoever takes them, go out too. Only for families
  // who've told us about school, and never at Christmas or in the summer holidays.
  const pupils = kid(me) ? [me] : me.role === 'parent' ? people.filter(kid) : [];
  const w = wall(d0, tz);
  const term = !((w.mo === 11 && w.d >= 20) || (w.mo === 0 && w.d <= 3) || (w.mo === 6 && w.d >= 21) || w.mo === 7);
  const known = (p) => items.some((x) => x.kind === 'kit' && x.who === p.id && !x.holidays) || out.some((e) => /\bschool\b/i.test(e.title));
  const school = term && ![0, 6].includes(w.wd) && pupils.some((p) => known(p) && !schoolOut(p.id, d0, events, tz));
  const runs = school ? [[d0 + 8 * HOUR, d0 + 9 * HOUR], [d0 + 15 * HOUR, d0 + 16 * HOUR]] : [];
  const going = out.length > 0 || runs.some(([, to]) => to > now);
  const early = out.some((e) => e.start >= d0 + 5 * HOUR && e.start < d0 + 10 * HOUR && e.start > now) || (runs.length && runs[0][0] > now);
  const says = [];

  const daytime = during(d0 + 6 * HOUR, d0 + 21 * HOUR);
  const snow = daytime.some((h) => SNOW.includes(h.code) && h.chance >= 60);
  if (snow && going) says.push('Snow is likely, so check before you travel.');
  // Ice from an hour or two ago is still there.
  const coldest = Math.min(...hours.filter((h) => h.end > d0 + 5 * HOUR && h.end <= d0 + 9 * HOUR).map((h) => h.temp ?? 99));
  if (drives && early && coldest <= 0) says.push('It’ll be icy first thing, so leave time to clear the car.');
  const gust = Math.max(0, ...daytime.map((h) => h.gust || 0));
  if (going && drives && gust >= 72) says.push(`Very windy, with gusts up to ${Math.round(gust / 1.609 / 5) * 5}mph, so leave extra time.`);

  const soaked = outside.find((e) => during(e.start, e.end).some(wet)) || out.find((e) => e.location && during(e.start - HOUR / 2, e.start).some(wet));
  const at = (e) => `${e.title} at ${clock(e.start, tz)}`;
  if (!snow) {
    const [there, back] = runs.map(([from, to]) => to > now && during(from, to).some(wet));
    if (soaked) says.push(`Rain is likely for ${at(soaked)}, so take a coat.`);
    else if (there || back) says.push(`Rain is likely ${there && back ? 'going to and from school' : there ? 'on the way to school' : 'coming home from school'}, so ${kid(me) ? 'take a coat' : 'send coats'}.`);
  }
  const sunny = outside.find((e) => during(e.start, e.end).some((h) => h.uv >= 6));
  if (sunny) says.push(`Strong sun for ${at(sunny)}, so pack suncream.`);
  return says.slice(0, 2);
}
