// Family OS: the household side. Shopping list, meal plan, chores (with stars
// for the kids), countdowns, weather, the kitchen display and calendar files.
//
// Everything lives in store.state.items, one list with a `kind` on each:
//   shop      { text, cat, done, addedBy, created }
//   meal      { date: 'YYYY-MM-DD', title, ingredients: [], by }
//   chore     { title, who, every: 'day' | 'week', stars, log: [{ date, by }] }
//   countdown { title, date (ms) }
//   kit, renewal: see shared/routines.js

import { store, uid } from './store.js';
import { startOfDay, addDays } from './parser.js';
import { splitList } from './understand.js';
import { now, fmtTime, timeOn, nameOf, eventsFor, whoLabel } from './brain.js';
import { buildIcs, readRule } from './shared/ics.js';
import { bought, notBought, runningLow } from './shared/usuals.js';
import { HOURLY, readHours, roughly, weatherSays } from './shared/weather.js';
import { AISLES, aisleFor } from './shared/aisles.js';
import { renderKit, renderRenewals, routineContext } from './routines.js';
import { gifts, renderGifts } from './gifts.js';
import { $, esc, I, avatar, openSheet, forceCloseSheet, toast, markUndo, touched, onlyTouched } from './ui.js';

const DAY = 864e5;
let rerender = () => {};

export function initHome({ render }) {
  rerender = render;
}

