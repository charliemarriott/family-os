// Family OS: the "understand what someone typed" part.
//
// In version one this is a set of plain rules, not a paid AI model. It turns
// short texts like "Harry dentist Thursday 3pm" or "ask mum about my black tie"
// into calendar events, relayed messages and reminders. Later it can be swapped
// for a real AI model without changing the rest of the app: everything else only
// calls interpret() and parseEmail().

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WORD_NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const HOUR = 3600e3;
const DAY = 24 * HOUR;

export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addDays(ms, n) {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

// A time on the clock that day. Adding minutes to midnight would be an hour out
// on the two Sundays a year when the clocks change.
export function atMinutes(day, minutes) {
  const d = new Date(day);
  d.setHours(0, minutes, 0, 0);
  return d.getTime();
}

function dayIndex(word) {
  const w = word.toLowerCase().slice(0, 3);
  return DAY_NAMES.findIndex((d) => d.startsWith(w));
}

function monthIndex(word) {
  return MONTHS.indexOf(word.toLowerCase().slice(0, 3));
}

// Pulls the date and time out of a piece of text.
// Returns { date (ms at midnight) | null, minutes (from midnight) | null,
//           endMinutes | null, rest (the text with the date words removed) }.
export function extractWhen(text, now) {
  let t = ` ${text} `;
  let date = null;
  let minutes = null;
  let endMinutes = null;
  const today = startOfDay(now);

  const cut = (re, fn) => {
    const m = t.match(re);
    if (!m) return false;
    const ok = fn(m);
    if (ok === false) return false;
    t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length);
    return true;
  };

  const futureDate = (y, mo, d) => {
    let ms = new Date(y, mo, d).getTime();
    if (ms < today) ms = new Date(y + 1, mo, d).getTime();
    return ms;
  };

  // ---- Times first, so "3.30" is not mistaken for a date ----
  const toMin = (h, m, ap) => {
    h = +h; m = +(m || 0);
    if (ap) {
      ap = ap.toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
    }
    return h * 60 + m;
  };

  // Ranges: "3-4pm", "2:30 to 4pm", "10am-12"
  cut(/\b(?:from\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until|till)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i, (m) => {
    const endAp = m[6];
    const startAp = m[3] || (+m[1] > +m[4] && endAp.toLowerCase() === 'pm' ? 'am' : endAp);
    minutes = toMin(m[1], m[2], startAp);
    endMinutes = toMin(m[4], m[5], endAp);
  }) ||
  cut(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i, (m) => { minutes = toMin(m[1], m[2], m[3]); }) ||
  cut(/\b(?:at\s+)?([01]?\d|2[0-3])[:.](\d{2})\b/i, (m) => { minutes = toMin(m[1], m[2]); }) ||
  cut(/\bat\s+(\d{1,2})\b(?!\s*(?:st|nd|rd|th|\/))/i, (m) => {
    let h = +m[1];
    if (h > 23) return false;
    if (h >= 1 && h <= 7) h += 12; // "at 3" almost always means the afternoon
    minutes = h * 60;
  }) ||
  cut(/\b(?:at\s+)?(noon|midday|lunchtime|lunch time)\b/i, () => { minutes = 12 * 60; }) ||
  cut(/\bafter school\b/i, () => { minutes = 15 * 60 + 30; }) ||
  cut(/\b(?:in the\s+)?morning\b/i, () => { minutes = 9 * 60; }) ||
  cut(/\b(?:in the\s+)?afternoon\b/i, () => { minutes = 14 * 60; }) ||
  cut(/\b(?:this\s+|in the\s+)?evening\b/i, () => { minutes = 18 * 60; });

  // ---- Dates ----
  cut(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, (m) => {
    const d = +m[1], mo = +m[2] - 1;
    if (mo > 11 || d > 31) return false;
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      date = new Date(y, mo, d).getTime();
    } else {
      date = futureDate(new Date(now).getFullYear(), mo, d);
    }
  }) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MON_RE}(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => {
    const d = +m[2], mo = monthIndex(m[3]);
    date = m[4] ? new Date(+m[4], mo, d).getTime() : futureDate(new Date(now).getFullYear(), mo, d);
  }) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => {
    const d = +m[3], mo = monthIndex(m[2]);
    date = m[4] ? new Date(+m[4], mo, d).getTime() : futureDate(new Date(now).getFullYear(), mo, d);
  }) ||
  cut(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b|\b(\d{1,2})(?:st|nd|rd|th)\b/i, (m) => {
    const d = +(m[1] || m[2]);
    if (d < 1 || d > 31) return false;
    const n = new Date(now);
    let ms = new Date(n.getFullYear(), n.getMonth(), d).getTime();
    if (ms < today) ms = new Date(n.getFullYear(), n.getMonth() + 1, d).getTime();
    date = ms;
  }) ||
  cut(/\b(?:on\s+)?(christmas eve|christmas day|boxing day|new year['’]?s eve|new year['’]?s day)\b/i, (m) => {
    const [mo, d] = { 'christmas eve': [11, 24], 'christmas day': [11, 25], 'boxing day': [11, 26], 'new years eve': [11, 31], 'new years day': [0, 1] }[m[1].toLowerCase().replace(/['’]/, '')];
    date = futureDate(new Date(now).getFullYear(), mo, d);
  }) ||
  cut(/\bday after tomorrow\b/i, () => { date = addDays(today, 2); }) ||
  cut(/\b(?:tomorrow|tmrw|tmw|tomoz)\b/i, () => { date = addDays(today, 1); }) ||
  cut(/\btonight\b/i, () => { date = today; if (minutes === null) minutes = 19 * 60; }) ||
  cut(/\btoday\b/i, () => { date = today; }) ||
  cut(/\bin\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?)\b/i, (m) => {
    const n = WORD_NUM[m[1].toLowerCase()] || +m[1];
    date = addDays(today, m[2].toLowerCase().startsWith('week') ? n * 7 : n);
  }) ||
  cut(/\b(?:next|this)\s+week\b/i, (m) => {
    date = addDays(today, /next/i.test(m[0]) ? 7 - new Date(now).getDay() + 1 : 0);
  }) ||
  cut(/\b(?:this\s+)?weekend\b/i, () => {
    const wd = new Date(now).getDay();
    date = addDays(today, wd === 6 || wd === 0 ? 0 : 6 - wd);
  }) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:(this|next|coming)\\s+)?${DAY_RE}\\b`, 'i'), (m) => {
    const target = dayIndex(m[2]);
    if (target < 0) return false;
    const wd = new Date(now).getDay();
    let diff = (target - wd + 7) % 7;
    if (diff === 0 && (m[1] && /next/i.test(m[1]))) diff = 7;
    date = addDays(today, diff);
  });

  const rest = t
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/^[\s,]*(?:(?:on|at|by|for|from|this|next|the|in|,)\s+)*/i, '')
    .replace(/(?:\s+(?:on|at|by|for|from|this|next|the|in))+[\s,.!?]*$/i, '')
    .trim();

  return { date, minutes, endMinutes, rest };
}

// Finds "every Tuesday", "Mondays and Wednesdays", "fortnightly", "until 17 July".
// Returns null if nothing repeats, otherwise { repeat, days, until, rest }, where
// `rest` is the text with the repeating words turned back into a plain day.
export function extractRepeat(text, now) {
  let t = ` ${text} `;
  let repeat = null;
  let days = [];
  const swap = (re, kind, fn) => {
    if (repeat) return;
    const m = t.match(re);
    if (!m) return;
    repeat = kind;
    t = `${t.slice(0, m.index)} ${fn ? fn(m) : ''} ${t.slice(m.index + m[0].length)}`;
  };
  const DAYS = `${DAY_RE}s?(?:\\s*(?:,|and|&)\\s*${DAY_RE}s?)*`;
  const readDays = (m) => {
    days = [...new Set((m[0].match(new RegExp(`\\b${DAY_RE}s?\\b`, 'gi')) || []).map(dayIndex))];
    return DAY_NAMES[days[0]];
  };
  swap(/\b(?:every|each)\s+(?:week\s?day|school\s?day)\b|\b(?:on\s+)?weekdays\b/i, 'weekday');
  swap(new RegExp(`\\b(?:every\\s+(?:other|second)|fortnightly\\s+on|every\\s+(?:two|2)\\s+weeks\\s+on)\\s+${DAYS}\\b`, 'i'), 'fortnight', readDays);
  swap(/\b(?:fortnightly|every\s+(?:other|second)\s+week|every\s+(?:two|2)\s+weeks|every\s+fortnight)\b/i, 'fortnight');
  swap(new RegExp(`\\b(?:every|each|weekly\\s+on)\\s+(?:week\\s+on\\s+)?${DAYS}\\b`, 'i'), 'week', readDays);
  // Plurals: "swimming Tuesdays 4pm". "Sat" and "Sun" need the full word.
  swap(new RegExp(`\\b(?:on\\s+)?(?:${DAY_NAMES.join('|')})s(?:\\s*(?:,|and|&)\\s*(?:${DAY_NAMES.join('|')})s)*\\b`, 'i'), 'week', readDays);
  swap(/\b(?:every\s+day|each\s+day|daily)\b/i, 'day');
  swap(/\b(?:every\s+week|each\s+week|weekly)\b/i, 'week');
  swap(/\b(?:every\s+month|each\s+month|monthly)\b/i, 'month');
  swap(/\b(?:every\s+year|each\s+year|yearly|annually)\b/i, 'year');
  if (!repeat) return null;

  let until = null;
  const u = t.match(/\b(?:until|till|up to)\s+(.+)$/i);
  if (u) {
    const w = extractWhen(u[1], now);
    if (w.date !== null && w.minutes === null) {
      until = addDays(w.date, 1) - 1;
      t = `${t.slice(0, u.index)} ${w.rest}`;
    }
  }
  return { repeat, days, until, rest: t.replace(/\s+/g, ' ').trim() };
}

// ---- People ----

const ALIASES = {
  mum: ['mum', 'mom', 'mother', 'mam', 'mummy', 'mama'],
  dad: ['dad', 'father', 'daddy', 'papa'],
};
const EVERYONE_RE = /\b(everyone|everybody|whole family|the family|family|all of us)\b/i;

export function wordsFor(person) {
  const words = new Set([person.name.toLowerCase(), ...(person.aliases || []).map((a) => a.toLowerCase())]);
  (ALIASES[person.id] || []).forEach((a) => words.add(a));
  return [...words];
}

export function personByWord(word, people, meId) {
  const w = word.toLowerCase().replace(/['’]s$/, '');
  if (['me', 'i', 'myself', 'my'].includes(w)) return people.find((p) => p.id === meId) || null;
  return people.find((p) => wordsFor(p).includes(w)) || null;
}

function findPeople(text, people, meId) {
  if (EVERYONE_RE.test(text)) return ['all'];
  const found = [];
  const tokens = text.toLowerCase().match(/[a-z’']+/g) || [];
  for (const tok of tokens) {
    const p = personByWord(tok, people, meId);
    if (p && !found.includes(p.id) && !['i', 'my'].includes(tok)) found.push(p.id);
  }
  return found;
}

// Removes names from the start of a title: "Harry dentist" -> "dentist",
// "Harry's dentist" -> "dentist", "Mum and Dad's anniversary" -> "anniversary".
function stripLeadingNames(text, people, meId) {
  let t = text;
  for (let i = 0; i < 4; i++) {
    const m = t.match(/^\s*(?:and\s+|&\s+|,\s*)?([a-z’']+)(?:['’]s)?\b/i);
    if (!m) break;
    const word = m[1].toLowerCase();
    const isPerson = personByWord(word, people, meId) && !['i'].includes(word);
    if (!isPerson && !['everyone', 'everybody'].includes(word)) break;
    t = t.slice(m[0].length);
  }
  t = t.replace(/\b(everyone|everybody|whole family|all of us)\b/gi, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:has|have|got|is|are|'s)\s+(?:a|an|the|got)?\s*/i, '');
  t = t.replace(/^(?:a|an)\s+/i, '');
  return t.trim();
}

function capitalise(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

const FAVOUR = '(?:take|pick|collect|drop|drive|fetch|come|meet|babysit|look after|watch|help|book|bring|get|give|run|join)';

// What a yes to "ask Dad to pick me up Friday 5pm" or "ask Mum if I can go to
// Sam's on Saturday" should put in the calendar. Null if there's no day in it.
export function planFor(text, { people, meId, now }) {
  const m = text.replace(/\?+$/, '').match(/^(?:to|if|whether)\s+(.*)$/i);
  if (!m) return null;
  const mine = m[1].match(/^(?:i|we)\s+(?:can|could|may|am allowed to)\s+(.+)$/i);
  const favour = m[1].replace(/^(?:you|he|she|they)(?:['’]d|['’]ll)?\s+(?:(?:can|could|would|will|be able to|are able to|are free to|is free to|mind)\s+)*/i, '');
  if (!mine && !new RegExp(`^${FAVOUR}\\b`, 'i').test(favour)) return null;
  const w = extractWhen(mine ? mine[1] : favour, now);
  if (w.date === null) return null;
  const me = people.find((p) => p.id === meId)?.name || 'them';
  const title = capitalise(w.rest.replace(/\bmy\b/gi, `${me}’s`).replace(/\b(me|us)\b/gi, me).replace(/\?/g, '').trim()).slice(0, 120);
  if (title.length < 3) return null;
  const about = findPeople(favour, people, meId).filter((p) => p !== 'all');
  const allDay = w.minutes === null;
  const start = allDay ? w.date : atMinutes(w.date, w.minutes);
  if (!allDay && start < now) return null;
  return {
    title, start, end: allDay ? addDays(start, 1) : atMinutes(w.date, w.endMinutes !== null && w.endMinutes > w.minutes ? w.endMinutes : w.minutes + 60), allDay,
    people: mine ? [meId] : [...new Set([...(/\b(me|us)\b/i.test(favour) ? [meId] : []), ...about])], them: !mine,
  };
}

// ---- The main entry point ----
//
// interpret("ask mum about my black tie", { people, meId, now })
// returns one of:
//   { type: 'relay', kind: 'ask'|'remind'|'tell', to, text, notBefore, urgent }
//   { type: 'event', title, people, start, end, allDay }
//   { type: 'unknown', reason }
export function interpret(input, { people, meId, now }) {
  const s = input.trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  if (!s) return { type: 'unknown', reason: 'empty' };

  const urgent = /\b(urgent(?:ly)?|asap|right now|right away|straight away)\b/i.test(s);
  const clean = (x) => x.replace(/\b(urgent(?:ly)?|asap|right now|right away|straight away)\b/gi, '').replace(/\s+/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');

  // 1. Relays: "ask mum about...", "remind Harry to...", "tell dad that...", "let mum know..."
  let m = s.match(/^(?:hey\s+jarvis,?\s+)?(?:(?:can|could)\s+you\s+|please\s+)*(ask|remind|tell|let|message|text)\s+([a-z’']+)(\s+and\s+[a-z’']+)?(?:\s+know)?\b[,:]?\s*(.*)$/i);
  if (m) {
    const targets = [m[2], (m[3] || '').replace(/^\s+and\s+/i, '')].filter(Boolean)
      .map((w) => personByWord(w, people, meId)).filter(Boolean);
    const everyone = EVERYONE_RE.test(m[2]);
    if (targets.length || everyone) {
      const verb = m[1].toLowerCase();
      const kind = verb === 'ask' ? 'ask' : verb === 'remind' ? 'remind' : 'tell';
      let text = clean(m[4]);
      const to = everyone ? people.filter((p) => p.id !== meId).map((p) => p.id) : targets.map((p) => p.id);
      let notBefore = null;
      // "remind Harry to take the bins out tonight" -> don't deliver before tonight.
      // "remind mum about Harry's dentist on Thursday" -> the date is the content, so ignore it.
      if (kind === 'remind' && !/^about\b/i.test(text)) {
        const w = extractWhen(text, now);
        if (w.date !== null || w.minutes !== null) {
          const day = w.date ?? startOfDay(now);
          notBefore = atMinutes(day, w.minutes ?? 8 * 60);
          if (notBefore < now) notBefore = null;
        }
      }
      if (!text) return { type: 'unknown', reason: 'relay-empty' };
      return { type: 'relay', kind, to, text, notBefore, urgent, ...(kind === 'ask' && { plan: planFor(text, { people, meId, now }) }) };
    }
  }

  // "Can Dad pick me up from the station Friday at 5?" is a favour, not a question for the assistant.
  m = s.match(/^(?:can|could|would|will)\s+([a-z’']+)\s+(?:please\s+)?(.+?)\??$/i);
  if (m && new RegExp(`^${FAVOUR}\\b`, 'i').test(m[2])) {
    const p = personByWord(m[1], people, meId);
    if (p && p.id !== meId) {
      const text = `to ${clean(m[2])}`;
      return { type: 'relay', kind: 'ask', to: [p.id], text, notBefore: null, urgent, plan: planFor(text, { people, meId, now }) };
    }
  }

  // 2. Jobs for someone: "Harry needs to tidy his room", "Harry to take bins out by Friday"
  m = s.match(/^([a-z’']+)\s+(needs to|has to|must|should|to|needs)\s+(.*)$/i);
  if (m) {
    const p = personByWord(m[1], people, meId);
    if (p) {
      return { type: 'relay', kind: 'remind', to: [p.id], text: 'to ' + clean(m[3]), notBefore: null, urgent };
    }
  }

  // 3. Calendar events: anything with a day or a time in it.
  let rep = extractRepeat(s, now);
  let w = extractWhen(rep ? rep.rest : s, now);
  // "Take vitamins every day" has no time, so it's a to-do and not a calendar entry.
  if (rep && w.date === null && w.minutes === null) { rep = null; w = extractWhen(s, now); }
  if (w.date === null && w.minutes === null) {
    // No day or time: keep it as a to-do for the person who typed it,
    // which gets nudged at good moments until it's ticked off.
    const text = clean(s).replace(/^(?:i\s+)?(?:need to|have to|must|should|remember to|don't forget to|dont forget to)\s+/i, '');
    return { type: 'relay', kind: 'remind', to: [meId], text: 'to ' + text, notBefore: null, urgent: false, self: true };
  }
  let day = w.date;
  if (day === null) {
    // Time but no day: today if it hasn't happened yet, otherwise tomorrow.
    day = startOfDay(now);
    if (atMinutes(day, w.minutes) < now) day = addDays(day, 1);
  }
  if (rep?.repeat === 'weekday') while ([0, 6].includes(new Date(day).getDay())) day = addDays(day, 1);
  const who = findPeople(s, people, meId);
  let title = stripLeadingNames(w.rest, people, meId);
  title = capitalise(title || 'Something on');
  const allDay = w.minutes === null;
  const start = allDay ? day : atMinutes(day, w.minutes);
  const end = allDay ? addDays(day, 1) : atMinutes(day, w.endMinutes !== null && w.endMinutes > w.minutes ? w.endMinutes : w.minutes + 60);
  const event = { type: 'event', title, people: who.length ? who : [meId], start, end, allDay };
  if (rep) {
    event.repeat = rep.repeat;
    event.repeatUntil = rep.until;
    // "Mondays and Wednesdays" is two repeating events, one for each day.
    const from = new Date(day).getDay();
    event.more = rep.days.slice(1).map((d) => {
      const gap = (d - from + 7) % 7;
      return { start: addDays(start, gap), end: addDays(end, gap) };
    });
  }
  return event;
}

// Forwarded or pasted emails: finds the subject and the first date/time in the body.
export function parseEmail(raw, { people, meId, now }) {
  const subjectMatch = raw.match(/^\s*subject:\s*(.+)$/im);
  let subject = subjectMatch ? subjectMatch[1] : '';
  subject = subject.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').trim();

  // Ignore header lines ("Sent: Monday 14 December...") so they aren't read as the event date.
  const body = raw
    .split(/\r?\n/)
    .filter((line) => !/^\s*(from|to|cc|bcc|sent|date|subject|reply-to)\s*:/i.test(line))
    .filter((line) => !/^\s*-{2,}\s*(forwarded|original) message/i.test(line))
    .join('\n');

  const fromSubject = extractWhen(subject, now);
  const fromBody = extractWhen(body, now);
  const date = fromSubject.date ?? fromBody.date;
  const minutes = fromSubject.minutes ?? fromBody.minutes;
  const endMinutes = fromSubject.endMinutes ?? fromBody.endMinutes;

  if (date === null) {
    return { type: 'unknown', reason: 'no-date' };
  }

  let title = stripLeadingNames(fromSubject.rest || subject, people, meId);
  if (!title) {
    const firstLine = body.split('\n').map((l) => l.trim()).find((l) => l.length > 3) || 'From an email';
    title = firstLine.slice(0, 60);
  }
  title = capitalise(title.replace(/[:\-–\s]+$/, ''));

  const who = findPeople(subject + '\n' + body, people, meId);
  const allDay = minutes === null;
  const start = allDay ? date : atMinutes(date, minutes);
  const end = allDay ? addDays(date, 1) : atMinutes(date, endMinutes !== null && endMinutes > minutes ? endMinutes : minutes + 60);
  return { type: 'event', title, people: who.length ? who : [meId], start, end, allDay };
}

// ---------- Letters ----------
const NUM_DATE = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MON_RE}\\b|\\b${MON_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?\\b`, 'i');
const RANGE = new RegExp(`\\b(?:from\\s+)?(?:${DAY_RE},?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+${MON_RE})?\\s*(?:-|–|to|until)\\s*(?:${DAY_RE},?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}(?:,?\\s+(\\d{4}))?\\b`, 'i');
// Numbers that look like dates or times but aren't: "Years 5/6", "£12.50", "Room 3.15".
const NOT_DATES = /£\s*\d+(?:[.:]\d+)?|\b(?:years?|yrs?|y|class|ages?|aged|room|form|group|key stage|ks)\s*\d+(?:\s*(?:\/|&|-|–|and|to)\s*\d+)?|\b\d{5,}\b|\S+@\S+|https?:\/\/\S+/gi;
const hide = (s) => s.replace(/\bbetween\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s+and\s+(?=\d)/gi, '$1 to ').replace(NOT_DATES, (m) => m.replace(/[0-9]/g, (d) => String.fromCharCode(0xE000 + +d)));
const show = (s) => s.replace(/[\uE000-\uE009]/g, (c) => String(c.charCodeAt(0) - 0xE000));

