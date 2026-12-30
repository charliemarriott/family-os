// Fetches the forecast for the notifications. Open-Meteo is free, needs no
// account, and is only sent a rough position (see roughly), never who's asking.

import { HOURLY, readHours, realPlace, roughly } from '../js/shared/weather.js';

const KEEP = 30 * 60e3;
const saved = new Map(); // place -> { at, hours }

// Hours for a place, or null. A slow or broken forecast never holds up a notification.
export async function forecast(place, now = Date.now(), get = fetch) {
  if (!realPlace(place)) return null;
  const lat = roughly(place.lat); const lon = roughly(place.lon);
  const key = `${lat},${lon}`;
  const old = saved.get(key);
  if (old && Math.abs(now - old.at) < KEEP) return old.hours;
  try {
    const res = await get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=${HOURLY}&timeformat=unixtime&forecast_days=3`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`the weather service said ${res.status}`);
    const hours = readHours((await res.json()).hourly, (t) => t * 1000);
    if (saved.size > 50) saved.clear();
    saved.set(key, { at: now, hours });
    return hours;
  } catch (e) {
    console.warn('no weather this time:', e.message);
    return null;
  }
}

// Where each person is: the town they set, or for parents and children at home,
// one that somebody else at home set. Anyone living away only gets their own.
export function placesFor(members, people) {
  const home = (m) => { const p = people.find((x) => x.id === m.personId); return p && !p.independent; };
  const shared = members.filter(home).map((m) => m.prefs?.weatherPlace).find(realPlace);
  return Object.fromEntries(members.map((m) => [m.personId, realPlace(m.prefs?.weatherPlace) ? m.prefs.weatherPlace : home(m) ? shared : null]).filter(([, p]) => p));
}