// ---------- Small helpers ----------
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fromYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export function mondayOf(ms) {
  const d = new Date(startOfDay(ms));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const items = (kind) => (store.state.items || []).filter((x) => x.kind === kind);
const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const snapshot = () => markUndo(store.snapshot());
const save = () => { store.save(); rerender(); };

// ---------- Shopping ----------
export function addShopping(list, by = store.state.meId) {
  const have = new Set(items('shop').filter((x) => !x.done).map((x) => x.text.toLowerCase()));
  const added = [];
  for (const raw of list) {
    const text = capital(String(raw).trim()).slice(0, 80);
    if (!text || have.has(text.toLowerCase())) continue;
    // Bring back a ticked one rather than adding a duplicate.
    const old = items('shop').find((x) => x.done && x.text.toLowerCase() === text.toLowerCase());
    if (old) { old.done = false; old.addedBy = by; old.created = now(); } else {
      store.state.items.push({ id: uid(), kind: 'shop', text, cat: aisleFor(text), done: false, addedBy: by, created: now() });
    }
    have.add(text.toLowerCase());
    added.push(text);
  }
  return added;
}

// Remembers what gets bought, to suggest it when it's probably running out.
function learn(change) {
  let u = store.state.items.find((x) => x.id === 'usuals');
  const things = change(u?.things || {});
  if (things === (u?.things || {})) return;
  if (u) u.things = things; else if (Object.keys(things).length) store.state.items.push({ id: 'usuals', kind: 'usuals', things });
}
const low = () => runningLow(store.state.items.find((x) => x.id === 'usuals')?.things, items('shop').filter((x) => !x.done).map((x) => x.text), now());

// "Got the milk": ticks off whatever matches. Returns what it ticked.
export function tickOffShopping(list) {
  const plain = (x) => x.toLowerCase().replace(/(?:es|s)$/, '');
  const off = items('shop').filter((x) => !x.done && list.some((w) => plain(w) === plain(x.text)));
  for (const x of off) { x.done = true; learn((t) => bought(t, x.text, now())); }
  if (off.length) save();
  return off.map((x) => x.text);
}

// ---------- Meals ----------
export function setMeal(dateMs, title, ingredients, by = store.state.meId) {
  const key = ymd(dateMs);
  let m = items('meal').find((x) => x.date === key);
  if (!title) {
    if (m) store.state.items = store.state.items.filter((x) => !(x.kind === 'meal' && x.date === key));
    return null;
  }
  // One id for each night, so two phones can't both plan it.
  if (!m) { m = { id: `meal-${key}`, kind: 'meal', date: key, title: '', ingredients: [], by }; store.state.items.push(m); }
  const newTitle = capital(title.trim()).slice(0, 80);
  if (ingredients) m.ingredients = ingredients;
  else if (newTitle !== m.title) {
    // A different dinner: use the known recipe's ingredients, or start empty.
    const idea = MEAL_IDEAS.find(([n]) => n.toLowerCase() === newTitle.toLowerCase());
    m.ingredients = idea ? idea[1].split(/\s*,\s*/) : [];
  }
  m.title = newTitle;
  m.by = by;
  return m;
}

export function mealOn(dateMs) {
  return items('meal').find((x) => x.date === ymd(dateMs)) || null;
}

const MEAL_IDEAS = [
  ['Spaghetti bolognese', 'Mince, Spaghetti, Chopped tomatoes, Onion'], ['Chicken curry', 'Chicken, Curry paste, Coconut milk, Rice'],
  ['Shepherd’s pie', 'Lamb mince, Potatoes, Carrots, Peas'], ['Fajitas', 'Chicken, Peppers, Wraps, Sour cream'],
  ['Fish and chips', 'Fish fillets, Oven chips, Peas'], ['Homemade pizza', 'Pizza bases, Mozzarella, Passata'],
  ['Sausage and mash', 'Sausages, Potatoes, Gravy granules'], ['Stir fry', 'Noodles, Stir fry veg, Soy sauce'],
  ['Chilli con carne', 'Mince, Kidney beans, Chopped tomatoes, Rice'], ['Roast chicken', 'Chicken, Potatoes, Carrots'],
  ['Lasagne', 'Mince, Lasagne sheets, Chopped tomatoes, Cheddar'], ['Jacket potatoes', 'Potatoes, Beans, Cheddar'],
  ['Salmon and rice', 'Salmon fillets, Rice, Broccoli'], ['Carbonara', 'Spaghetti, Bacon, Eggs, Parmesan'],
];

// Dinners to suggest: the family's own favourites first, then the usual ideas,
// leaving out anything from the last ten days or already planned.
export function dinnerIdeas(ref = now()) {
  const since = ymd(addDays(startOfDay(ref), -10));
  const recent = new Set(items('meal').filter((m) => m.date >= since).map((m) => m.title.toLowerCase()));
  const times = new Map();
  for (const m of items('meal').filter((x) => x.date < since)) times.set(m.title, (times.get(m.title) || 0) + 1);
  const ours = [...times].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const turn = new Date(ref).getDate() % MEAL_IDEAS.length; // not the same one every day
  const all = [...new Set([...ours, ...MEAL_IDEAS.slice(turn).map(([t]) => t), ...MEAL_IDEAS.slice(0, turn).map(([t]) => t)])];
  const left = all.filter((t) => !recent.has(t.toLowerCase()) && !/takeaway|eating out|out for/i.test(t));
  return left.length ? left : all;
}

// ---------- Chores ----------
// Whoever ticks it, the star goes to whose job it is.
export function tickChore(c, ref = now()) {
  c.log = [...c.log, { date: ymd(ref), by: c.who }].slice(-60);
}
export function choreDone(c, ref = now()) {
  const today = ymd(ref);
  if (c.every === 'day') return c.log.some((l) => l.date === today);
  const ws = ymd(mondayOf(ref));
  return c.log.some((l) => l.date >= ws && l.date <= today);
}

export function starsThisWeek(ref = now()) {
  const ws = ymd(mondayOf(ref));
  const out = {};
  for (const c of items('chore')) {
    for (const l of c.log) if (l.date >= ws) out[l.by] = (out[l.by] || 0) + (c.stars || 1);
  }
  return out;
}

// ---------- Countdowns ----------
export function countdowns(ref = now()) {
  const d0 = startOfDay(ref);
  const list = items('countdown').filter((c) => c.date >= d0).map((c) => ({ ...c, auto: false }));
  for (const p of store.state.people) {
    if (!p.birthday) continue;
    const [, m, d] = p.birthday.split('-').map(Number);
    if (!m || !d) continue;
    const y = new Date(ref).getFullYear();
    let next = new Date(y, m - 1, d).getTime();
    if (next < d0) next = new Date(y + 1, m - 1, d).getTime();
    list.push({ id: `bday-${p.id}`, title: `${p.name}’s birthday`, date: next, auto: true, person: p.id });
  }
  return list.sort((a, b) => a.date - b.date).map((c) => ({ ...c, days: Math.round((c.date - d0) / DAY) }));
}

const daysText = (n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${n} days`);

// ---------- Weather (Open-Meteo: free, no key, no account) ----------
const WX_KEY = 'familyos.weather.v1';
const DEMO_PLACE = { name: 'London', lat: 51.5074, lon: -0.1278 };
const WX_CODES = {
  0: ['Clear', 'sun'], 1: ['Mostly clear', 'sun'], 2: ['Partly cloudy', 'partsun'], 3: ['Cloudy', 'cloud'],
  45: ['Foggy', 'cloud'], 48: ['Foggy', 'cloud'], 51: ['Drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Drizzle', 'rain'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow', 'snow'],
  80: ['Showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'], 85: ['Snow showers', 'snow'], 86: ['Snow showers', 'snow'],
  95: ['Thunderstorms', 'storm'], 96: ['Thunderstorms', 'storm'], 99: ['Thunderstorms', 'storm'],
};
const WX_ICON = {
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  partsun: '<svg viewBox="0 0 24 24"><path d="M8 3v1.5M3.5 8H2M4.6 4.6l1 1M11.4 4.6l-1 1"/><path d="M5.3 10.5A3.5 3.5 0 0 1 11 6.6"/><path d="M8 20a4 4 0 1 1 .7-7.9A5 5 0 0 1 18 13a3.5 3.5 0 0 1-.5 7H8Z"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8H7Z"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 15a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 7a4 4 0 0 1-1 8H7Z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M7 14a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 6a4 4 0 0 1-1 8H7Z"/><path d="M8 18h.01M12 20h.01M16 18h.01M10 22h.01M14 22h.01"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M7 15a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 7a4 4 0 0 1-1 8H7Z"/><path d="m12 14-2 4h4l-2 4"/></svg>',
};

let wx = null; // { place, at, current, daily }
let wxLoading = false;

export function weatherPlace() {
  const p = store.state.prefs.weatherPlace;
  if (p?.lat != null) return p;
  return store.backend?.isDemo ? DEMO_PLACE : null;
}

export function weather() {
  const place = weatherPlace();
  if (!place) return null;
  if (!wx) { try { wx = JSON.parse(localStorage.getItem(WX_KEY)); } catch { wx = null; } }
  const fresh = wx?.hourly && wx.place?.name === place.name && Date.now() - wx.at < 30 * 60e3;
  if (!fresh) loadWeather(place);
  return wx && wx.place?.name === place.name ? wx : null;
}

async function loadWeather(place) {
  if (wxLoading) return;
  wxLoading = true;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${roughly(place.lat)}&longitude=${roughly(place.lon)}&hourly=${HOURLY}`
      + '&current=temperature_2m,weather_code,wind_speed_10m,apparent_temperature'
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
      + '&timezone=auto&forecast_days=4';
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Weather service said ${res.status}`);
    const j = await res.json();
    wx = { place, at: Date.now(), current: j.current, daily: j.daily, hourly: j.hourly };
    try { localStorage.setItem(WX_KEY, JSON.stringify(wx)); } catch { /* full */ }
    rerender();
  } catch (e) {
    console.warn('Weather unavailable', e);
  } finally {
    wxLoading = false;
  }
}

export async function findPlace(name) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`);
  const j = await res.json();
  const r = j.results?.[0];
  if (!r) throw new Error(`Couldn’t find “${name}”. Try a nearby town.`);
  return { name: r.name, lat: roughly(r.latitude), lon: roughly(r.longitude), region: r.admin1 || r.country || '' };
}

const wxInfo = (code) => WX_CODES[code] || ['', 'cloud'];

// The day's weather in one sentence, for the assistant.
function weatherLine() {
  const w = weather();
  if (!w?.daily) return '';
  const [desc] = wxInfo(w.daily.weather_code[0]);
  const rain = w.daily.precipitation_probability_max?.[0] ?? 0;
  return `Weather in ${w.place.name} today: ${desc.toLowerCase()}, ${Math.round(w.daily.temperature_2m_min[0])}° to ${Math.round(w.daily.temperature_2m_max[0])}°${rain >= 30 ? `, ${rain}% chance of rain` : ''}.`;
}