// Finds every date in a school letter or a long email. Returns a list of
// { title, people, start, end, allDay, location, notes }.
export function parseLetter(raw, ctx) {
  const { people, meId, now } = ctx;
  const single = parseEmail(raw, ctx);
  const subject = (raw.match(/^\s*subject:\s*(.+)$/im)?.[1] || '').replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').trim();
  const lines = raw.split(/\r?\n/)
    .filter((l) => !/^\s*(from|to|cc|bcc|sent|subject|reply-to)\s*:.*(@|\d|\w)/i.test(l) || NUM_DATE.test(l) && /^\s*(from|to)\s*:/i.test(l) && !/@/.test(l))
    .filter((l) => !/^\s*-{2,}\s*(forwarded|original) message/i.test(l));
  const bits = lines.flatMap((l) => hide(l).split(/(?<=[a-z0-9)’'][.!?])\s+(?=[A-Z0-9“"])/)
    .map((x) => ({ text: x.replace(/^[\s•*·‣▪–-]+/, '').trim(), item: /^\s*[•*·‣▪–-]\s/.test(x) }))).filter((x) => x.text);
  // "Wednesday 27th and Thursday 28th January" is two days.
  const PAIR = new RegExp(`((?:${DAY_RE},?\\s+)?\\d{1,2}(?:st|nd|rd|th)?)\\s*(?:and|&)\\s*((?:${DAY_RE},?\\s+)?\\d{1,2}(?:st|nd|rd|th)?)\\s+${MON_RE}\\b`, 'i');
  for (let i = bits.length - 1; i >= 0; i--) {
    const m = bits[i].text.match(PAIR);
    if (m) bits.splice(i, 1, { ...bits[i], text: bits[i].text.replace(m[0], `${m[1]} ${m[5]}`) }, { text: bits[i].text.replace(m[0], `${m[3]} ${m[5]}`), item: true });
  }
  const explicit = bits.some((b) => NUM_DATE.test(b.text));
  const today = startOfDay(now);
  const everyone = findPeople(raw, people, meId).filter((p) => p !== 'all');
  const out = [];
  let heading = '';

  for (const { text, item } of bits) {
    const last = out[out.length - 1];
    const range = text.match(RANGE);
    const dated = explicit ? NUM_DATE.test(text) : extractWhen(text, now).date !== null;
    if (!dated) {
      const label = text.match(/^(?:time|when|where|venue|location|place|meet(?:ing)?(?: point)?)\s*[:–-]\s*(.+)$/i);
      const w = extractWhen(text, now);
      const wants = /\b(bring|wear|pack|need(?:s|ed)?|pay|cost|collect(?:ed)?|return)\b/i.test(text);
      if (last && /^(?:where|venue|location|place)\b/i.test(text) && label) last.location = show(label[1]).slice(0, 120);
      else if (last && last.allDay && w.minutes !== null && (label || /^(?:from\s+)?\d/.test(text) || /\b(starts?|begins?|doors|from|at)\b/i.test(text)) && last.end - last.start <= 1.1 * DAY) setTime(last, w);
      else if (last && wants) last.notes = [last.notes, show(text)].filter(Boolean).join('\n').slice(0, 1000);
      else if (text.length < 70 && !/[.!?,]$/.test(text) && !/^(dear|hi|hello|thanks|thank you|kind regards|yours|best)\b/i.test(text)) heading = show(text.replace(/[:\s]+$/, ''));
      continue;
    }

    let w;
    let until = null;
    if (range && +range[5] <= 31 && (range[4] || !/\d[:.]\d|\d\s*(?:am|pm)/i.test(range[0]))) {
      const end = extractWhen(`${range[5]} ${range[6]} ${range[7] || ''}`, now).date;
      const start = extractWhen(`${range[2]} ${range[3] || range[6]} ${range[7] || ''}`, now).date;
      if (start !== null && end !== null && end > start && end - start < 60 * DAY) { until = addDays(end, 1); w = { date: start, minutes: null, endMinutes: null, rest: text.replace(range[0], ' ') }; }
    }
    w ||= extractWhen(text, now);
    // The date the letter was written, or something already over.
    if (w.date === null || w.date < today || w.date > today + 330 * DAY) continue;

    const early = text.search(NUM_DATE);
    const listed = item || (early >= 0 && early < 14);
    const deadline = !until && new RegExp(`\\b(?:by|before|no later than|deadline(?: is)?|due)\\s*:?\\s+(?:${DAY_RE},?\\s+)?(?:the\\s+)?\\d`, 'i').test(text);
    const same = out.find((e) => startOfDay(e.start) === w.date && !e.deadline);
    if (same && !listed && !deadline) {
      if (same.allDay && w.minutes !== null) setTime(same, w);
      continue;
    }
    let title = tidyTitle(show(w.rest), people, meId);
    if (title.length < 4) title = heading || tidyTitle(subject, people, meId) || 'From a letter';
    const allDay = w.minutes === null || deadline;
    const named = findPeople(show(text), people, meId).filter((p) => p !== 'all');
    const e = {
      type: 'event', title: `${deadline ? 'Deadline: ' : ''}${title}`.slice(0, 100), people: named.length ? named : everyone.length ? everyone : [meId],
      start: w.date, end: until || addDays(w.date, 1), allDay: true, location: '', notes: '', deadline,
    };
    if (!allDay) setTime(e, w);
    const wants = !deadline && show(text).match(/\b((?:bring|wear|pack)\b[^.]{3,100})/i);
    if (wants) e.notes = capitalise(wants[1]);
    out.push(e);
  }

  // Just the one: the subject line usually says it best.
  if (out.length < 2 && single.type === 'event') {
    const one = out[0];
    return [{ location: '', notes: '', ...single, ...(one && { location: one.location, notes: one.notes, start: one.start, end: one.end, allDay: one.allDay }), ...(one && !subject && { title: one.title }) }];
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 40);
}

function setTime(e, w) {
  const day = startOfDay(e.start);
  e.allDay = false;
  e.start = atMinutes(day, w.minutes);
  e.end = atMinutes(day, w.endMinutes !== null && w.endMinutes > w.minutes ? w.endMinutes : w.minutes + 60);
}

function tidyTitle(text, people, meId) {
  let t = stripLeadingNames(text.replace(/[*_|]+/g, ' ').replace(/^[\s:,.–-]+/, '').replace(/^(?:(?:date|when|day)\s*:|dates?$)\s*/i, '').replace(/^please\s+(?!note|remember|be\b)/i, ''), people, meId);
  t = t.replace(/^(?:please\s+(?:note|remember|be aware)(?:\s+that)?|just a reminder(?:\s+that)?|(?:a\s+)?reminder(?:\s+that)?:?|we (?:are|will be) (?:pleased|delighted|excited|holding|having|running)(?:\s+to\s+\w+)?|we (?:have|will have)|there (?:will be|is)|(?:the\s+)?(?:children|pupils|students) (?:will be|are)|(?:this|it) (?:will be|is)|(?:our|the|a|an)\s)\s*/i, '');
  t = t.replace(/^(?:our|the|a|an)\s+/i, '');
  t = t.replace(/^(?:hi|hello|dear)\b[^,]{0,30},\s*/i, '').replace(/^(?:this is\s+)?(?:just\s+)?(?:confirming|to confirm|confirmation of)\s+(?:your|the)?\s*/i, '');
  t = t.split(/\s+(?:will|takes place|is being held)\b|\s+and will\b|(?<=\w{3})[.;!?](?:\s|$)|,\s+(?:so|and|when|where|please|which|with|from|starting)\b|\s+(?:so please|please|which|bring|wear)\b/i)[0];
  t = t.replace(/\s+(?:will (?:be|take place|start|begin)|is|takes place|on|at|from|by|before|held|for|be|to)\s*$/i, '').replace(/\s+(?:will (?:be|take place|start|begin)|is|takes place)\s*$/i, '');
  t = t.replace(/[\s:,.–-]+$/, '').replace(/\s+/g, ' ').trim();
  return capitalise(t.length > 70 ? `${t.slice(0, 68).replace(/\s+\S*$/, '')}…` : t);
}
