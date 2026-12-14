// Family OS: where the family's data lives.
//
// In this prototype everything is saved in the browser on this one device
// (localStorage). Nothing is sent anywhere. Sharing between everyone's phones
// needs a small online database, which is the next step after the prototype.

import { startOfDay } from './parser.js';

const KEY = 'familyos.v1';
const HOUR = 3600e3;

export const PERSON_COLOURS = ['#C8553D', '#3D6FA8', '#7A5BA6', '#C9921A', '#2E8B7A', '#B84A7E', '#5C7A2E', '#8A6A4F'];

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// Good times to bring things up, in minutes from midnight.
const DEFAULT_GOOD_TIMES = [
  [7 * 60 + 30, 8 * 60 + 15],
  [12 * 60 + 30, 13 * 60 + 30],
  [19 * 60 + 30, 21 * 60 + 30],
];

// Demo family and demo week. All made up, and always placed around "today"
// so the prototype looks alive whenever it is opened.
export function demoState(now) {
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

  const people = [
    { id: 'mum', name: 'Mum', role: 'parent', aliases: [], colour: PERSON_COLOURS[0], goodTimes: [[9 * 60 + 30, 10 * 60 + 30], [13 * 60, 14 * 60], [20 * 60, 21 * 60 + 30]] },
    { id: 'dad', name: 'Dad', role: 'parent', aliases: [], colour: PERSON_COLOURS[1], goodTimes: [[7 * 60, 7 * 60 + 45], [18 * 60 + 30, 21 * 60]] },
    { id: 'charlie', name: 'Charlie', role: 'child', aliases: ['charles'], colour: PERSON_COLOURS[2], goodTimes: DEFAULT_GOOD_TIMES },
    { id: 'harry', name: 'Harry', role: 'child', aliases: [], colour: PERSON_COLOURS[3], goodTimes: [[7 * 60 + 15, 8 * 60], [16 * 60, 17 * 60], [19 * 60, 21 * 60]] },
  ];

  const ev = (title, people, start, hours, extra = {}) => ({
    id: uid(), title, people, start, end: start + hours * HOUR, allDay: false, source: 'demo', createdBy: 'mum', ...extra,
  });
  const allDay = (title, people, dayOffset, extra = {}) => ({
    id: uid(), title, people, start: at(dayOffset, 0), end: at(dayOffset + 1, 0), allDay: true, source: 'demo', createdBy: 'mum', ...extra,
  });

  const events = [
    ev('School run', ['mum', 'harry'], at(0, 8, 15), 0.5),
    ev('Pilates', ['mum'], at(0, 18, 30), 1),
    ev('Football training', ['harry'], at(1, 16, 30), 1.5, { createdBy: 'harry', source: 'text' }),
    allDay('Bin day', ['all'], 1),
    ev('Car service', ['dad'], at(2, 8, 30), 2, { createdBy: 'dad', source: 'email' }),
    ev('House viewing', ['mum', 'dad'], at(2, 11, 0), 1),
    ev('Dentist', ['harry'], at(nextThu, 15, 0), 1, { source: 'email' }),
    ev("Charlie's train home", ['charlie'], at(4, 17, 45), 2, { createdBy: 'charlie', source: 'text' }),
    ev('Sunday lunch at Gran’s', ['all'], at(nextSun, 13, 0), 3),
    ev('Parents’ evening', ['mum', 'dad', 'harry'], at(8, 18, 0), 1.5, { source: 'email' }),
  ];

  const relays = [
    {
      id: uid(), from: 'charlie', to: 'mum', kind: 'ask', text: 'about my black tie for the ball',
      created: now - 2 * HOUR, notBefore: null, deliverAt: null, deliveredAt: null, status: 'queued',
      reply: null, chases: 0, lastNudgedAt: null,
    },
    {
      id: uid(), from: 'mum', to: 'harry', kind: 'remind', text: 'to take the bins out tonight',
      created: at(-1, 10, 0), notBefore: null, deliverAt: at(-1, 19, 0), deliveredAt: at(-1, 19, 0), status: 'delivered',
      reply: null, chases: 1, lastNudgedAt: at(-1, 19, 0),
    },
    {
      id: uid(), from: 'harry', to: 'mum', kind: 'ask', text: 'if I can go to Sam’s on Saturday',
      created: at(-1, 16, 20), notBefore: null, deliverAt: at(-1, 20, 0), deliveredAt: at(-1, 20, 0), status: 'done',
      reply: 'Yes, back by 10 please', repliedAt: at(-1, 20, 10), chases: 0, lastNudgedAt: at(-1, 20, 0),
    },
    {
      id: uid(), from: 'dad', to: 'charlie', kind: 'tell', text: 'that your railcard renewal came through',
      created: at(-1, 9, 0), notBefore: null, deliverAt: at(-1, 12, 30), deliveredAt: at(-1, 12, 30), status: 'delivered',
      reply: null, chases: 0, lastNudgedAt: at(-1, 12, 30),
    },
  ];

  return {
    version: 1,
    meId: null,
    people,
    events,
    relays,
    settings: { clockOffset: 0, notifiedIds: [], rundownHour: 7 },
  };
}

export const store = {
  state: null,

  load(now) {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        this.state = JSON.parse(raw);
        return this.state;
      }
    } catch (e) {
      console.warn('Could not read saved data, starting fresh', e);
    }
    this.state = demoState(now);
    this.save();
    return this.state;
  },

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch (e) {
      console.warn('Could not save', e);
    }
  },

  reset(now) {
    const meId = this.state?.meId ?? null;
    this.state = demoState(now);
    this.state.meId = meId;
    this.save();
  },

  person(id) {
    return this.state.people.find((p) => p.id === id);
  },
};