// For the rundown: only what the weather means they should do. Tomorrow's by the evening.
export function weatherAdvice(personId, ref = now()) {
  const w = weather();
  if (!w?.hourly) return [];
  const hours = readHours(w.hourly, (t) => new Date(t).getTime());
  const evening = new Date(ref).getHours() >= 18;
  const day = evening ? addDays(startOfDay(ref), 1) : ref;
  return weatherSays(hours, store.state, personId, day, day).map((x) => (evening ? `Tomorrow: ${x[0].toLowerCase()}${x.slice(1)}` : x));
}

function weatherCard() {
  const w = weather();
  const place = weatherPlace();
  if (!place) {
    return `<button class="card wx wx-empty" data-action="wx-place">${WX_ICON.partsun}<span class="tx"><b>Add the weather</b><span>Tell Family OS your town</span></span></button>`;
  }
  if (!w?.current) return `<div class="card wx"><span class="wx-ic">${WX_ICON.cloud}</span><span class="tx"><b>${esc(place.name)}</b><span>Getting the weather…</span></span></div>`;
  const [desc, ic] = wxInfo(w.current.weather_code);
  const days = w.daily.time.slice(1, 4).map((d, i) => {
    const [, dic] = wxInfo(w.daily.weather_code[i + 1]);
    return `<span class="wx-day"><small>${new Date(d).toLocaleDateString('en-GB', { weekday: 'short' })}</small>${WX_ICON[dic]}<b>${Math.round(w.daily.temperature_2m_max[i + 1])}°</b></span>`;
  }).join('');
  return `<div class="card wx big">
    <span class="wx-ic">${WX_ICON[ic]}</span>
    <span class="tx"><b>${Math.round(w.current.temperature_2m)}° <em>${esc(desc)}</em></b>
      <span>${esc(w.place.name)} · feels ${Math.round(w.current.apparent_temperature)}° · ${Math.round(w.daily.temperature_2m_min[0])}° to ${Math.round(w.daily.temperature_2m_max[0])}°</span></span>
    <span class="wx-days">${days}</span>
  </div>`;
}

// ---------- Typed commands ----------
// The rules for reading them are in understand.js.
// Runs a parsed household command. Returns [main toast, sub toast].
export function applyHome(cmd) {
  snapshot();
  if (cmd.type === 'shop') {
    const added = addShopping(cmd.items);
    save();
    if (!added.length) return ['Already on the list', cmd.items.join(', ')];
    return [`Added to the shopping list: ${added.join(', ')}`, `${items('shop').filter((x) => !x.done).length} things on the list now.`];
  }
  if (cmd.type === 'meal') {
    const m = setMeal(cmd.date, cmd.title);
    save();
    const day = startOfDay(now()) === cmd.date ? 'tonight' : new Date(cmd.date).toLocaleDateString('en-GB', { weekday: 'long' });
    return [`Dinner ${day}: ${m.title}`, 'It’s on the meal plan. Add ingredients from the Home tab.'];
  }
  if (cmd.type === 'countdown') {
    store.state.items.push({ id: uid(), kind: 'countdown', title: cmd.title, date: cmd.date });
    save();
    const n = Math.round((cmd.date - startOfDay(now())) / DAY);
    return [`Counting down to ${cmd.title}`, `${daysText(n)} to go.`];
  }
  return ['Done', ''];
}

// ---------- Nudges and rundown lines ----------
export function homeNudges(personId, ref = now()) {
  const out = [];
  const h = new Date(ref).getHours();
  for (const c of items('chore').filter((x) => x.who === personId && !choreDone(x, ref))) {
    if (c.every === 'day' || new Date(ref).getDay() >= 5 || new Date(ref).getDay() === 0) {
      out.push({ id: `chore-${c.id}-${ymd(ref)}`, tone: h >= 16 ? 'now' : 'soon', icon: 'check', title: c.title, detail: `${c.every === 'day' ? 'Today' : 'This week'} · ${c.stars || 1} star${(c.stars || 1) > 1 ? 's' : ''}`, link: 'home&chores', chore: c.id });
    }
  }
  for (const c of countdowns(ref).filter((x) => x.days <= 14 && x.auto && x.person !== personId)) {
    out.push({ id: `cd-${c.id}`, tone: 'soon', icon: 'gift', title: c.title, detail: `${daysText(c.days)}${c.days > 1 ? ' to go' : ''}. ${gifts(c.person).some((x) => x.bought) ? 'You’ve got a present sorted.' : gifts(c.person).length ? `${gifts(c.person).length} present idea${gifts(c.person).length > 1 ? 's' : ''} saved.` : 'Time to sort a present?'}`, link: 'home&countdowns' });
  }
  return out;
}

export function homeRundownLines(personId, ref = now()) {
  const lines = [];
  const meal = mealOn(ref);
  if (meal) lines.push(`Dinner tonight: ${meal.title}.`);
  const mine = items('chore').filter((x) => x.who === personId && !choreDone(x, ref));
  if (mine.length) lines.push(`Your jobs: ${mine.map((x) => x.title.toLowerCase()).join(', ')}.`);
  const soon = countdowns(ref).filter((c) => c.days > 0 && c.days <= 14)[0];
  if (soon) lines.push(`${soon.days} day${soon.days > 1 ? 's' : ''} until ${soon.title}.`);
  return lines;
}

// A snapshot of the household for the AI.
export function homeContext() {
  const t = now();
  const lines = [];
  const shop = items('shop').filter((x) => !x.done);
  lines.push(`\nShopping list: ${shop.length ? shop.map((x) => x.text).join(', ') : '(empty)'}`);
  const ws = mondayOf(t);
  const meals = Array.from({ length: 14 }, (_, i) => addDays(ws, i)).map((d) => [d, mealOn(d)]).filter(([, m]) => m);
  if (meals.length) lines.push(`Meal plan: ${meals.map(([d, m]) => `${new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })} ${m.title}`).join('; ')}`);
  const chores = items('chore');
  if (chores.length) lines.push(`Chores: ${chores.map((c) => `${c.title} (${nameOf(c.who)}, every ${c.every}, ${choreDone(c, t) ? 'done' : 'not done yet'})`).join('; ')}`);
  const cds = countdowns(t).slice(0, 5);
  if (cds.length) lines.push(`Countdowns: ${cds.map((c) => `${c.title} in ${c.days} days`).join('; ')}`);
  const more = routineContext();
  if (more) lines.push(more);
  const w = weatherLine();
  if (w) lines.push(w);
  return lines.join('\n');
}

