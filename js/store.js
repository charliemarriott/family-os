// Family OS: the family's data while the app is open.
//
// `store.state` holds everything the screens show. Changes are written with
// store.save(), which hands them to the backend: either this device only
// (demo mode) or the shared online database, see js/backend/.

import { startOfDay } from './parser.js';

const HOUR = 3600e3;
const deviceKey = (demo) => (demo ? 'familyos.device.v2' : 'familyos.device.online');

export const PERSON_COLOURS = ['#C8553D', '#3D6FA8', '#7A5BA6', '#C9921A', '#2E8B7A', '#B84A7E', '#5C7A2E', '#8A6A4F'];

export function uid() {
  if (crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
}

// Good times to bring things up, in minutes from midnight.
export const DEFAULT_GOOD_TIMES = [
  [7 * 60 + 30, 8 * 60 + 15],
  [12 * 60 + 30, 13 * 60 + 30],
  [19 * 60 + 30, 21 * 60 + 30],
];

export const DEFAULT_PREFS = {
  rundownHour: 7,
  theme: 'system', // system | light | dark
  readAloud: true,
  aiRundown: false,
  aiModel: '', // empty means the server's default
  composerAI: true, // send questions in the box to the assistant
  pushRundown: true,
  pushMessages: true,
  pushEvents: true,
  pushWeek: true,
  pushTomorrow: true,
};

// The demo family: Mum, Dad, and Charlie (oldest), Harry and Monty (youngest).
// Everything here is made up, and placed around "today" so it looks alive.
export function demoPeople() {
  return [
    { id: 'mum', name: 'Mum', role: 'parent', aliases: [], colour: PERSON_COLOURS[0], goodTimes: [[9 * 60 + 30, 10 * 60 + 30], [13 * 60, 14 * 60], [20 * 60, 21 * 60 + 30]] },
    { id: 'dad', name: 'Dad', role: 'parent', aliases: [], colour: PERSON_COLOURS[1], goodTimes: [[7 * 60, 7 * 60 + 45], [18 * 60 + 30, 21 * 60]] },
    { id: 'charlie', name: 'Charlie', role: 'child', aliases: ['charles'], colour: PERSON_COLOURS[2], goodTimes: DEFAULT_GOOD_TIMES, note: 'Oldest. At university.', independent: true },
    { id: 'harry', name: 'Harry', role: 'child', aliases: [], colour: PERSON_COLOURS[3], goodTimes: [[7 * 60 + 15, 8 * 60], [16 * 60, 17 * 60], [19 * 60, 21 * 60]], note: 'Middle.' },
    { id: 'monty', name: 'Monty', role: 'child', aliases: ['mont'], colour: PERSON_COLOURS[4], goodTimes: [[7 * 60 + 15, 8 * 60], [15 * 60 + 45, 17 * 60], [18 * 60 + 30, 19 * 60 + 30]], note: 'Youngest.' },
  ];
}

export function demoData(now) {
  const d0 = startOfDay(now);
  const at = (dayOffset, h, m = 0) => {
    const d = new Date(d0);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  };
  const wd = new Date(now).getDay();
  const nextThu = (4 - wd + 7) % 7 || 7;
  const nextSun = (7 - wd) % 7 || 7;
  const nextWed = (3 - wd + 7) % 7 || 7;
  const nextSat = (6 - wd + 7) % 7 || 7;

  const ev = (title, people, start, hours, extra = {}) => ({
    id: uid(), title, people, start, end: start + hours * HOUR, allDay: false, source: 'demo', createdBy: 'mum', ...extra,
  });
  const allDay = (title, people, dayOffset, extra = {}) => ({
    id: uid(), title, people, start: at(dayOffset, 0), end: at(dayOffset + 1, 0), allDay: true, source: 'demo', createdBy: 'mum', ...extra,
  });

  const events = [
    ev('School run', ['mum', 'harry', 'monty'], at(0, 8, 15), 0.5),
    ev('Pilates', ['mum'], at(0, 18, 30), 1),
    ev('Swimming lesson', ['monty'], at(0, 16, 30), 0.75, { location: 'Leisure centre' }),
    ev('Football training', ['harry'], at(1, 16, 30), 1.5, { createdBy: 'harry', source: 'text' }),
    allDay('Bin day', ['all'], 1),
    ev('Car service', ['dad'], at(2, 8, 30), 2, { createdBy: 'dad', source: 'email' }),
    ev('House viewing', ['mum', 'dad'], at(2, 11, 0), 1),
    ev('Nativity play', ['monty', 'mum', 'dad'], at(nextWed, 14, 0), 1.5, { source: 'email', location: 'School hall' }),
    ev('Dentist', ['harry'], at(nextThu, 15, 0), 1, { source: 'email' }),
    ev("Charlie's train home", ['charlie'], at(4, 17, 45), 2, { createdBy: 'charlie', source: 'text' }),
    ev("Monty's friend's party", ['monty'], at(nextSat, 11, 0), 2, { createdBy: 'dad' }),
    ev('Sunday lunch at Gran’s', ['all'], at(nextSun, 13, 0), 3),
    ev('Parents’ evening', ['mum', 'dad', 'harry'], at(8, 18, 0), 1.5, { source: 'email' }),
  ];

  const relay = (o) => ({
    id: uid(), notBefore: null, deliverAt: null, deliveredAt: null, status: 'queued', reply: null, repliedAt: null,
    chases: 0, lastNudgedAt: null, urgent: false, self: false, ...o,
  });
  const relays = [
    relay({ from: 'charlie', to: 'mum', kind: 'ask', text: 'about my black tie for the ball', created: now - 2 * HOUR }),
    relay({ from: 'mum', to: 'harry', kind: 'remind', text: 'to take the bins out tonight', created: at(-1, 10, 0), deliverAt: at(-1, 19, 0), deliveredAt: at(-1, 19, 0), status: 'delivered', chases: 1, lastNudgedAt: at(-1, 19, 0) }),
    relay({ from: 'harry', to: 'mum', kind: 'ask', text: 'if I can go to Sam’s on Saturday', created: at(-1, 16, 20), deliverAt: at(-1, 20, 0), deliveredAt: at(-1, 20, 0), status: 'done', reply: 'Yes, back by 10 please', repliedAt: at(-1, 20, 10), lastNudgedAt: at(-1, 20, 0) }),
    relay({ from: 'dad', to: 'charlie', kind: 'tell', text: 'that your railcard renewal came through', created: at(-1, 9, 0), deliverAt: at(-1, 12, 30), deliveredAt: at(-1, 12, 30), status: 'delivered', lastNudgedAt: at(-1, 12, 30) }),
    relay({ from: 'mum', to: 'monty', kind: 'remind', text: 'to pack your swimming kit', created: at(0, 7, 0), deliverAt: at(0, 7, 30), deliveredAt: at(0, 7, 30), status: 'delivered', lastNudgedAt: at(0, 7, 30) }),
  ];

  const memories = [
    { id: uid(), about: 'monty', text: 'Monty’s swimming kit lives in the blue bag by the back door.', private: false, ownerPerson: 'mum', source: 'user', created: at(-6, 9, 0) },
    { id: uid(), about: 'harry', text: 'Harry has football training every Tuesday after school.', private: false, ownerPerson: 'harry', source: 'user', created: at(-10, 18, 0) },
    { id: uid(), about: 'all', text: 'Sunday lunch is usually at Gran’s once a month.', private: false, ownerPerson: 'dad', source: 'user', created: at(-20, 12, 0) },
    { id: uid(), about: 'charlie', text: 'Charlie’s term ends mid-December; exams in January.', private: false, ownerPerson: 'charlie', source: 'user', created: at(-3, 20, 0) },
  ];

  return { people: demoPeople(), events, relays, memories, items: demoItems(now) };
}

// Shopping, meals, chores and countdowns for the demo family. All made up.
export function demoItems(now) {
  const d0 = startOfDay(now);
  const day = (n) => { const d = new Date(d0); d.setDate(d.getDate() + n); return d; };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const shop = (text, cat, addedBy, done = false) => ({ id: uid(), kind: 'shop', text, cat, done, addedBy, created: now - Math.random() * 2 * DAY_MS });
  const meal = (n, title, ingredients = [], by = 'mum') => ({ id: uid(), kind: 'meal', date: ymd(day(n)), title, ingredients, by });
  const chore = (title, who, every, stars, doneDaysAgo = []) => ({
    id: uid(), kind: 'chore', title, who, every, stars,
    log: doneDaysAgo.map((n) => ({ date: ymd(day(-n)), by: who })),
  });
  const yr = new Date(now).getFullYear();
  let xmas = new Date(yr, 11, 25).getTime();
  if (xmas < d0) xmas = new Date(yr + 1, 11, 25).getTime();
  return [
    shop('Milk', 'Fridge', 'mum'), shop('Eggs', 'Fridge', 'dad'), shop('Sourdough loaf', 'Bakery', 'mum'),
    shop('Bananas', 'Fruit & veg', 'monty'), shop('Bin bags', 'Household', 'mum'), shop('Toothpaste', 'Health', 'harry'),
    shop('Pasta', 'Cupboard', 'dad', true), shop('Wrapping paper', 'Household', 'charlie'),
    meal(0, 'Spaghetti bolognese', ['Mince', 'Spaghetti', 'Chopped tomatoes', 'Onion', 'Parmesan']),
    meal(1, 'Fajitas', ['Chicken', 'Peppers', 'Wraps', 'Sour cream'], 'dad'),
    meal(2, 'Fish pie', ['Fish pie mix', 'Potatoes', 'Peas']),
    meal(4, 'Takeaway night', [], 'harry'),
    meal(5, 'Roast chicken', ['Chicken', 'Potatoes', 'Carrots', 'Gravy granules'], 'dad'),
    chore('Take the bins out', 'harry', 'week', 3, [6]),
    chore('Empty the dishwasher', 'monty', 'day', 1, [1, 2, 3]),
    chore('Lay the table', 'monty', 'day', 1, [0, 1]),
    chore('Hoover the stairs', 'harry', 'week', 2, []),
    chore('Water the plants', 'dad', 'week', 1, [2]),
    chore('Tidy your room', 'charlie', 'week', 2, []),
    { id: 'usuals', kind: 'usuals', things: Object.fromEntries([['Bread', 4, 9], ['Cheddar', 9, 5], ['Apples', 7, 6], ['Washing tablets', 24, 3]].map(([text, gap, n]) => [text.toLowerCase().replace(/s$/, ''), { text, n, gap, last: now - gap * DAY_MS, was: null }])) },
    { id: uid(), kind: 'kit', title: 'Swimming kit', who: 'monty', days: [day(1).getDay()], holidays: true },
    { id: uid(), kind: 'kit', title: 'PE kit', who: 'harry', days: [1, 4], holidays: false },
    { id: uid(), kind: 'kit', title: 'Library book', who: 'monty', days: [3], holidays: false },
    { id: uid(), kind: 'gift', title: 'Head torch', for: 'dad', by: 'charlie', bought: false, at: now },
    { id: uid(), kind: 'gift', title: 'Football boots', for: 'harry', by: 'mum', bought: true, boughtBy: 'dad', at: now },
    { id: uid(), kind: 'renewal', title: 'Car MOT', who: 'dad', date: ymd(day(19)), months: 12, ahead: 28 },
    { id: uid(), kind: 'renewal', title: 'Harry’s passport', who: 'mum', date: ymd(day(75)), months: 0, ahead: 90 },
    { id: uid(), kind: 'countdown', title: 'Christmas', date: xmas },
    { id: uid(), kind: 'countdown', title: 'Half-term break', date: day(54).getTime() },
    { id: uid(), kind: 'countdown', title: 'Summer holiday', date: day(200).getTime() },
  ];
}

const DAY_MS = 864e5;

// Settings that only belong to this browser (not synced).
function loadDevice(demo) {
  try { return JSON.parse(localStorage.getItem(deviceKey(demo))) || {}; } catch { return {}; }
}

export const store = {
  // { family, people, events, relays, memories, chat, meId, user, prefs, device, mode }
  state: null,
  backend: null,
  listeners: new Set(),

  init(backend) {
    this.backend = backend;
  },

  // Called after sign in with what the backend loaded.
  setLoaded(loaded) {
    const device = { clockOffset: 0, notifiedIds: [], viewAs: null, ...loadDevice(this.backend?.isDemo) };
    // The pretend clock and "view as" are for the demo only.
    if (!this.backend?.isDemo) { device.clockOffset = 0; device.viewAs = null; }
    this.state = {
      family: loaded.family,
      people: loaded.people || [],
      events: loaded.events || [],
      relays: loaded.relays || [],
      memories: loaded.memories || [],
      items: loaded.items || [],
      chat: loaded.chat || [],
      user: loaded.user,
      myPersonId: loaded.personId || null,
      prefs: { ...DEFAULT_PREFS, ...(loaded.prefs || {}) },
      device,
      // Old screens use settings.* for the pretend clock and notifications.
      settings: device,
    };
    // Demo mode lets you look at the app as someone else in the family.
    const viewAs = this.backend?.isDemo && device.viewAs && this.person(device.viewAs) ? device.viewAs : null;
    this.state.meId = viewAs || this.state.myPersonId;
  },

  clear() {
    this.state = null;
  },

  save() {
    if (!this.state) return;
    try { localStorage.setItem(deviceKey(this.backend?.isDemo), JSON.stringify(this.state.device)); } catch { /* full */ }
    this.backend?.save(this.state);
  },

  // Replace shared data after someone else changed it.
  applyRemote(loaded) {
    if (!this.state) return;
    for (const k of ['family', 'people', 'events', 'relays', 'memories', 'items']) {
      if (loaded[k]) this.state[k] = loaded[k];
    }
    this.listeners.forEach((fn) => fn());
  },

  onChange(fn) {
    this.listeners.add(fn);
  },

  person(id) {
    return this.state?.people.find((p) => p.id === id);
  },

  // Undo support: a copy of the shared data, restored with restore().
  snapshot() {
    const { people, events, relays, memories, items, chat } = this.state;
    return JSON.stringify({ people, events, relays, memories, items, chat });
  },

  restore(snap) {
    Object.assign(this.state, JSON.parse(snap));
    this.save();
  },
};