// ---------- The Home screen ----------
const SUBTABS = [
  { id: 'shopping', label: 'Shopping' },
  { id: 'meals', label: 'Meals' },
  { id: 'chores', label: 'Chores' },
  { id: 'kit', label: 'Kit' },
  { id: 'countdowns', label: 'Dates' },
];

export function renderHome(ui) {
  const sub = SUBTABS.some((s) => s.id === ui.homeTab) ? ui.homeTab : 'shopping';
  const counts = {
    shopping: items('shop').filter((x) => !x.done).length,
    chores: items('chore').filter((x) => x.who === store.state.meId && !choreDone(x)).length,
  };
  const tabs = `<div class="seg" role="tablist">${SUBTABS.map((s) => `
    <button role="tab" data-action="home-tab" data-id="${s.id}" aria-selected="${sub === s.id}">${s.label}${counts[s.id] ? `<span class="badge">${counts[s.id]}</span>` : ''}</button>`).join('')}</div>`;
  const body = { shopping: renderShopping, meals: () => renderMeals(ui), chores: renderChores, kit: renderKit, countdowns: () => `<div class="section"><h2>Counting down</h2></div>${renderCountdowns()}${renderGifts()}${renderRenewals()}` }[sub]();
  return `${tabs}${body}
    <div class="glance more">
      <a href="#family" class="card g">${I.family}<b>Family</b></a>
      <a href="#kitchen" class="card g">${I.screen}<b>Kitchen display</b></a>
    </div>`;
}

function renderShopping() {
  const list = items('shop');
  const open = list.filter((x) => !x.done);
  const done = list.filter((x) => x.done);
  const usual = low();
  const groups = {};
  for (const x of open) (groups[x.cat || 'Other'] ||= []).push(x);
  const order = [...AISLES.map(([n]) => n), 'Other'].filter((n) => groups[n]);
  const row = (x) => `<label class="check-row ${x.done ? 'done' : ''}">
      <input type="checkbox" data-action="shop-toggle" data-id="${x.id}" ${x.done ? 'checked' : ''}>
      <span class="tx"><b>${esc(x.text)}</b></span>${x.addedBy ? `<span class="by" title="Added by ${esc(nameOf(x.addedBy))}">${avatar(x.addedBy, 'sm')}<span class="sr-only">Added by ${esc(nameOf(x.addedBy))}</span></span>` : ''}
      <button type="button" class="icon-btn sm" data-action="shop-delete" data-id="${x.id}" aria-label="Remove ${esc(x.text)}">×</button>
    </label>`;
  return `
    <form class="inline-add" data-form="shop-add" autocomplete="off">
      <input name="text" placeholder="Milk, eggs, bread…" aria-label="Add to the shopping list">
      <button class="btn primary sm" type="submit">${I.plus}Add</button>
    </form>
    ${usual.length ? `<div class="section"><h2>Probably running low</h2>${usual.length > 1 ? '<button class="link" data-action="usual-all">Add all</button>' : ''}</div>
      <div class="chips wrap">${usual.map((x) => `<button type="button" class="chip" data-action="usual-add" data-id="${esc(x.key)}" aria-label="Add ${esc(x.text)}">${I.plus}${esc(x.text)}</button>`).join('')}</div>` : ''}
    ${open.length ? `<div class="card list aisles">${order.map((n) => `<h3>${esc(n)}</h3>${groups[n].map(row).join('')}`).join('')}</div>`
      : '<div class="card empty">Nothing to buy. Add things above, or type “we need milk” in the box below on any screen.</div>'}
    ${done.length ? `<div class="section"><h2>In the trolley</h2><button class="link" data-action="shop-clear">Clear ${done.length}</button></div>
      <div class="card list">${done.map(row).join('')}</div>` : ''}
    ${open.length ? `<div class="row" style="margin-top:12px">
      <button class="btn sm" data-action="shop-share">${I.share}Send the list</button>
    </div>` : ''}
`;
}

function renderMeals(ui) {
  const t = now();
  if (ui.mealWeek == null) ui.mealWeek = mondayOf(t);
  const ws = ui.mealWeek;
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const label = `${new Date(ws).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${new Date(addDays(ws, 6)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const planned = days.filter((d) => mealOn(d)).length;
  return `
    <div class="week-nav">
      <strong>${label}<small>${planned} of 7 planned</small></strong>
      <div class="row">
        <button class="icon-btn" data-action="meal-week" data-n="-1" aria-label="Previous week">${I.left}</button>
        ${ws === mondayOf(t) ? '' : '<button class="btn sm ghost" data-action="meal-week" data-n="0">This week</button>'}
        <button class="icon-btn" data-action="meal-week" data-n="1" aria-label="Next week">${I.right}</button>
      </div>
    </div>
    <div class="meals">
      ${days.filter((d) => ws !== mondayOf(t) || d >= startOfDay(t) || mealOn(d)).map((d) => {
        const m = mealOn(d);
        const isToday = startOfDay(t) === d;
        const past = d < startOfDay(t);
        return `<button class="meal ${isToday ? 'is-today' : ''} ${past ? 'past' : ''} ${m ? '' : 'empty'}" data-action="meal-open" data-day="${d}">
          <span class="d"><small>${new Date(d).toLocaleDateString('en-GB', { weekday: 'short' })}</small><b>${new Date(d).getDate()}</b></span>
          <span class="tx"><strong>${m ? esc(m.title) : past ? 'Nothing planned' : 'Plan dinner'}</strong><span>${m ? (m.ingredients?.length ? `${m.ingredients.length} ingredient${m.ingredients.length === 1 ? '' : 's'}` : 'No ingredients listed') + ` · by ${esc(nameOf(m.by))}` : past ? '' : 'Tap to choose'}</span></span>
          ${isToday ? '<span class="pill">Tonight</span>' : ''}
        </button>`;
      }).join('')}
    </div>
    <div class="row" style="margin-top:12px">
      <button class="btn sm" data-action="meal-fill">${I.ask}Fill the gaps with ideas</button>
      <button class="btn sm" data-action="meal-shop">${I.plus}Add this week’s ingredients to shopping</button>
    </div>
    <p class="hint">Or type <code>dinner Friday fish and chips</code> or <code>pizza for tea tonight</code> in the box below.</p>`;
}

function renderChores() {
  const s = store.state;
  const t = now();
  const stars = starsThisWeek(t);
  const kids = s.people.filter((p) => items('chore').some((c) => c.who === p.id) || stars[p.id]);
  const max = Math.max(1, ...kids.map((p) => stars[p.id] || 0));
  const board = kids.sort((a, b) => (stars[b.id] || 0) - (stars[a.id] || 0)).map((p, i) => `
    <div class="star-row">${avatar(p.id, 'sm')}<span class="nm">${esc(p.name)}</span>
      <span class="bar-track"><span class="bar-fill" style="--w:${((stars[p.id] || 0) / max) * 100}%;--c:${p.colour}"></span></span>
      <b>${stars[p.id] || 0}${I.star}</b>${i === 0 && stars[p.id] ? '<span class="pill">Leading</span>' : ''}</div>`).join('');
  const byPerson = {};
  for (const c of items('chore')) (byPerson[c.who] ||= []).push(c);
  return `
    <div class="card stars">
      <div class="eyebrow">Stars this week</div>
      ${board ? `${board}
      <p class="hint" style="margin:8px 0 0">Resets every Monday. Agree a prize for the winner.</p>` : '<p class="hint" style="margin:0">No chores yet. Add one, say who does it, and they earn stars each time it’s done.</p>'}
    </div>
    ${s.people.filter((p) => byPerson[p.id]).map((p) => `
      <div class="section"><h2>${esc(p.name)}</h2></div>
      <div class="card list">${byPerson[p.id].map((c) => {
        const done = choreDone(c, t);
        return `<label class="check-row ${done ? 'done' : ''}">
          <input type="checkbox" data-action="chore-toggle" data-id="${c.id}" ${done ? 'checked' : ''}>
          <span class="tx"><b>${esc(c.title)}</b><span>${c.every === 'day' ? 'Every day' : 'Once a week'} · ${c.stars || 1} star${(c.stars || 1) > 1 ? 's' : ''}</span></span>
          <button type="button" class="icon-btn sm" data-action="chore-edit" data-id="${c.id}" aria-label="Edit ${esc(c.title)}">${I.dots}</button>
        </label>`;
      }).join('')}</div>`).join('')}
    <div class="row" style="margin-top:12px">
      <button class="btn sm" data-action="chore-add">${I.plus}Add a chore</button>
      ${items('chore').length > 1 ? `<button class="btn sm" data-action="chore-rotate">${I.rotate}Swap the kids’ jobs round</button>` : ''}
    </div>`;
}

function renderCountdowns() {
  const list = countdowns();
  return `
    <div class="cd-grid">
      ${list.length ? list.map((c) => `
        <div class="card cd ${c.days <= 7 ? 'soon' : ''}">
          <div class="cd-n">${c.days === 0 ? '🎉' : c.days}</div>
          <div class="cd-l">${c.days === 0 ? 'It’s today' : c.days === 1 ? 'day to go' : 'days to go'}</div>
          <b>${esc(c.title)}</b>
          <span>${new Date(c.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</span>
          ${c.auto ? '<small>From the family birthdays</small>' : `<button class="icon-btn sm" data-action="cd-delete" data-id="${c.id}" aria-label="Remove ${esc(c.title)}">×</button>`}
        </div>`).join('') : '<div class="card empty">No countdowns yet. Add a holiday, a party or the end of term.</div>'}
    </div>
    <form class="inline-add stack" data-form="cd-add" autocomplete="off" style="margin-top:14px">
      <input name="title" placeholder="What are you counting down to?" aria-label="Countdown name" required>
      <input name="date" type="date" aria-label="Date" required>
      <button class="btn primary sm" type="submit">${I.plus}Add</button>
    </form>
    <p class="hint">Birthdays from the Family page show up here automatically. You can also type <code>countdown to ski trip 14/2</code>.</p>`;
}

// ---------- Kitchen display ----------
export function renderKitchen() {
  const s = store.state;
  const t = now();
  const d0 = startOfDay(t);
  const todays = eventsFor('all', d0, addDays(d0, 1));
  const tomorrow = eventsFor('all', addDays(d0, 1), addDays(d0, 2)).filter((e) => e.allDay || e.start >= addDays(d0, 1));
  const meal = mealOn(t);
  const shop = items('shop').filter((x) => !x.done);
  const chores = items('chore').filter((c) => !choreDone(c, t) && c.every === 'day');
  const cds = countdowns(t).slice(0, 3);
  const waiting = s.relays.filter((r) => r.status === 'delivered' && !r.self);
  const ev = (e) => `<div class="k-ev ${e.end < t ? 'past' : ''}" style="--c:${e.people.includes('all') ? 'var(--accent)' : store.person(e.people[0])?.colour}">
      <span class="k-t">${e.start < d0 ? timeOn(e, d0).join(' ') : e.allDay ? 'All day' : fmtTime(e.start)}</span><span class="k-x"><b>${esc(e.title)}</b><small>${esc(whoLabel(e))}</small></span></div>`;
  return `
  <div class="kitchen">
    <header class="k-head">
      <div><div class="k-clock" id="kClock">${fmtTime(t)}</div><div class="k-date">${new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      ${weatherCard()}
      <a class="btn sm k-exit" href="#home">Exit</a>
    </header>
    <div class="k-grid">
      <section class="k-card k-today"><h3>Today</h3>${todays.length ? todays.map(ev).join('') : '<p class="k-empty">Nothing on today.</p>'}
        ${tomorrow.length ? `<h4>Tomorrow</h4>${tomorrow.slice(0, 4).map(ev).join('')}` : ''}</section>
      <section class="k-card"><h3>Dinner tonight</h3><p class="k-big">${meal ? esc(meal.title) : 'Not planned yet'}</p>
        <h4>This week</h4>${Array.from({ length: 6 }, (_, i) => addDays(d0, i + 1)).map((d) => `<div class="k-li"><span>${new Date(d).toLocaleDateString('en-GB', { weekday: 'short' })}</span>${esc(mealOn(d)?.title || '–')}</div>`).join('')}</section>
      <section class="k-card"><h3>Shopping <span>${shop.length}</span></h3>${shop.slice(0, 10).map((x) => `<div class="k-li">${esc(x.text)}</div>`).join('') || '<p class="k-empty">Nothing needed.</p>'}${shop.length > 10 ? `<p class="k-empty">and ${shop.length - 10} more</p>` : ''}</section>
      <section class="k-card"><h3>Jobs today</h3>${chores.map((c) => `<div class="k-li">${avatar(c.who, 'sm')}${esc(c.title)}</div>`).join('') || `<p class="k-empty">${items('chore').some((c) => c.every === 'day') ? 'All done. Nice.' : 'No jobs today.'}</p>`}
        ${waiting.length ? `<h4>Messages waiting</h4>${waiting.slice(0, 4).map((r) => `<div class="k-li">${avatar(r.to, 'sm')}for ${esc(nameOf(r.to))} from ${esc(nameOf(r.from))}</div>`).join('')}` : ''}</section>
      <section class="k-card k-cds">${cds.map((c) => `<div class="k-cd"><b>${c.days}</b><span>${c.days === 1 ? 'day' : 'days'} until<br>${esc(c.title)}</span></div>`).join('')}</section>
    </div>
  </div>`;
}

let kTimer = null;
export function startKitchenClock() {
  clearInterval(kTimer);
  kTimer = setInterval(() => {
    const el = $('#kClock');
    if (!el) { clearInterval(kTimer); return; }
    el.textContent = fmtTime(now());
  }, 5000);
}

// ---------- Today screen extras ----------
export function glanceStrip() {
  const t = now();
  const meal = mealOn(t);
  const shop = items('shop').filter((x) => !x.done).length;
  const w = weather();
  const place = weatherPlace();
  const [desc, ic] = w?.current ? wxInfo(w.current.weather_code) : ['', place ? 'cloud' : 'partsun'];
  const cell = (icon, small, big, attrs, tag = 'a') => `<${tag} ${attrs}>${icon}<small>${small}</small><b>${esc(big)}</b></${tag}>`;
  return `<div class="strip">
    ${cell(WX_ICON[ic], w?.current ? esc(desc) : 'Weather', w?.current ? `${Math.round(w.current.temperature_2m)}°` : place ? '…' : 'Add town', `data-action="${place ? 'wx-open' : 'wx-place'}"`, 'button')}
    ${cell(I.meal, 'Dinner', meal ? meal.title : 'Not planned', 'href="#home&meals"')}
    ${cell(I.cart, 'Shopping', shop ? `${shop} to buy` : 'All done', 'href="#home&shopping"')}
  </div>`;
}

function weatherSheet() {
  const w = weather();
  const days = !w?.daily ? '' : w.daily.time.slice(0, 7).map((d, i) => {
    const [desc, ic] = wxInfo(w.daily.weather_code[i]);
    return `<div class="list-item">${WX_ICON[ic]}<span class="tx"><b>${i ? new Date(d).toLocaleDateString('en-GB', { weekday: 'long' }) : 'Today'}</b><span>${esc(desc)}</span></span><b>${Math.round(w.daily.temperature_2m_min[i])}° to ${Math.round(w.daily.temperature_2m_max[i])}°</b></div>`;
  }).join('');
  openSheet(`<h2>${esc(weatherPlace()?.name || 'Weather')}</h2>
    <p class="sub">${w?.current ? `${Math.round(w.current.temperature_2m)}° now, feels like ${Math.round(w.current.apparent_temperature)}°.` : 'The forecast hasn’t arrived yet. It needs a signal.'}</p>
    ${days ? `<div class="card list">${days}</div>` : ''}
    <div class="row end"><button class="btn ghost" data-action="wx-place">Change town</button><button class="btn primary" data-action="close">Done</button></div>`);
}

// ---------- Calendar files (.ics) ----------
export function exportIcs() {
  const s = store.state;
  const file = buildIcs({ name: s.family?.name, events: s.events, who: (e) => (e.people.includes('all') ? '' : whoLabel(e)) });
  const blob = new Blob([file], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'family-os.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Calendar downloaded', 'Open the file to add it to Apple, Google or Outlook calendar.');
}

function parseIcsDate(v, params) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return null;
  const allDay = /VALUE=DATE/.test(params) || !m[4];
  if (allDay) return { ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime(), allDay: true };
  if (m[7]) return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)), allDay: false };
  return { ms: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime(), allDay: false };
}

export function parseIcs(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const out = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const get = (name) => {
      const m = body.match(new RegExp(`^${name}((?:;[^:\\n]*)?):(.*)$`, 'm'));
      return m ? { params: m[1], value: m[2].trim() } : null;
    };
    const sum = get('SUMMARY'); const st = get('DTSTART'); const en = get('DTEND'); const loc = get('LOCATION');
    if (!sum || !st) continue;
    const s = parseIcsDate(st.value, st.params);
    if (!s) continue;
    const e = en ? parseIcsDate(en.value, en.params) : null;
    const unesc = (x) => x.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
    const rrule = get('RRULE')?.value;
    const until = rrule?.match(/UNTIL=(\d{8}(?:T\d{6}Z?)?)/i)?.[1];
    const repeat = rrule ? readRule(rrule, s.ms) : null;
    out.push({
      title: unesc(sum.value).slice(0, 120), start: s.ms, allDay: s.allDay,
      end: e?.ms > s.ms ? e.ms : (s.allDay ? addDays(s.ms, 1) : s.ms + 3600e3), location: loc ? unesc(loc.value) : '',
      repeat, repeatUntil: repeat && until ? parseIcsDate(until, until.length === 8 ? 'VALUE=DATE' : '').ms : null,
      skips: [...body.matchAll(/^EXDATE[^:\n]*:(.*)$/gm)].flatMap((m) => m[1].trim().split(',')).map((v) => parseIcsDate(v, '')?.ms).filter(Boolean).map(ymd),
      // Repeats in a pattern we can't show, so only the first one comes in.
      partial: !!rrule && !repeat,
    });
  }
  return out;
}

function icsSheet() {
  openSheet(`
    <h2>Add events from a calendar file</h2>
    <p class="sub">Schools, clubs and workplaces sometimes send their dates as a file ending in .ics. Choose it here and say who it’s for.</p>
    <form data-form="ics-import">
      <div class="field"><label for="icsFile">Calendar file (.ics)</label><input id="icsFile" name="file" type="file" accept=".ics,text/calendar" required></div>
      <div class="field"><label for="icsWho">Who is it for?</label>
        <select id="icsWho" name="who"><option value="all">Everyone</option>${store.state.people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <label class="check"><input type="checkbox" name="future" checked> Only things from today onwards</label>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Add events</button></div>
    </form>`);
}

// ---------- Sheets ----------
function mealSheet(dayMs) {
  const m = mealOn(dayMs);
  const label = new Date(dayMs).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  openSheet(`
    <h2>Dinner, ${esc(label)}</h2>
    <form data-form="meal" data-day="${dayMs}">
      <div class="field"><label for="mealTitle">What’s for dinner?</label><input id="mealTitle" name="title" value="${esc(m?.title || '')}" placeholder="e.g. Chicken curry" list="mealIdeas"></div>
      <datalist id="mealIdeas">${MEAL_IDEAS.map(([n]) => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="field"><label for="mealIng">Ingredients (separate with commas)</label><textarea id="mealIng" name="ingredients" rows="3" placeholder="Leave empty to fill in from ideas">${esc((m?.ingredients || []).join(', '))}</textarea></div>
      <div class="row end">
        ${m ? '<button type="button" class="btn danger" data-action="meal-clear">Clear</button>' : ''}
        ${m?.ingredients?.length ? `<button type="button" class="btn" data-action="meal-to-shop" data-id="${m.id}">${I.cart}Add to shopping</button>` : ''}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
}

function choreSheet(id) {
  const c = id ? items('chore').find((x) => x.id === id) : null;
  openSheet(`
    <h2>${c ? 'Edit chore' : 'Add a chore'}</h2>
    <form data-form="chore" data-id="${c?.id || ''}">
      <div class="field"><label for="chTitle">Job</label><input id="chTitle" name="title" value="${esc(c?.title || '')}" placeholder="e.g. Feed the cat" required></div>
      <div class="field"><label for="chWho">Whose job?</label><select id="chWho" name="who">${store.state.people.map((p) => `<option value="${esc(p.id)}" ${c?.who === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="chEvery">How often?</label><select id="chEvery" name="every"><option value="day" ${c?.every === 'day' ? 'selected' : ''}>Every day</option><option value="week" ${c?.every !== 'day' ? 'selected' : ''}>Once a week</option></select></div>
      <div class="field"><label for="chStars">Stars when done</label><input id="chStars" name="stars" type="number" min="1" max="5" value="${c?.stars || 1}"></div>
      <div class="row end">
        ${c ? `<button type="button" class="btn danger" data-action="chore-delete" data-id="${c.id}">Delete</button>` : ''}
        <button type="button" class="btn ghost" data-action="close">Cancel</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
}

function placeSheet() {
  const p = store.state.prefs.weatherPlace;
  openSheet(`
    <h2>Weather</h2>
    <p class="sub">Family OS checks the forecast for your town each morning and mentions rain, ice or sun in the rundown. It uses Open-Meteo, which is free and needs no account.</p>
    <form data-form="wx-place">
      <div class="field"><label for="wxName">Town or city</label><input id="wxName" name="place" value="${esc(p?.name || '')}" placeholder="e.g. Exeter" required></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>`);
}

// ---------- Clicks and forms ----------
// Returns true if it handled the action.
export function homeClick(a, el, id, ui) {
  const s = store.state;
  const find = () => s.items.find((x) => x.id === id);
  switch (a) {
    case 'home-tab': ui.homeTab = id; history.replaceState(null, '', `#home&${id}`); rerender(); return true;
    case 'shop-toggle': { const x = find(); if (x) { x.done = !x.done; learn((t) => (x.done ? bought : notBought)(t, x.text, now())); save(); } return true; }
    case 'usual-add': { const x = low().find((y) => y.key === id); if (x) { addShopping([x.text]); save(); } return true; }
    case 'usual-all': { snapshot(); const added = addShopping(low().map((x) => x.text)); save(); toast(`Added ${added.length} to the list`, added.join(', '), { undo: true }); return true; }
    case 'shop-delete': snapshot(); s.items = s.items.filter((x) => x.id !== id); save(); toast('Removed', '', { undo: true }); return true;
    case 'shop-clear': snapshot(); s.items = s.items.filter((x) => !(x.kind === 'shop' && x.done)); save(); toast('Cleared the ticked things', '', { undo: true }); return true;
    case 'shop-share': {
      const open = items('shop').filter((x) => !x.done);
      const text = `Shopping list (${open.length}):\n${open.map((x) => `• ${x.text}`).join('\n')}`;
      if (navigator.share) navigator.share({ title: 'Shopping list', text }).catch(() => {});
      else navigator.clipboard?.writeText(text).then(() => toast('List copied', 'Paste it into a message.'), () => toast('Couldn’t copy'));
      return true;
    }
    case 'meal-week': {
      const n = +el.dataset.n;
      ui.mealWeek = n === 0 ? mondayOf(now()) : addDays(ui.mealWeek ?? mondayOf(now()), n * 7);
      rerender(); return true;
    }
    case 'meal-open': mealSheet(+el.dataset.day); return true;
    case 'meal-clear': {
      const day = +el.closest('form').dataset.day;
      snapshot(); setMeal(day, ''); forceCloseSheet(); save(); toast('Cleared', '', { undo: true }); return true;
    }
    case 'meal-to-shop': {
      const m = find();
      const added = addShopping(m?.ingredients || []);
      forceCloseSheet(); save();
      toast(added.length ? `Added ${added.length} to shopping` : 'Already on the list', added.join(', '));
      return true;
    }
    case 'meal-fill': {
      snapshot();
      const ws = ui.mealWeek ?? mondayOf(now());
      const used = new Set(items('meal').map((m) => m.title));
      const ideas = MEAL_IDEAS.filter(([n]) => !used.has(n)).sort(() => Math.random() - 0.5);
      let n = 0;
      for (let i = 0; i < 7; i++) {
        const d = addDays(ws, i);
        if (d < startOfDay(now()) || mealOn(d) || !ideas.length) continue;
        const [title, ing] = ideas.shift();
        setMeal(d, title, ing.split(/\s*,\s*/));
        n++;
      }
      save();
      toast(n ? `Planned ${n} dinner${n > 1 ? 's' : ''}` : 'Nothing to fill', n ? 'Tap any day to change it.' : 'Every day left this week has a plan.', { undo: !!n });
      return true;
    }
    case 'meal-shop': {
      const ws = ui.mealWeek ?? mondayOf(now());
      const all = [];
      for (let i = 0; i < 7; i++) { const d = addDays(ws, i); if (d >= startOfDay(now())) all.push(...(mealOn(d)?.ingredients || [])); }
      snapshot();
      const added = addShopping(all);
      save();
      toast(added.length ? `Added ${added.length} ingredients to shopping` : 'Everything’s already on the list', added.slice(0, 6).join(', '), { undo: !!added.length });
      return true;
    }
    case 'chore-toggle': {
      const c = find();
      if (!c) return true;
      const today = ymd(now());
      if (choreDone(c)) {
        const ws = c.every === 'day' ? today : ymd(mondayOf(now()));
        c.log = c.log.filter((l) => l.date < ws);
        save();
      } else {
        tickChore(c);
        save();
        toast(`${c.stars || 1} star${(c.stars || 1) > 1 ? 's' : ''} for ${nameOf(c.who)}`, `${c.title}: done.`);
      }
      return true;
    }
    case 'chore-add': choreSheet(null); return true;
    case 'chore-edit': el.closest('label')?.querySelector('input')?.blur(); choreSheet(id); return true;
    case 'chore-delete': snapshot(); s.items = s.items.filter((x) => x.id !== id); forceCloseSheet(); save(); toast('Chore removed', '', { undo: true }); return true;
    case 'chore-rotate': {
      const chores = items('chore');
      const pool = [...new Set(chores.map((c) => c.who))].filter((p) => store.person(p)?.role === 'child');
      if (pool.length < 2) { toast('Need two or more children with chores to swap'); return true; }
      snapshot();
      for (const c of chores) {
        const i = pool.indexOf(c.who);
        if (i >= 0) c.who = pool[(i + 1) % pool.length];
      }
      save();
      toast('Jobs swapped round', pool.map((p) => nameOf(p)).join(' → '), { undo: true });
      return true;
    }
    case 'cd-delete': snapshot(); s.items = s.items.filter((x) => x.id !== id); save(); toast('Removed', '', { undo: true }); return true;
    case 'wx-place': placeSheet(); return true;
    case 'wx-open': weatherSheet(); return true;
    case 'ics-export': exportIcs(); return true;
    case 'ics-import': icsSheet(); return true;
    default: return false;
  }
}

export function homeSubmit(form, kind) {
  const s = store.state;
  if (kind === 'shop-add') {
    const text = form.text.value.trim();
    if (!text) return true;
    snapshot();
    const added = addShopping(splitList(text));
    form.text.value = '';
    save();
    setTimeout(() => $('.inline-add input')?.focus(), 0);
    if (!added.length) toast('Already on the list');
    return true;
  }
  if (kind === 'meal') {
    const day = +form.dataset.day;
    const title = form.title.value.trim();
    let ing = form.ingredients.value.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
    if (!ing.length) {
      const idea = MEAL_IDEAS.find(([n]) => n.toLowerCase() === title.toLowerCase());
      if (idea) ing = idea[1].split(/\s*,\s*/);
    }
    // A new dinner shouldn't keep the last one's ingredients.
    const old = mealOn(day);
    const same = old && !touched(form, 'title');
    snapshot();
    setMeal(day, same ? old.title : title, touched(form, 'ingredients') || !old?.ingredients?.length ? ing : same ? old.ingredients : undefined);
    forceCloseSheet(); save();
    return true;
  }
  if (kind === 'chore') {
    const title = form.title.value.trim();
    if (!title) return true;
    snapshot();
    const data = { title: capital(title), who: form.who.value, every: form.every.value, stars: Math.max(1, Math.min(5, +form.stars.value || 1)) };
    const c = form.dataset.id && s.items.find((x) => x.id === form.dataset.id);
    if (c) Object.assign(c, onlyTouched(form, data)); else s.items.push({ id: uid(), kind: 'chore', log: [], ...data });
    forceCloseSheet(); save(); toast('Saved', '', { undo: true });
    return true;
  }
  if (kind === 'cd-add') {
    const date = fromYmd(form.date.value);
    if (!form.title.value.trim() || isNaN(date)) return true;
    snapshot();
    s.items.push({ id: uid(), kind: 'countdown', title: capital(form.title.value.trim()).slice(0, 60), date });
    save();
    return true;
  }
  if (kind === 'wx-place') {
    const name = form.place.value.trim();
    findPlace(name).then((p) => {
      s.prefs.weatherPlace = p;
      wx = null;
      localStorage.removeItem(WX_KEY);
      store.save(); forceCloseSheet(); rerender();
      toast(`Weather set to ${p.name}`, p.region);
    }).catch((e) => toast('Couldn’t find that place', e.message));
    return true;
  }
  if (kind === 'ics-import') {
    const file = form.file.files[0];
    if (!file) return true;
    file.text().then((text) => {
      let list = parseIcs(text);
      if (form.future.checked) list = list.filter((e) => e.end >= startOfDay(now()) || (e.repeat && (e.repeatUntil ?? Infinity) >= now()));
      if (!list.length) { toast('No events found in that file'); return; }
      snapshot();
      const have = new Set(s.events.map((e) => `${e.title.toLowerCase()}|${e.start}`));
      let n = 0;
      const odd = list.filter((e) => e.partial).length;
      for (const { partial, ...e } of list.slice(0, 500)) {
        if (have.has(`${e.title.toLowerCase()}|${e.start}`)) continue;
        s.events.push({ id: uid(), ...e, people: [form.who.value], source: 'import', createdBy: s.meId });
        n++;
      }
      forceCloseSheet(); save();
      toast(`Added ${n} event${n === 1 ? '' : 's'}`, odd ? `${odd} repeat in an unusual pattern, so only the first date was added.` : n < list.length ? `${list.length - n} skipped (already there, or over 500).` : '', { undo: true });
    }).catch((e) => toast('Couldn’t read that file', e.message));
    return true;
  }
  return false;
}
