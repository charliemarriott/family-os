// Family OS: the "understand what someone typed" part.
//
// In version one this is a set of plain rules, not a paid AI model. It turns
// short texts like "Harry dentist Thursday 3pm" or "ask mum about my black tie"
// into calendar events, relayed messages and reminders. Later it can be swapped
// for a real AI model without changing the rest of the app: everything else only
// calls interpret() and parseLetter().

import { clock, tidy, nearName } from './shared/words.js';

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

// When something finishes. An hour goes missing the night the clocks go forward,
// so 1.30am to 2.30am would otherwise start and finish at the same moment.
export function endAt(day, from, to) {
  const start = atMinutes(day, from);
  const end = atMinutes(day, to);
  return end > start ? end : start + (to > from ? to - from : 60) * 60000;
}

function dayIndex(word) {
  const w = word.toLowerCase().slice(0, 3);
  return DAY_NAMES.findIndex((d) => d.startsWith(w));
}

function monthIndex(word) {
  return MONTHS.indexOf(word.toLowerCase().slice(0, 3));
}

// "5th of June" as a date in ms, or null if there's no such day ("31 June").
function realDate(y, mo, d) {
  const x = new Date(y, mo, d);
  return x.getMonth() === mo && x.getDate() === d ? x.getTime() : null;
}

// Easter Sunday, for the days that move around with it.
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1).getTime();
}
const nthSunday = (y, mo, n) => { const d = new Date(y, mo, 1); d.setDate(1 + ((7 - d.getDay()) % 7) + 7 * (n - 1)); return d.getTime(); };
const SPECIAL = [
  [/\b(?:on\s+)?christmas eve\b/i, (y) => new Date(y, 11, 24).getTime()],
  [/\b(?:on\s+)?christmas day\b/i, (y) => new Date(y, 11, 25).getTime()],
  [/\b(?:on\s+)?boxing day\b/i, (y) => new Date(y, 11, 26).getTime()],
  [/\b(?:on\s+)?new year['’]?s eve\b/i, (y) => new Date(y, 11, 31).getTime()],
  [/\b(?:on\s+)?new year['’]?s day\b/i, (y) => new Date(y, 0, 1).getTime()],
  [/\b(?:on\s+)?good friday\b/i, (y) => addDays(easter(y), -2)],
  [/\b(?:on\s+)?easter sunday\b/i, easter],
  [/\b(?:on\s+)?easter monday\b/i, (y) => addDays(easter(y), 1)],
  // These are usually part of the name too: "Halloween party", "Mother’s Day lunch".
  [/\b(?:pancake|shrove tues)\s?day\b/i, (y) => addDays(easter(y), -47), true],
  [/\bmother(?:['’]?s|ing) (?:day|sunday)\b/i, (y) => addDays(easter(y), -21), true],
  [/\bfather['’]?s day\b/i, (y) => nthSunday(y, 5, 3), true],
  [/\bvalentine['’]?s(?: day)?\b/i, (y) => new Date(y, 1, 14).getTime(), true],
  [/\bhallowe['’]?en\b/i, (y) => new Date(y, 9, 31).getTime(), true],
  [/\b(?:bonfire|guy fawkes|fireworks) night\b/i, (y) => new Date(y, 10, 5).getTime(), true],
];

// Words that look like dates or times but aren't: "Parents’ evening", "sun cream",
// "Year 6", "£12.50", "terminal 5", "Dad’s 50th".
const LOOKALIKES = new RegExp([
  '£\\s*\\d+(?:[.,:]\\d+)*', '\\b\\d+(?:[.:]\\d+)?\\s*(?:p|kg|g|ml|l|litres?|miles?|km|quid|%)(?=\\s|$)',
  '\\b(?:years?|yrs?|class|ages?|aged|room|form|group|size|flat|platform|gate|terminal|under|over|unit|bay|number|no\\.?|key stage|ks|level|grade|chapter|page|bus)\\s*\\d+(?:\\s*(?:\\/|&|-|–|and|to)\\s*\\d+)?(?!\\s*[:.]?\\d|\\s*[ap]m\\b)',
  '\\bu\\d{1,2}s?\\b', '\\b\\d{5,}\\b', '\\b0\\d{2,4}\\s\\d{3,}(?:\\s\\d{3,})?\\b', '\\b24\\s?\\/\\s?7\\b', '\\S+@\\S+', 'https?:\\/\\/\\S+',
  '\\b(?:parents?|coffee|inset|sports?|quiz|film|movie|games?|curry|girls|boys|lads|date|pizza|open|opening|race|bingo|craft|music|poker|school)(?:[’\']s?|s[’\'])?\\s+(?:evening|morning|night|afternoon)s?\\b',
  '\\bafternoon tea\\b', '\\bmorning sickness\\b', '\\b(?:evening|night)\\s+(?:class|do|dress|shift|out|nurse|feed)(?:es|s)?\\b', '\\blunchtime club\\b',
  '\\bsun\\s?(?:cream|screen|hat|lotion|tan|bed|lounger|glasses|rise|set|roof)s?\\b', '\\bthe sun\\b', '\\bsat\\s?-?nav\\b', '\\bsat\\s+(?:his|her|their|my|an?|on|in|down|next|with|the)\\b', '\\bblack friday\\b', '\\blast minute\\b',
  '\\b(?:\\w+[’\']s|his|her|their|my|our)\\s+\\d{1,3}(?:st|nd|rd|th)(?!\\s+(?:of\\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\\b', '\\b\\d{1,3}(?:st|nd|rd|th)\\s+(?:team|class|place|hand|birthday|bday|anniversary|floor|xi|xv|jab|party|year|prize)\\b',
  '\\bat\\s+\\d+\\s+(?:\\w+\\s+){1,2}(?:road|rd|street|lane|avenue|ave|close|drive|crescent|way|court|gardens|terrace|hill)\\b',
].join('|'), 'gi');
const mask = (s) => s.replace(LOOKALIKES, (m) => m.replace(/[ -ÿ]/g, (c) => (/\w/.test(c) ? String.fromCharCode(0xE100 + c.charCodeAt(0)) : c)));
const unmask = (s) => s.replace(/[\uE100-\uE1FF]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xE100));

// ---- "at 7": morning or evening? ----
const NIGHT = /\b(tonight|night|evening|eve)\b/i;
const MORNING = /\b(morning|breakfast|brunch|school run|drop(?:ping)?[- ]?off|assembly|nursery|wake|alarm|before school|parkrun|first thing|early)\b/i;
const LATER = /\b(afternoon|dinner|tea|supper|party|disco|cinema|film|movie|pub|drinks|gig|concert|theatre|panto|show|curry|takeaway|babysit\w*|bedtime|training|practice|club|beavers|cubs|scouts|brownies|rainbows|guides|rehearsals?|after school|pick(?:ed|ing)?\b.*\bup|collect\w*|parents[’']? evening|quiz|homework)\b/i;
const TRAVEL = /\b(flights?|fly|flying|train|airport|ferry|taxi|eurostar|station|leave|leaving|set(?:ting)? off|coach)\b/i;
const WORKDAY = /\b(dentist|orthodontist|doctors?|gp|vets?|school|work|hospital|opticians?|delivery|garage|plumber|electrician|engineer|builders?|surgery|blood test|service|mot)\b/i;

// Works out a time with no am or pm. `sure` is false when it could be either.
function halfOfDay(h, s) {
  const am = MORNING.test(s);
  if (NIGHT.test(s) && !am) return { pm: true, sure: true };
  const pm = LATER.test(s);
  if (am && !pm) return { pm: false, sure: true };
  if (pm && !am && h <= 9) return { pm: true, sure: true };
  if (TRAVEL.test(s) && h <= 8) return { pm: h < 7, sure: false };
  if (h <= 6) return { pm: true, sure: true };
  if (h >= 9 || WORKDAY.test(s)) return { pm: false, sure: true };
  return { pm: true, sure: false };
}

const dayText = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
const PARTS = { morning: [540, 720], lunchtime: [720, 780], afternoon: [840, 1020], evening: [1080, 1260], night: [1140, 1320] };

// Pulls the date and time out of a piece of text.
// Returns { date (ms at midnight) | null, minutes (from midnight) | null,
//           endMinutes | null, endDate (midnight after the last day) | null,
//           rest (the text with the date words removed),
//           dateSaid (the words that gave the date), clock (an exact time was given),
//           doubts: [{ q, said, options: [{ label, swap }] }], past }.
// A doubt is something that could mean two things. Swapping `said` for one of the
// options settles it. `minutes` and `date` still hold the likelier one.
export function extractWhen(text, now, { loose = false } = {}) {
  let t = mask(clock(` ${text} `));
  const whole = t;
  let date = null;
  let minutes = null;
  let endMinutes = null;
  let endDate = null;
  let dateSaid = '';
  let clockSaid = false;
  let past = false;
  let flip = null; // the other half of the day, if "at 9" has already gone today
  const doubts = [];
  const today = startOfDay(now);
  const wd = new Date(now).getDay();
  const year = new Date(now).getFullYear();

  const cut = (re, fn, keep) => {
    const m = t.match(re);
    if (!m) return false;
    const before = date;
    const ok = fn(m);
    if (ok === false) return false;
    if (date !== before) dateSaid = unmask(m[0]).trim();
    t = `${t.slice(0, m.index)} ${keep ? keep(m) : ''} ${t.slice(m.index + m[0].length)}`;
    return true;
  };
  const doubt = (q, said, options) => { doubts.push({ q, said: unmask(said).trim(), options }); };
  const pick = (list) => list.map((ms) => ({ label: dayText(ms), swap: `on ${dayText(ms)}` }));

  // A day and month. No year means the next one. Asks if there's no such day,
  // or the day of the week doesn't match.
  const setDate = (said, y, mo, d, dow) => {
    let ms = realDate(y ?? year, mo, d);
    if (ms !== null && y == null && ms < today) ms = realDate(year + 1, mo, d);
    if (ms === null) {
      if (d > 31 || d < 1 || mo > 11 || mo < 0) return false;
      if (mo === 1 && d === 29 && y == null) for (let i = 0; ms === null && i < 9; i++) ms = realDate(year + i, 1, 29);
      if (ms === null) {
        const last = new Date((y ?? year), mo + 1, 0).getTime();
        date = last;
        if (!loose) doubt(`There’s no ${d} ${new Date(last).toLocaleDateString('en-GB', { month: 'long' })}. Which day is it?`, said, pick([last, addDays(last, 1)]));
        return true;
      }
    }
    date = ms;
    const want = dow ? dayIndex(dow) : -1;
    const got = new Date(ms).getDay();
    if (want >= 0 && want !== got && !loose) {
      const gap = ((want - got + 10) % 7) - 3; // the nearest one, before or after
      const near = addDays(ms, gap) >= today ? addDays(ms, gap) : addDays(ms, gap + 7);
      doubt(`The ${ordinal(d)} is a ${LONG_DAYS[got]}, not a ${LONG_DAYS[want]}. Which is it?`, said, pick([ms, near]));
    }
    if (y != null && ms < today) past = true;
    return true;
  };
  const yearOf = (s) => (s ? (s.length === 2 ? 2000 + +s : +s) : null);

  // ---- Several days: "14-21 August", "Friday to Sunday" (before times, so "14-21" isn't one) ----
  const D = '(\\d{1,2})(?:st|nd|rd|th)?';
  const TO = '\\s*(?:-|–|to|until|till|through to)\\s*';
  const span = (a, b) => { if (a !== null && b !== null && b > a && b - a < 100 * DAY) { date = a; endDate = addDays(b, 1); return true; } return false; };
  cut(new RegExp(`\\b(?:from\\s+)?(?:${DAY_RE},?\\s+)?(?:the\\s+)?${D}(?:\\s+(?:of\\s+)?${MON_RE}(?:,?\\s+\\d{4})?)?${TO}(?:${DAY_RE},?\\s+)?(?:the\\s+)?${D}\\s+(?:of\\s+)?${MON_RE}(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => {
    const mo2 = monthIndex(m[6]); const mo1 = m[3] ? monthIndex(m[3]) : mo2;
    const y = m[7] ? +m[7] : null;
    let b = realDate(y ?? year, mo2, +m[5]);
    if (b !== null && y === null && b < today) b = realDate(year + 1, mo2, +m[5]);
    if (b === null) return false;
    const by = new Date(b).getFullYear();
    return span(realDate(mo1 > mo2 ? by - 1 : by, mo1, +m[2]), b);
  }) ||
  cut(/\b(?:from\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*(?:-|–|to|until|till)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i, (m) => {
    const y = yearOf(m[6]);
    let b = realDate(y ?? year, +m[5] - 1, +m[4]);
    if (b !== null && y === null && b < today) b = realDate(year + 1, +m[5] - 1, +m[4]);
    if (b === null) return false;
    const by = new Date(b).getFullYear();
    return span(realDate(+m[2] > +m[5] ? by - 1 : by, +m[2] - 1, +m[1]), b);
  }) ||
  (!loose && cut(new RegExp(`\\b(?:from\\s+)?(?:this\\s+)?${DAY_RE}\\s*(?:-|–|to|until|till|through to)\\s*${DAY_RE}\\b(\\s+next week\\b)?`, 'i'), (m) => {
    const a = m[3] ? addDays(today, 8 - (wd || 7) + ((dayIndex(m[1]) + 6) % 7)) : addDays(today, (dayIndex(m[1]) - wd + 7) % 7);
    return span(a, addDays(a, (dayIndex(m[2]) - dayIndex(m[1]) + 7) % 7));
  })) ||
  (!loose && cut(/\b(?:for\s+)?(?:all|the whole)\s+(?:of\s+the\s+)?weekend\b/i, () => { const a = addDays(today, wd === 0 ? 0 : 6 - wd); date = a; endDate = addDays(a, wd === 0 ? 1 : 2); }));
  const commencing = date === null && cut(/\b(?:w\/c|wc|week (?:commencing|beginning|starting)|(?:the )?week of)(?=\W)/i, () => {});

  // ---- Morning, afternoon, evening, when it goes with a day ----
  let part = null;
  const PART = '(morning|afternoon|evening|night|lunchtime|lunch time)';
  const usePart = (p) => { part = PARTS[p.toLowerCase().replace(' ', '')]; };
  cut(new RegExp(`\\b(tomorrow|today|${DAY_RE}|${MON_RE}|\\d(?:st|nd|rd|th))\\s+${PART}\\b`, 'i'), (m) => usePart(m[4]), (m) => m[1]) ||
  cut(/\b(?:early|late|later)?\s*(?:this|in the)\s+(morning|afternoon|evening)\b/i, (m) => { usePart(m[1]); if (/\bthis\b/i.test(m[0])) { date = today; } }) ||
  cut(new RegExp(`\\b${PART}\\s+(?:of|on)\\s+(?=the\\b|\\d|${DAY_RE})`, 'i'), (m) => usePart(m[1])) ||
  cut(new RegExp(`^\\s*(morning|afternoon|evening)\\s*$`, 'i'), (m) => usePart(m[1]));

  // ---- Times, before dates so "3.30" is not mistaken for one ----
  const withAp = (h, m, ap) => ((+h % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0)) * 60 + +(m || 0);
  const said24 = (h) => +h > 12 || h === '0' || /^0\d/.test(h);
  const label = (min) => `${Math.floor(min / 60) % 12 || 12}${min % 60 ? `:${String(min % 60).padStart(2, '0')}` : ''}${min % 1440 >= 720 ? 'pm' : 'am'}`;
  const bare = (h, m, said, end) => {
    if (+h > 23 || +(m || 0) > 59) return false;
    const mi = +(m || 0);
    clockSaid = true;
    if (said24(h)) { minutes = +h * 60 + mi; return true; }
    if (+h === 12) { minutes = 720 + mi; return true; }
    const half = halfOfDay(+h, whole);
    const am = +h * 60 + mi;
    minutes = am + (half.pm ? 720 : 0);
    if (!half.pm) flip = am + 720;
    if (!half.sure && end && end(am + 720) > 1380) minutes = am; // "between 8 and 12"
    else if (!half.sure) {
      const both = [am, am + 720].map((x) => { const e = end ? end(x) : null; return { label: e ? `${label(x)} to ${label(e)}` : `${label(x)}`, swap: e ? `${label(x)} to ${label(e)}` : `at ${label(x)}` }; });
      doubt(`Is that ${both[0].label} or ${both[1].label}?`, said, both);
    }
    return true;
  };
  // The first time after `from` that reads like "4" or "4.30".
  const nextAfter = (h, m) => (from) => { let e = (+h % 12) * 60 + +(m || 0); while (e <= from) e += 720; return e; };

  cut(/\b(?:from\s+|at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until|till|til)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i, (m) => {
    if (+m[1] > 23 || +m[4] > 23) return false;
    endMinutes = withAp(m[4], m[5], m[6]);
    if (m[3]) minutes = withAp(m[1], m[2], m[3]);
    else if (said24(m[1])) minutes = +m[1] * 60 + +(m[2] || 0);
    else minutes = ['am', 'pm'].map((ap) => withAp(m[1], m[2], ap)).sort((a, b) => ((endMinutes - a + 1439) % 1440) - ((endMinutes - b + 1439) % 1440))[0];
    clockSaid = true;
  }) ||
  cut(/\b(?:from\s+|at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\s*(?:-|–|to|until|till|til)\s*(\d{1,2})(?:[:.](\d{2}))?\b(?!\s*\/)/i, (m) => {
    minutes = withAp(m[1], m[2], m[3]); clockSaid = true;
    endMinutes = said24(m[4]) ? +m[4] * 60 + +(m[5] || 0) : nextAfter(m[4], m[5])(minutes);
  }) ||
  cut(/\b(?:at\s+|from\s+|by\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i, (m) => {
    if (+m[1] > 23) return false;
    minutes = +m[1] > 12 ? +m[1] * 60 + +(m[2] || 0) : withAp(m[1], m[2], m[3]); clockSaid = true;
  }) ||
  cut(/(?:\b(?:from|at)\s+|(?<![\d/.:-]))\b(\d{1,2})(?:[:.](\d{2}))?\s*(?:-|–|\bto\b|\buntil\b|\btill?\b)\s*(\d{1,2})(?:[:.](\d{2}))?\b(?!\s*(?:st|nd|rd|th|\/|-|days?|weeks?|people|kids|of)\b|[\d/:.]\d)/i, (m) => {
    if (+m[1] > 23 || +m[3] > 24 || +(m[2] || 0) > 59 || +(m[4] || 0) > 59) return false;
    const end = said24(m[3]) ? () => +m[3] * 60 + +(m[4] || 0) : nextAfter(m[3], m[4]);
    if (!bare(m[1], m[2], m[0], end)) return false;
    endMinutes = end(minutes);
  }) ||
  cut(/\b(?:at\s+|from\s+|by\s+)?(\d{1,2})[:.]([0-5]\d)\b(?![./]\d)/i, (m) => bare(m[1], m[2], m[0])) ||
  cut(new RegExp(`\\b(${DAY_RE}|tomorrow|today)\\s+(?!20[2-4]\\d)([01]\\d|2[0-3])([0-5]\\d)\\b`, 'i'), (m) => { minutes = +m[3] * 60 + +m[4]; clockSaid = true; }, (m) => m[1]) ||
  cut(/\b(?:at|from)\s+(\d{1,2})\b(?!\s*(?:st|nd|rd|th|years?|months?|weeks?|days?|%)\b|[/:.]\d)/i, (m) => bare(m[1], 0, m[0])) ||
  // "tonight 8", "8 tonight", "tomorrow 10"
  cut(/\b(tonight|tomorrow|today)\s+(\d{1,2})(?=\s*(?:$|[,;]|for\b|with\b|in\b|at\b|-))/i, (m) => bare(m[2], 0, m[2]), (m) => m[1]) ||
  cut(/\b(\d{1,2})\s+(tonight|tomorrow|today)\b/i, (m) => bare(m[1], 0, m[1]), (m) => m[2]) ||
  // "Thursday 3": a time, unless Thursday is the 3rd
  cut(new RegExp(`\\b(?:on\\s+)?(?:(this|next)\\s+)?${DAY_RE}\\s+(?:the\\s+)?(\\d{1,2})(?=\\s*(?:$|[,;]|for\\b|with\\b|in\\b|at\\b|-|–))`, 'i'), (m) => {
    const n = +m[3];
    if (n < 1 || n > 31) return false;
    let day = null;
    for (let i = 0; i < 120 && day === null; i++) { const x = new Date(addDays(today, i)); if (x.getDate() === n && x.getDay() === dayIndex(m[2])) day = x.getTime(); }
    if (n > 12) { if (day === null) return false; date = day; return true; }
    const soon = addDays(today, (dayIndex(m[2]) - wd + 7) % 7);
    if (day !== null && (day === soon || day - today < 14 * DAY)) {
      if (!loose) doubt(`Is that ${n} o’clock, or ${dayText(day)}?`, m[0], [{ label: `${LONG_DAYS[dayIndex(m[2])]} at ${n}`, swap: `${LONG_DAYS[dayIndex(m[2])]} at ${n}` }, { label: dayText(day), swap: `on ${dayText(day)}` }]);
    }
    return bare(m[3], 0, m[0].match(/\d+/)[0]);
  }, (m) => (+m[3] > 12 ? '' : `${m[1] || ''} ${m[2]}`)) ||
  cut(/\b(?:at\s+|around\s+)?(noon|midday|lunchtime|lunch time)\b/i, (m) => { minutes = 720; if (/lunch/i.test(m[1])) endMinutes = 780; }) ||
  cut(/\b(?:at\s+)?midnight\b/i, () => { minutes = 1440; }) ||
  cut(/\b(?:straight\s+)?after school\b(?!\s+club)/i, () => { minutes = 15 * 60 + 30; }) ||
  cut(/\bat\s+(bedtime|tea\s?time)\b/i, (m) => { minutes = /bed/i.test(m[1]) ? 19 * 60 + 30 : 17 * 60; }) ||
  cut(/\b(?:at\s+)?(?:the\s+)?(?:first thing|crack of dawn)\b(?:\s+in the morning)?/i, () => { minutes = 480; });

  // "in 20 minutes", "in an hour"
  if (minutes === null) {
    cut(/\bin\s+(\d+|an?|half an|one|two|three|four|five|six|ten|a couple of|a few)\s+(hours?|hrs?|minutes?|mins?)(?:['’]?\s+time)?\b/i, (m) => {
      const w = m[1].toLowerCase();
      const n = w === 'half an' ? 0.5 : w === 'a couple of' ? 2 : w === 'a few' ? 3 : WORD_NUM[w] || +w;
      const at = new Date(now + n * (/^h/i.test(m[2]) ? 60 : 1) * 60e3);
      date = startOfDay(at); minutes = at.getHours() * 60 + at.getMinutes(); clockSaid = true;
    });
  }

  // ---- Dates ----
  const oneDay = date === null && (
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?(?:the\\s+)?(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{4}|\\d{2}))?\\b`, 'i'), (m) => setDate(m[0], yearOf(m[4]), +m[3] - 1, +m[2], m[1])) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MON_RE}(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => setDate(m[0], yearOf(m[4]), monthIndex(m[3]), +m[2], m[1])) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?${MON_RE}\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => setDate(m[0], yearOf(m[4]), monthIndex(m[2]), +m[3], m[1])) ||
  cut(new RegExp(`\\b(?:on\\s+)?(?:${DAY_RE},?\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\b(?:\\s+of\\s+(?:this|next)\\s+month\\b)?`, 'i'), (m) => {
    const d = +m[2];
    if (d < 1 || d > 31) return false;
    const n = new Date(now);
    for (let i = /next month/i.test(m[0]) ? 1 : 0; i < 4; i++) {
      const x = new Date(n.getFullYear(), n.getMonth() + i, 1);
      const ms = realDate(x.getFullYear(), x.getMonth(), d);
      if (ms === null || ms < today) continue;
      // "Friday 12th" when this month's 12th isn't a Friday but next month's is.
      const next = m[1] && new Date(ms).getDay() !== dayIndex(m[1]) ? [1, 2, 3].map((k) => realDate(x.getFullYear(), x.getMonth() + k, d)).find((y) => y !== null && new Date(y).getDay() === dayIndex(m[1])) : null;
      const use = new Date(next ?? ms);
      return setDate(m[0], use.getFullYear(), use.getMonth(), d, m[1]);
    }
    return false;
  }) ||
  cut(/\b(?:the\s+)?day after tomorrow\b/i, () => { date = addDays(today, 2); }) ||
  cut(/\b(?:a\s+)?week\s+(?:from\s+)?(today|tomorrow)\b/i, (m) => { date = addDays(today, /tom/i.test(m[1]) ? 8 : 7); }) ||
  cut(/\b(?:tomorrow|tmrw|tmw|tomoz)\b/i, () => { date = addDays(today, 1); }) ||
  cut(/\btonight\b/i, () => { date = today; part ||= PARTS.night; }) ||
  cut(/\b(?:later\s+)?today\b/i, () => { date = today; }) ||
  cut(/\b(?:yesterday|last\s+night)\b/i, () => { date = addDays(today, -1); past = true; }) ||
  cut(/\bin\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?)(?:['’]?\s+time)?\b|\b(\d+|a|one|two|three|four|six)\s+(weeks?|days?)\s+today\b/i, (m) => {
    const w = (m[1] || m[3]).toLowerCase();
    const n = WORD_NUM[w] || +w;
    date = addDays(today, /^w/i.test(m[2] || m[4]) ? n * 7 : n);
  }) ||
  // "a week on Friday", "Friday week"
  cut(new RegExp(`\\b(?:a\\s+)?week\\s+(?:on\\s+)?${DAY_RE}\\b|\\b(?:on\\s+)?${DAY_RE}\\s+week\\b(?!\\s+\\w+ing)`, 'i'), (m) => {
    date = addDays(today, ((dayIndex(m[1] || m[2]) - wd + 7) % 7 || 7) + 7);
  }) ||
  cut(new RegExp(`\\blast\\s+(?:${DAY_RE}|week|weekend)\\b`, 'i'), (m) => { date = addDays(today, m[1] ? -((wd - dayIndex(m[1]) + 7) % 7 || 7) : -7); past = true; }) ||
  // A named weekday, unless it's part of "Easter Monday" and friends
  (!SPECIAL.some(([re, , named]) => !named && re.test(t)) && cut(new RegExp(`\\b(?:on\\s+)?(?:(this|next|coming|this coming)\\s+)?${DAY_RE}(?:\\s+(next week))?\\b`, 'i'), (m) => {
    const target = dayIndex(m[2]);
    if (target < 0) return false;
    let diff = (target - wd + 7) % 7;
    const next = /next/i.test(m[1] || '');
    if (m[3]) { date = addDays(today, ((8 - wd) % 7 || 7) + ((target + 6) % 7)); return true; }
    if (diff === 0 && next) diff = 7;
    date = addDays(today, diff);
    if (loose || endDate) return true;
    const mon = (x) => (x + 6) % 7; // Monday first
    if (next && diff !== 7 && mon(target) > mon(wd)) {
      doubt(`Which ${LONG_DAYS[target]}?`, m[0], pick([date, addDays(date, 7)]));
    } else if (diff === 0 && !m[1]) {
      // Today's name. If the time has gone it must be next week's.
      if (minutes !== null && atMinutes(today, minutes) < now && (flip === null || atMinutes(today, flip) < now)) date = addDays(today, 7);
      else doubt(`Today’s ${LONG_DAYS[target]}. Do you mean today or next week?`, m[0], [{ label: 'Today', swap: 'today' }, { label: dayText(addDays(today, 7)), swap: `on ${dayText(addDays(today, 7))}` }]);
    }
    return true;
  })) ||
  SPECIAL.some(([re, fn, named]) => cut(re, () => {
    date = fn(year);
    if (date < today) date = fn(year + 1);
  }, named ? (m) => m[0] : undefined)) ||
  cut(/\b(?:on\s+|at\s+|over\s+)?(?:(this|the|next)\s+)?weekend\b/i, (m) => {
    const sat = addDays(today, wd === 0 ? -1 : 6 - wd);
    const next = /next/i.test(m[1] || '');
    const a = addDays(sat, next ? 7 : 0);
    date = a < today ? today : a;
    if (loose) return true;
    const days = (next && wd > 0 && wd < 6 ? [sat, addDays(sat, 1), addDays(sat, 7), addDays(sat, 8)] : [a, addDays(a, 1)]).filter((x) => x >= today);
    if (days.length > 1) {
      const both = (x) => { const y = addDays(x, 1); const mo = (z) => new Date(z).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }); return { label: days.length > 2 ? `Both days, ${mo(x)} and ${mo(y)}` : 'Both days', swap: `${mo(x)} to ${mo(y)}` }; };
      doubt('Which day?', m[0], [...pick(days), ...(minutes === null ? (days.length > 2 ? [both(sat), both(addDays(sat, 7))] : [both(a)]) : [])]);
    }
    return true;
  }) ||
  cut(/\b(?:sometime\s+)?(next|this)\s+week\b/i, (m) => {
    const next = /next/i.test(m[1]);
    const mon = addDays(today, 8 - (wd || 7));
    date = next ? mon : today;
    if (!loose) {
      const days = next ? [0, 1, 2, 3, 4].map((i) => addDays(mon, i)) : [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(today, i)).filter((x) => x < mon);
      if (days.length > 1) doubt(`Which day ${m[1].toLowerCase()} week?`, m[0], [...pick(days), ...(next && minutes === null ? [{ label: 'All week', swap: `${dayText(mon)} to ${dayText(addDays(mon, 4))}` }] : [])]);
    }
    return true;
  }));
  if (commencing && oneDay) endDate = addDays(date, 5);

  // ---- How long ----
  if (minutes !== null && endMinutes === null) {
    cut(/\bfor\s+(\d+(?:\.5)?|an?|half an|one|two|three|four|five|six|an hour and a half|a couple of)(?:\s+(hours?|hrs?|minutes?|mins?))?\b/i, (m) => {
      const w = m[1].toLowerCase();
      if (!m[2] && w !== 'an hour and a half') return false;
      const n = w === 'half an' ? 0.5 : w === 'a couple of' ? 2 : w.startsWith('an hour') ? 1.5 : WORD_NUM[w] || +w;
      endMinutes = minutes + n * (/^m/i.test(m[2] || '') ? 1 : 60);
    });
  }
  if (date !== null && !endDate && minutes === null) {
    cut(/\bfor\s+(?:(\d+|a|one|two|three|four|five|six|seven|ten)\s+(days?|nights?|weeks?)|(the weekend))\b/i, (m) => {
      if (m[3]) { endDate = addDays(date, 2); return; }
      const n = WORD_NUM[m[1].toLowerCase()] || +m[1];
      endDate = addDays(date, /^w/i.test(m[2]) ? n * 7 : /^n/i.test(m[2]) ? n + 1 : n);
    });
  }
  if (part && minutes === null && !endDate) [minutes, endMinutes] = part;
  // "8pm to 1am" ends the next day.
  if (endMinutes !== null && minutes !== null && endMinutes <= minutes) endMinutes += 1440;
  // "At 9" typed at ten means nine tonight.
  if (flip !== null && (date === today || date === null) && atMinutes(today, minutes) < now && atMinutes(today, flip) > now) {
    if (endMinutes !== null) endMinutes += endMinutes <= flip ? 720 : 0;
    minutes = flip; doubts.splice(0, doubts.length, ...doubts.filter((d) => !/^Is that \d/.test(d.q)));
  }

  const rest = unmask(t)
    .replace(/\ball day\b/i, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/^[\s,:–-]*(?:(?:on|at|by|for|from|this|next|the|in|and|,)\s+)*/i, '')
    .replace(/(?:[\s,]+(?:on|at|by|for|from|this|next|the|in|around|about|starting|starts|is|and|-|–))+[\s,.!?]*$/i, '')
    .replace(/^[\s,:–-]+|[\s,:–-]+$/g, '')
    .trim();

  return { date, minutes, endMinutes, endDate, rest, dateSaid, clock: clockSaid, doubts, past };
}

const LONG_DAYS = DAY_NAMES.map((d) => d[0].toUpperCase() + d.slice(1));
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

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
  t = t.replace(/\b(?:during|in)\s+term[- ]?time\b/i, ' ');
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

  let from = null;
  t = t.replace(/\b(?:starting|beginning|from)(?:\s+(?:from|on))?\s+(?!\d{1,2}(?:[:.]\d\d)?\s*(?:am|pm|-|to\b))(.+?)(?=\s+(?:until|till|up to)\b|$)/i, (all, x) => {
    const w = extractWhen(x, now, { loose: true });
    if (w.date === null) return all;
    from = w.date;
    return w.minutes === null ? w.rest : `${w.rest} ${x.replace(w.dateSaid, '')}`;
  });
  let until = null;
  let stops = null;
  t = t.replace(/\b(?:until|till)\s+further\s+notice\b/i, ' ')
    .replace(/\b(until|till|up to)\s+(?:the\s+)?(?:easter|christmas|new year|end of the year)\s*$/i, (all, x) => `${x} ${/easter/i.test(all) ? 'easter sunday' : /christmas/i.test(all) ? 'christmas day' : 'new year’s eve'}`);
  const u = t.match(/\b(?:until|till|up to)\s+(.+)$/i);
  if (u) {
    const w = extractWhen(u[1], now, { loose: true });
    const mo = u[1].trim().match(new RegExp(`^(?:the\\s+)?(?:end\\s+of\\s+)?${MON_RE}$`, 'i'));
    if (mo) {
      const d = new Date(now); const n = monthIndex(mo[1]);
      until = new Date(d.getFullYear() + (n < d.getMonth() ? 1 : 0), n + 1, 1).getTime() - 1;
      t = t.slice(0, u.index);
    } else if (w.date !== null && w.minutes === null) {
      until = addDays(w.date, 1) - 1;
      t = `${t.slice(0, u.index)} ${w.rest}`;
    } else if (/^(?:the\s+)?(?:(?:end|start|beginning) of\s+)?(?:the\s+)?(?:(?:school|summer|autumn|spring)\s+)*(?:half[- ]?term|term|summer|holidays?|school year)\s*$/i.test(u[1])) {
      // Every school's dates are different, so it has to ask.
      stops = u[1].trim();
      t = t.slice(0, u.index);
    }
  }
  return { repeat, days, until, stops, from, rest: t.replace(/\s+/g, ' ').trim() };
}

// ---- People ----

const ALIASES = {
  mum: ['mum', 'mom', 'mother', 'mam', 'mummy', 'mama', 'mumma'],
  dad: ['dad', 'father', 'daddy', 'papa', 'dada'],
};
const EVERYONE_RE = /\b(everyone|everybody|(?:the )?whole family|the family|family|all of us|we all|us all|every one)\b/i;
const KIDS_RE = /\b(?:the |my |our |both |all the )*(?:kids|children|boys|girls|little ones)\b/i;
const NO_SCHOOL = /\b(?:no school|inset day|half[- ]term|school (?:closes|closed|holidays?|breaks up)|(?:first|last) day of (?:term|school))\b/i;
const kidsOf = (people) => { const k = people.filter((p) => p.role === 'child'); const young = k.filter((p) => !p.independent); return (young.length ? young : k).map((p) => p.id); };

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

// The same, but allows a slip in the spelling. Only for where a name belongs.
function personNear(word, people, meId) {
  const near = nearName(word.replace(/['’]s$/, ''), people.flatMap(wordsFor));
  return personByWord(word, people, meId) || (near && personByWord(near, people, meId)) || null;
}

function findPeople(text, people, meId) {
  if (EVERYONE_RE.test(text)) return ['all'];
  const found = [];
  const add = (id) => { if (!found.includes(id)) found.push(id); };
  const tokens = text.toLowerCase().match(/[\p{L}’'-]+/gu) || [];
  for (const tok of tokens) {
    const p = personByWord(tok, people, meId) || personByWord(tok.replace(/-.*/, ''), people, meId);
    if (p && !['i', 'my'].includes(tok)) add(p.id);
  }
  if (KIDS_RE.test(text) && !/\bkids?['’]?s?\s+(?:party|club|menu|tv|room|film|disco)\b/i.test(text)) kidsOf(people).forEach(add);
  return found;
}

// Who an event is for. "Lunch with Dad" is me and Dad; "we" is everyone.
function whoIsIt(said, people, meId) {
  const text = said.replace(/\b(?:mother|father)[’']?s day\b/gi, '');
  // "Dad has booked the dentist for Harry": Harry's, whoever rang up.
  const booked = text.match(/\bbooked\b.*?\bfor\s+(.+)$/i);
  const theirs = booked ? findPeople(booked[1], people, meId) : [];
  if (theirs.length) return theirs;
  const found = findPeople(text, people, meId);
  if (!found.length && NO_SCHOOL.test(text) && kidsOf(people).length) return kidsOf(people);
  if (found[0] === 'all') return found;
  if (!found.length) return /^\s*(?:we|we['’]?(?:re|ve|ll)|our)\b/i.test(text) ? ['all'] : [meId];
  const joined = text.match(/\b(?:with|meet(?:ing)?|see(?:ing)?|taking|take|visit(?:ing)?)\b/i);
  const alone = joined && !findPeople(text.slice(0, joined.index), people, meId).length;
  if ((alone || /^\s*(?:i|i['’]?(?:m|ve|ll))\b/i.test(text)) && !found.includes(meId)) return [meId, ...found];
  return found;
}

// Removes names from the start of a title: "Harry dentist" -> "dentist",
// "Harry's dentist" -> "dentist", "Mum and Dad's anniversary" -> "anniversary".
function stripLeadingNames(text, people, meId) {
  let t = text.replace(/^\s*(?:for\s+)?(?:the |my |our |both )*(?:kids|children|boys|girls)(?:['’]s?)?\s+(?!party|club|disco|film)(?=\w)/i, '');
  for (let i = 0; i < 6 && !/^(?:mother|father)[’']?s day\b/i.test(t); i++) {
    const m = t.match(/^\s*(?:and\s+|&\s+|\+\s*|,\s*)?([\p{L}’']+)(?:['’]s)?(?![\p{L}’'-])/iu);
    if (!m) break;
    const word = m[1].toLowerCase();
    const isPerson = personByWord(word, people, meId) && !['i'].includes(word);
    if (!isPerson && !['everyone', 'everybody'].includes(word)) break;
    t = t.slice(m[0].length);
  }
  t = t.replace(/\b(everyone|everybody|whole family|all of us)\b/gi, '').replace(/\s+/g, ' ').replace(/^[\s:,–-]+/, '').trim();
  t = t.replace(/^(?:has got|have got|has|have|got|is|are|will be|'s)\s+(?:to\s+be\s+)?(?:(?:a|an|the|got)\s+)?(?=\S)/i, '');
  t = t.replace(/^(?:a|an)\s+/i, '');
  return t.trim();
}

function capitalise(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

const FAVOUR = '(?:take|pick|collect|drop|drive|fetch|come|meet|babysit|look after|watch|help|book|bring|get|give|run|join|have)';

// What a yes to "ask Dad to pick me up Friday 5pm" or "ask Mum if I can go to
// Sam's on Saturday" should put in the calendar. Null if there's no day in it,
// or it could mean more than one time.
export function planFor(text, { people, meId, now }) {
  const m = text.replace(/\?+$/, '').match(/^(?:to|if|whether)\s+(.*)$/i);
  if (!m) return null;
  const mine = m[1].match(/^(?:i|we)\s+(?:can|could|may|am allowed to)\s+(.+)$/i);
  const favour = m[1].replace(/^(?:you|he|she|they)(?:['’]d|['’]ll)?\s+(?:(?:can|could|would|will|be able to|are able to|are free to|is free to|mind)\s+)*/i, '');
  if (!mine && !new RegExp(`^${FAVOUR}\\b`, 'i').test(favour)) return null;
  const w = extractWhen(mine ? mine[1] : favour, now);
  if (w.date === null || w.doubts.length || w.past) return null;
  const me = people.find((p) => p.id === meId)?.name || 'them';
  const title = capitalise(w.rest.replace(/\bmy\b/gi, `${me}’s`).replace(/\b(me|us)\b/gi, me).replace(/\?/g, '').trim()).slice(0, 120);
  if (title.length < 3) return null;
  const about = findPeople(favour, people, meId).filter((p) => p !== 'all');
  const allDay = w.minutes === null;
  const start = allDay ? w.date : atMinutes(w.date, w.minutes);
  if (!allDay && start < now) return null;
  return {
    title, start, end: allDay ? w.endDate || addDays(start, 1) : endAt(w.date, w.minutes, w.endMinutes ?? w.minutes + 60), allDay,
    people: mine ? [meId] : [...new Set([...(/\b(me|us)\b/i.test(favour) ? [meId] : []), ...about])], them: !mine,
  };
}

// ---- What sort of thing is it? ----

// Jobs: these go on a to-do list, even with a day ("ring the plumber tomorrow").
const TASK = '(?:ring|call|phone|pay|email|e-mail|text|message|book|order|return|renew|cancel|send|post|sort|fix|mend|clean|wash|hoover|tidy|dust|buy|get|chase|check|sign|print|fill|submit|register|apply|find|reply|respond|charge|defrost|water|feed|iron|mow|pack|unpack|make|write|do|finish|empty|load|unload|revise|practise|practice|bring|wrap|download|upload|update|top up|pick a|look into|look up|research|compare|decide|ask about|speak to|talk to|remember|arrange|organise|plan|set up|install|put|hang|take (?:the |out |a |some )*(?:bins?|rubbish|recycling|washing|medicine|tablets?|vitamins?)|hand in|give back|drop off the|drop off my|pick up (?:the |my |some |a )*(?:prescription|parcel|post|dry cleaning|tickets?|keys)|walk|learn|read|study|cook|prepare|prep|measure|move|change|swap|replace|claim|transfer|confirm|rsvp|vote|collect (?:the|my) (?:parcel|prescription|post|dry cleaning))';
// Being somewhere: with a day these belong in the calendar.
const GO = '(?:go|be|stay|see|visit|leave|travel|fly|meet|work|play|attend|catch|arrive|sleep|start|come|drive|perform|watch|sit|run|race|train|camp|pick|collect|drop|take|fetch)';
const APPOINTMENT = /\b(dentist|orthodontist|doctors?|gp|opticians?|physio|vets?|hospital|haircut|hairdressers?|barbers?|appointment|party|swimming|football|rugby|cricket|hockey|netball|tennis|gymnastics|ballet|dance|judo|karate|piano|guitar|violin|lesson|training|match|tournament|parents?['’]?s?['’]? evening|assembly|play|concert|recital|meeting|interview|exam|trip|sleepover|playdate|play date|wedding|funeral|christening|birthday|holiday|cubs|scouts|brownies|beavers|rainbows|guides|pilates|yoga|check-?up|jabs?|vaccinations?|mot|viewing|rehearsal|performance|sports day|open day|open evening|inset day|barbecue|bbq|flight)\b/i;
const FACT = /^(?:(?:is|are|am|was|were|has been|['’][sm])\s+(?:very |really |so |a bit |now |not |still |only )*(?!at\b|on\b|in\b|off\b|out\b|away\b|home\b|back\b|going\b|coming\b|having\b)|(?:likes?|loves?|hates?|prefers?|can['’]?t|cannot|won['’]?t|doesn['’]?t|don['’]?t|didn['’]?t|wears?|takes size|wants?|knows?|lives?|supports?|weighs?)\s+)/i;
const CHAT = /^(?:hi|hiya|hello|hey|yo|morning|good (?:morning|afternoon|evening|night)|thanks?|thank you|ta|cheers|ok|okay|cool|great|nice|lovely|brilliant|yes|yeah|yep|no|nope|nah|lol|haha|bye|goodbye|night night|sorry|help|test|testing|love you|well done|never ?mind|what|huh)(?:\s+(?:there|jarvis|family os|so much|a lot|mate|you|lol|again))*$/i;

// A question for the assistant, rather than something to add or pass on.
export function isQuestion(text, people = [], meId) {
  const t = text.trim().replace(/^(?:hey\s+)?(?:jarvis|family os)[,\s]+/i, '');
  if (/^(?:(?:can|could|would|will) (?:you|u)\s+|please\s+)*(?:tell me|show me|check|see|find out)\s+(?:what|when|who|where|which|how|if|whether|the (?:calendar|list|plan)|my (?:calendar|list|day|week))\b/i.test(t)) return true;
  if (/^(?:can|could|would|will) (?:you|u)\b/i.test(t)) return false;
  if (/^(?:ask|remind|tell|text|message|let|add|put)\b/i.test(t)) return false;
  if (/^(?:what|when|who|where|which|why|how|whose)(?:['’]?s|['’]?re|['’]ll)?\b/i.test(t)) return true;
  if (/^(?:can|could|may) (?:i|we) (?:please )?(?:have|go|stay|watch|borrow|come|invite|bring|play|order|do)\b/i.test(t)) return false;
  if (/\?\s*$/.test(t)) return true;
  if (/^(?:any|anything|anyone|got anything)\b/i.test(t)) return true;
  const m = t.match(/^(?:is|are|am|was|were|does|do|did|has|have|should|can|could|will|would)\s+([\p{L}’']+)/iu);
  return !!m && (/^(?:i|we|you|they|he|she|it|there|the|my|our|anyone|anybody|someone|everyone|everybody|anything|any|this|that|today|tomorrow|tonight)$/i.test(m[1]) && !/^(?:do|have) (?:the|my|our|some|a)\b/i.test(t) || !!personByWord(m[1], people, meId));
}

// Something it can't settle by itself. Each option is a whole sentence that means
// one thing. `ask` says what a typed answer would fill in: 'when' or 'what'.
const unsure = (question, options = [], extra = {}) => ({ type: 'unsure', question, options, ...extra });

const URGENT = /\b(urgent(?:ly)?|asap|right now|right away|straight away|immediately)\b/i;
const drop = (x) => x.replace(new RegExp(URGENT, 'gi'), '').replace(/\s+/g, ' ').replace(/^[,\s:–-]+|[,\s]+$/g, '');

// "remind Harry tomorrow at 5 to..." and "remind Harry to ... tonight": when it
// should arrive, and what's left to say once it does.
function holdUntil(text, now) {
  let body = text;
  let when = '';
  const lead = text.match(/^(.{2,40}?),?\s+(to|about|that)\s+(.+)$/i);
  if (lead && !/^(?:to|about|that)\b/i.test(text)) {
    const w = extractWhen(lead[1], now, { loose: true });
    if ((w.date !== null || w.minutes !== null) && !w.rest) { when = lead[1]; body = `${lead[2]} ${lead[3]}`; }
  }
  const out = { text: body, notBefore: null, exact: false, doubt: null };
  if (!when && /\babout\b/i.test(body) && extractWhen(body.slice(0, body.search(/\babout\b/i)), now, { loose: true }).date === null) return out;
  // "about Harry's dentist on Thursday", "to post it by Friday" and "to be ready at 5"
  // have a time in what's being said. It isn't when to say it.
  if (!when && (!/^to\b/i.test(body) || /\b(?:by|before|until|till|due|for)\s+(?:the\s+)?(?:\d|mon|tue|wed|thu|fri|sat|sun|tomorrow|tonight|noon|midday|bedtime|lunch|next|end)/i.test(body))) return out;
  const w = extractWhen(when || body, now, { loose: true });
  if (!when && w.clock && /^to\s+(?:book|reserve|order|arrange|organise)\b/i.test(body)) return out;
  if (w.date === null && w.minutes === null) return out;
  if (!when && w.clock && new RegExp(`^to\\s+(?:be|leave|go|meet|catch|arrive|come|pick|collect|fetch|drop)\\b`, 'i').test(body)) return out;
  const half = w.doubts.find((d) => /^Is that \d/.test(d.q));
  let day = w.date ?? startOfDay(now);
  out.notBefore = atMinutes(day, w.minutes ?? 8 * 60);
  if (out.notBefore <= now && w.date === null) { day = addDays(day, 1); out.notBefore = atMinutes(day, w.minutes); }
  if (out.notBefore <= now) out.notBefore = null;
  else out.exact = w.clock;
  if (half) out.doubt = half;
  // "Tomorrow" would be wrong by the time they read it.
  if (!when && out.notBefore && (w.clock || startOfDay(out.notBefore) > startOfDay(now)) && /^to\s+\S+/i.test(w.rest)) out.text = w.rest;
  return out;
}

const base = (v) => ({ does: 'do', has: 'have', goes: 'go', is: 'be' }[v.toLowerCase()] || (/(?:sh|ch|ss|x)es$/i.test(v) ? v.slice(0, -2) : /ies$/i.test(v) ? `${v.slice(0, -3)}y` : /[^s]s$/i.test(v) ? v.slice(0, -1) : v));

// ---- The main entry point ----
//
// interpret("ask mum about my black tie", { people, meId, now })
// returns one of:
//   { type: 'relay', kind: 'ask'|'remind'|'tell', to, text, notBefore, urgent }
//   { type: 'event', title, people, start, end, allDay }
//   { type: 'change', op: 'cancel'|'move', about, date, text }  something already in the calendar
//   { type: 'unsure', question, options: [{ label, text }], ask }
//   { type: 'unknown', reason }
export function interpret(input, ctx) {
  const { people, meId, now } = ctx;
  let s = tidy(input, people).replace(/[.!]+$/, '')
    .replace(/^(?:(?:hey|hi|ok|okay|oh|hiya)\s*,?\s+)?(?:jarvis|family os)\b[,:]?\s*/i, '')
    .replace(/[\s,]+(?:please|thanks|thank you|thx|ta|cheers|x+)(?=\s*\??$)/i, '').replace(/[\s,]+(?:please|thanks|thank you|thx|x+)(?=\s*\??$)/i, '').trim();
  if (!s) return { type: 'unknown', reason: 'empty' };
  if (CHAT.test(s.replace(/\?$/, ''))) return { type: 'unknown', reason: 'chat' };
  // "Can you remind me to...?", "please could you add..."
  s = s.replace(/^(?:(?:(?:can|could|would|will)\s+(?:you|u)|please|pls|i(?:['’]d| would) like (?:you )?to|i want (?:you )?to|just|also|and|then|oh|so|quick one|possibly|kindly|maybe|urgent(?:ly)?)[\s,:]+)+(?=\S)/i, '').replace(/,?\s+not\s+(?:on\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/i, '');
  // "I've booked the dentist" is about the dentist.
  s = s.replace(/^(?:i|we)(?:['’]?ve| have)?\s+(?:just\s+)?(?:booked|arranged|made)\s+(?!in\b|it\b|up\b)(?:(?:an?|the|my|our)\s+)?(?=\S)/i, '').replace(/(?:['’]s|\s+(?:is|has been))\s+(?:now\s+)?booked\b/i, '');
  const meAsk = (text) => text.replace(/\?+$/, '').trim();

  const urgent = URGENT.test(input);
  const clean = drop;
  const swap = (w, d) => ({ options: d.options.map((o) => ({ label: o.label, text: s.replace(d.said, o.swap).replace(/\s+/g, ' ') })), w });
  const relay = (kind, to, text, more = {}) => ({ type: 'relay', kind, to, text, notBefore: null, urgent, ...more });
  const askFor = (to, text) => relay('ask', to, text, { plan: planFor(text, ctx) });
  const remind = (to, raw, self) => {
    const text = /^(?:to|about|that)\b/i.test(raw) ? raw : raw;
    const h = holdUntil(text, now);
    if (h.doubt) { const { options } = swap(null, h.doubt); if (options.every((o) => o.text !== s)) return unsure(h.doubt.q, options); }
    let said = h.text;
    if (!/^(?:to|about|that|when|if|of)\b/i.test(said)) said = `${new RegExp(`^(?:${TASK}|${GO})\\b`, 'i').test(said) ? 'to' : /^(?:it|its|it['’]s|he|she|we|i|you|they|there|i['’]m|we['’]re|you['’]re|the\s+\S+\s+(?:is|are)|\S+\s+(?:is|are|has))\b/i.test(said) ? 'that' : 'about'} ${said}`;
    return relay('remind', to, said, { notBefore: h.notBefore, ...(h.exact && { exact: true }), ...(self && { self: true, urgent: false }) });
  };

  // 0. "To-do: ..." and "event: ..." settle it.
  let m = s.match(/^(?:add\s+)?(?:a\s+)?(?:to-?\s?do|task)(?:\s+list)?\s*[:,-]?\s+(?:to\s+)?(.+)$/i) || s.match(/^(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my|the)\s+(?:to-?\s?do|task|jobs?)s?(?:\s+list)?$/i);
  if (m) return remind([meId], `to ${clean(m[1])}`, true);

  // "Don't let me forget to pay the milkman Friday"
  m = s.match(/^(?:don['’]?t (?:let me )?forget|(?:i )?(?:must )?remember|note to self)\s*:?\s+to\s+(.+)$/i);
  if (m) return remind([meId], `to ${clean(m[1])}`, true);

  // 1. Messages: "ask mum about...", "remind Harry to...", "tell dad that...", "let mum know..."
  m = s.match(/^(ask|remind|tell|let|message|text|nudge|chase|warn|get|inform)\s+(?:the\s+|my\s+|our\s+)?(.*)$/i);
  if (m) {
    const verb = m[1].toLowerCase();
    const got = targets(m[2], ctx, verb);
    if (got) {
      const raw = clean(got.rest.trim().replace(/^(?:know\b|and\b|saying\b(?=\s+(?!it|to|so)))?[\s,:–-]*/i, ''));
      const kind = verb === 'ask' || (verb === 'get' && false) ? 'ask' : ['remind', 'nudge', 'chase', 'get'].includes(verb) ? 'remind' : 'tell';
      const get = verb === 'get' && !/^to\s+/i.test(raw);
      if (!raw) return { type: 'unknown', reason: 'relay-empty' };
      if (!get) {
        const self = got.to.length === 1 && got.to[0] === meId;
        // "Remind me every Tuesday to put the bins out" is a repeating entry.
        const often = kind === 'remind' && extractRepeat(raw, now);
        if (often && (often.days.length || extractWhen(often.rest, now, { loose: true }).minutes !== null)) {
          return interpret(`${self ? '' : got.to.map((id) => people.find((p) => p.id === id).name).join(' and ')} ${raw.replace(/\b(?:to|about|that)\s+/i, '')}`, ctx);
        }
        if (kind === 'remind') return remind(got.to, raw, self);
        if (!self) return kind === 'ask' ? askFor(got.to, meAsk(raw)) : relay('tell', got.to, raw);
      }
    } else if (['ask', 'remind', 'tell', 'text', 'message'].includes(verb)) {
      // Someone who isn't in the family app: it's a job for whoever typed it.
      return remind([meId], `to ${clean(s)}`, true);
    }
  }
  // "say happy birthday to Dad"
  m = s.match(/^(?:say|pass on)\s+(.+)\s+to\s+(.+)$/i);
  if (m) { const got = targets(m[2], ctx); if (got && !got.rest.trim()) return relay('tell', got.to, clean(m[1])); }
  // "make sure Harry does his homework"
  m = s.match(/^make sure\s+(?:that\s+)?(?:the\s+)?([\p{L}’']+)\s+([a-z]+)\s+(.+)$/iu);
  if (m) {
    const got = targets(m[1], ctx);
    if (got && got.to[0] !== meId) return remind(got.to, `to ${base(m[2])} ${clean(m[3]).replace(/^to be\b/i, '')}`);
  }

  // "Can Dad pick me up from the station Friday at 5?" is a favour, not a question for the assistant.
  m = s.match(/^(?:can|could|would|will)\s+([\p{L}’']+)\s+(?:please\s+)?(.+?)\??$/iu);
  if (m && new RegExp(`^(?:${FAVOUR}|${TASK})\\b`, 'i').test(m[2])) {
    const p = personByWord(m[1], people, meId);
    if (p && p.id !== meId) return askFor([p.id], `to ${clean(m[2])}`);
    // "Can someone pick me up at 5?"
    if (/^(?:someone|somebody|anyone|anybody|one)$/i.test(m[1])) {
      const grown = people.filter((x) => x.role === 'parent' && x.id !== meId);
      const all = grown.length ? grown : people.filter((x) => x.id !== meId);
      if (all.length === 1) return askFor([all[0].id], `to ${clean(m[2])}`);
      return unsure('Who shall I ask?', [...all.map((x) => ({ label: x.name, text: `ask ${x.name} to ${clean(m[2])}` })), ...(all.length === 2 ? [{ label: 'Both', text: `ask ${all[0].name} and ${all[1].name} to ${clean(m[2])}` }] : [])]);
    }
  }
  // "Can we have pizza on Friday?", "I need a lift to the station at 6"
  m = s.match(/^(?:can|could|may)\s+(i|we)\s+((?:please\s+)?(?:have|go|stay|watch|borrow|come|invite|bring|play|order|do)\b.+?)\??$/i);
  const ride = !m && s.match(/^(?:i|we)\s+(?:need|want)\s+(?:a\s+)?(?:lift|picking up|collecting|taking)\b(.*)$/i);
  if (m || ride) {
    const others = people.filter((x) => x.id !== meId && x.role === 'parent');
    const what = m ? `if ${/^i$/i.test(m[1]) ? 'I' : 'we'} can ${clean(m[2]).replace(/^please\s+/i, '')}` : /lift/i.test(s) ? `to give me a lift${ride[1]}` : /picking|collecting/i.test(s) ? `to pick me up${ride[1]}` : `to take me${ride[1]}`;
    if (others.length) return unsure('Who shall I ask?', [...others.map((x) => ({ label: x.name, text: `ask ${x.name} ${what}` })), ...(others.length === 2 ? [{ label: 'Both', text: `ask ${others[0].name} and ${others[1].name} ${what}` }] : [])]);
  }
  // "Mum can you...", "Dad, can I...", "Harry don't forget your kit"
  m = s.match(/^([\p{L}’']+)[,:]?\s+(?:please\s+)?(?:(can|could|will|would)\s+(?:you|u)\s+(?:please\s+)?(.+?)|(?:can|could|may)\s+(i|we)\s+(.+?)|(?:please\s+)?(?:don['’]?t forget|remember)\s+(.+))\??$/iu);
  if (m) {
    const p = personByWord(m[1], people, meId);
    if (p && p.id !== meId && !/^i$/i.test(m[1])) {
      if (m[3]) return askFor([p.id], `to ${clean(m[3])}`);
      if (m[5]) return askFor([p.id], `if ${m[4].toLowerCase() === 'i' ? 'I' : 'we'} can ${clean(m[5])}`);
      return remind([p.id], /^to\b/i.test(m[6]) ? clean(m[6]) : `about ${clean(m[6])}`);
    }
  }

  // "Mum: tea's ready"
  m = s.match(/^([\p{L}’']+)\s*:\s+(.+)$/iu);
  if (m) {
    const p = personByWord(m[1], people, meId); const w = extractWhen(m[2], now, { loose: true });
    if (p && p.id !== meId && w.date === null && w.minutes === null) return relay('tell', [p.id], clean(m[2]));
  }

  // 2. Something already in the calendar: "cancel the dentist", "football's moved to 5", "no swimming Thursday"
  const change = changeOf(s, ctx);
  if (change) return change;

  // 3. Jobs: "Harry needs to tidy his room", "Harry to take bins out by Friday", "I need to ring the bank"
  m = s.match(/^(.+?)(?:['’]s)?\s+(needs? to|has got to|have got to|has to|have to|got to|gotta|must|should|ought to|to|needs?)\s+(.*)$/i);
  const who = m && targets(m[1], ctx, 'job');
  if (who && !who.rest.trim() && m[3]) {
    const need = /^needs?$/i.test(m[2]);
    const what = clean(m[3]);
    const self = who.to.length === 1 && who.to[0] === meId;
    const w = extractWhen(what, now, { loose: true });
    const dated = w.date !== null || w.minutes !== null;
    const task = new RegExp(`^${TASK}\\b`, 'i').test(what);
    const going = new RegExp(`^${GO}\\b`, 'i').test(what);
    if (need) {
      if (!dated && !APPOINTMENT.test(what) && !/^\w+ing\b/i.test(what) && !/\b(lift|hug|help|break|rest|bath|sleep)\b/i.test(what)) {
        const thing = what.replace(/^(?:some|a|an|new)\s+(?=new\b)/i, '').replace(/^(?:some|an?)\s+/i, '');
        const name = self ? '' : people.find((p) => p.id === who.to[0])?.name;
        return unsure('Where shall I put that?', [
          { label: 'Shopping list', text: `add ${thing}${name && who.to.length === 1 ? ` for ${name}` : ''} to the shopping list` },
          { label: 'My to-dos', text: `to-do: ${self ? `get ${what}` : s}` },
        ]);
      }
      if (!dated) return remind([meId], `to ${self ? `sort out ${what}` : `sort out: ${s}`}`, true);
    } else if (task || !dated) {
      if (task || going || /^(?:needs? to|has to|have to|got to|gotta|must|should|ought to)$/i.test(m[2])) return remind(who.to, `to ${what}`, self);
    }
    // Otherwise it's something with a day in it, which goes in the calendar below.
    const whose = self ? '' : `${m[1]} `;
    if (!need && going) s = `${whose}${what.replace(/^(?:be|go)\s+(?:to\s+)?/i, (x) => (/^be/i.test(x) ? '' : /to\s+$/i.test(x) ? 'going to ' : 'go '))}`;
    else if (!need) s = `${whose}${what}`;
  }

  // "Harry is allergic to nuts": worth remembering, not a job.
  m = s.match(/^(.+?)((?:['’][sm]|\s+(?:is|are|am|was|were|likes?|loves?|hates?|prefers?|can['’]?t|cannot|won['’]?t|doesn['’]?t|don['’]?t|wears?|wants?|knows?|lives?|supports?))\s+.+)$/i);
  if (m && FACT.test(m[2].trim())) {
    const about = targets(m[1], ctx, 'job');
    const w = extractWhen(s, now, { loose: true });
    if (about && !about.rest.trim() && (w.date === null || w.past) && w.minutes === null && !APPOINTMENT.test(m[2].replace(/^\s*is\b/i, '')) ) {
      return unsure('What shall I do with that?', [
        { label: 'Remember it', text: `remember that ${s}` },
        { label: 'Tell everyone', text: `tell everyone ${s}` },
        { label: 'Make it a to-do', text: `to-do: ${s}` },
      ]);
    }
  }

  // "I can't make dinner on Friday": news for the others, not an event.
  if (/^(?:(?:i|we)|[\p{L}’']+)\s+(?:can['’]?t|cannot|won['’]?t)\b/iu.test(s) && targets(s, ctx, 'job')) {
    return unsure('Shall I let everyone know?', [{ label: 'Tell everyone', text: `tell everyone ${s}` }, { label: 'Just a to-do for me', text: `to-do: ${s}` }]);
  }

  // 4. Calendar events: anything with a day or a time in it.
  const odd = s.match(/\bevery\s+(?:(\d+|three|four|five|six|eight)\s+(days|weeks|months|years)|(\d(?:st|nd|rd|th)|first|second|third|last)\s+\w+)\b|\b(first|second|third|fourth|last|1st|2nd|3rd|4th)\s+\w+day\s+(?:of|in)\s+(?:the|every|each)\s+month\b/i);
  if (odd && !/^every (?:2|second)\b/i.test(odd[0])) {
    const rest = s.replace(odd[0], ' ').replace(/\s+/g, ' ').trim();
    return unsure(`I can’t do “${odd[0].toLowerCase()}” yet. What’s closest?`, ['every week', 'every fortnight', 'every month'].map((x) => ({ label: capitalise(x), text: `${rest} ${x}` })), { ask: 'when', rest });
  }
  s = s.replace(/\s+(?:to|in|into|on|onto)\s+(?:the|our|my)\s+(?:family\s+)?(?:calendar|diary)\b/i, ' @cal ').replace(/^(?:put|pop|stick|book|enter|add|schedule|write|note)\b(.*?)\s*@cal\b\s*/i, '$1 ').replace(/\s*@cal\s*/, ' ').trim()
    .replace(/^(?:put|pop|stick|get)\s+(.+?)\s+in\s+(?=(?:for|on)\b)/i, '$1 ').replace(/^(?:add|schedule|create|new event|event|calendar|diary)\b(?:\s+(?:an?|the)\s+(?=\S))?[:\s]*(?=\S)/i, '');
  let together = false;
  let rep = extractRepeat(s, now);
  if (rep?.stops) {
    const before = s.replace(/\s*\b(?:until|till|up to)\s+(?!.*\b(?:until|till|up to)\b).+$/i, '');
    return unsure(`I don’t know when ${rep.stops} is. When does it stop?`, [{ label: 'Keep it going for now', text: before }], { ask: 'when', rest: `${before} until` });
  }
  let w = extractWhen(rep ? rep.rest : s, now, { loose: !!rep });
  // "Take vitamins every day" has no time, so it's a to-do and not a calendar entry.
  if (rep && w.date === null && w.minutes === null && rep.from === null) { rep = null; w = extractWhen(s, now); }
  s = s.replace(/^let['’]?s\s+/i, () => { together = true; return ''; });
  const isTask = new RegExp(`^${TASK}\\b`, 'i').test(s);
  if (w.date === null && w.minutes === null && !rep) {
    // No day or time: keep it as a to-do for the person who typed it,
    // which gets nudged at good moments until it's ticked off.
    const text = clean(s).replace(/^(?:i\s+)?need\s+(?!to\b)/i, 'get ').replace(/^(?:i\s+)?(?:need to|have to|must|should|remember to|don['’]?t forget(?: to)?)\s+/i, '');
    if (!isTask && !/\bevery\b|\bdaily\b/i.test(text) && APPOINTMENT.test(text) && text.split(' ').length <= 7) {
      return unsure(`When is ${/^(?:the|my|our|his|her)\b/i.test(text) || /['’]s\b/.test(text) ? text : /\s/.test(text) ? `“${text}”` : `the ${text}`}?`, [{ label: 'Not sure yet, make it a to-do', text: `to-do: ${text}` }], { ask: 'when', rest: s });
    }
    const one = targets(text, ctx, 'job');
    if (!isTask && one && one.rest.trim() && one.to.some((id) => id !== meId) && !/['’]s\b/.test(text.split(' ')[0])) {
      return unsure('What shall I do with that?', [{ label: 'Remember it', text: `remember that ${s}` }, { label: 'Tell everyone', text: `tell everyone ${s}` }, { label: 'Make it a to-do', text: `to-do: ${s}` }]);
    }
    if (!isTask && !/\s/.test(text)) {
      return unsure(`What shall I do with “${text}”?`, [{ label: 'Shopping list', text: `add ${text} to the shopping list` }, { label: 'My to-dos', text: `to-do: ${text}` }]);
    }
    return relay('remind', [meId], `to ${text}`, { urgent: false, self: true });
  }
  if (w.past) {
    return unsure('That’s already been. When should it be?', [{ label: 'Just remember it', text: `remember that ${s}` }], { ask: 'when', rest: w.rest });
  }
  const doubt = w.doubts[0];
  if (doubt && s.toLowerCase().includes(doubt.said.toLowerCase())) {
    const at = s.toLowerCase().indexOf(doubt.said.toLowerCase());
    return unsure(doubt.q, doubt.options.map((o) => ({ label: o.label, text: `${s.slice(0, at)}${o.swap}${s.slice(at + doubt.said.length)}`.replace(/\s+/g, ' ') })), { ask: 'when', rest: s.replace(doubt.said, ' ').replace(/\s+/g, ' ').trim() });
  }
  // "Book a table for Friday 7pm": is that when it's for, or when to do it?
  const booking = s.match(/^(?:book|reserve|order|arrange|organise|schedule)\s+(?:in\s+)?(?:an?\s+|the\s+)?(.+)$/i);
  if (booking && !rep && !/\b(?:by|before)\b/i.test(s) && (w.clock || w.date > addDays(startOfDay(now), 1))) {
    return unsure('Is that booked already?', [{ label: 'Yes, add it to the calendar', text: booking[1] }, { label: 'No, remind me to do it', text: `to-do: ${s}` }]);
  }
  // "Ring the plumber tomorrow" is a job to bring up tomorrow.
  if (isTask && !rep && !w.clock) return remind([meId], `to ${clean(s)}`, true);

  let day = w.date;
  if (day === null) {
    // Time but no day: today if it hasn't happened yet, otherwise tomorrow.
    day = startOfDay(now);
    if (atMinutes(day, w.minutes) < now) day = addDays(day, 1);
  }
  if (rep?.from) {
    day = rep.from;
    if (rep.days.length) while (new Date(day).getDay() !== rep.days[0]) day = addDays(day, 1);
  }
  if (rep?.repeat === 'weekday') while ([0, 6].includes(new Date(day).getDay())) day = addDays(day, 1);
  // The first of a repeating event shouldn't have been and gone already.
  if (rep && !w.dateSaid.match(/\d/) && w.minutes !== null && atMinutes(day, w.minutes) < now && day === startOfDay(now)) day = addDays(day, { day: 1, week: 7, fortnight: 14 }[rep.repeat] || 0);
  const birthday = /\b(?:birthday|anniversary)$/i.test(w.rest) && !rep;
  let title = titleFrom(w.rest, people, meId);
  if (birthday && /['’]s\s+(?:\S+\s+)?(?:birthday|anniversary)$/i.test(w.rest)) title = w.rest.replace(/^(?:it['’]?s|its|remember|the)\s+/i, '');
  // "Harry birthday 3 June"
  const whose = birthday && /^birthday$/i.test(title) ? findPeople(w.rest, people, meId) : [];
  if (whose.length === 1 && whose[0] !== 'all' && !/\bmy\b/i.test(w.rest)) title = `${people.find((p) => p.id === whose[0]).name}’s birthday`;
  title = capitalise(title).replace(/\b(?:gp|mot|bbq|pe|dt|ict|nhs|diy|rsvp)\b/gi, (x) => x.toUpperCase());
  const people2 = together ? ['all'] : whoIsIt(s, people, meId);
  const allDay = w.minutes === null;
  const start = allDay ? day : atMinutes(day, w.minutes);
  const end = allDay ? w.endDate || addDays(day, 1) : endAt(day, w.minutes, w.endMinutes ?? w.minutes + 60);
  if (title.replace(/\W/g, '').length < 2) {
    return unsure('What’s happening then?', [], { ask: 'what', rest: s });
  }
  const event = { type: 'event', title: title.slice(0, 120), people: people2, start, end, allDay };
  if (birthday && allDay) event.repeat = 'year';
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

// Reads the names at the start of `text`: "mum and dad about..." or "the kids to...".
// Returns { to, rest }, or null if it doesn't start with anyone in the family.
function targets(text, { people, meId }, verb) {
  const all = text.match(/^(?:everyone|everybody|every one|(?:the\s+)?(?:whole\s+)?family|us all|them all)\b/i);
  if (all) return { to: people.filter((p) => p.id !== meId).map((p) => p.id), rest: text.slice(all[0].length) };
  const kids = text.match(/^(?:the\s+|my\s+|our\s+)?(?:kids|children|boys|girls)\b/i);
  if (kids) return { to: kidsOf(people).filter((id) => id !== meId), rest: text.slice(kids[0].length) };
  if (verb === 'job' && /^we\b/i.test(text)) return { to: [meId], rest: text.slice(2) };
  const to = [];
  let rest = text;
  for (let i = 0; i < 6; i++) {
    const m = rest.match(/^(\s*(?:,\s*|&\s*|and\s+|\+\s*)?)([\p{L}’'-]+)/iu);
    if (!m || (i && !m[1])) break;
    const p = i ? personByWord(m[2], people, meId) : personNear(m[2], people, meId);
    if (!p || /['’]s$/.test(m[2]) || /^my$/i.test(m[2]) || (verb !== 'job' && /^i$/i.test(m[2]))) break;
    // "tell Dad I..." and "ask Mum, Harry wants..." stop at the first name unless there's a joining word.
    if (i && !/[,&+]|and/i.test(m[1]) && !/^(?:\s+(?:and\s+)?(?:to|about|if|that|know)\b)/i.test(rest.slice(m[0].length))) break;
    // "tell Mum and Dad's car broke down": the second is part of the message.
    if (i && /^\s+(?:is|are|has|was|wants|needs|will|can)\b/i.test(rest.slice(m[0].length))) break;
    if (!to.includes(p.id)) to.push(p.id);
    rest = rest.slice(m[0].length);
  }
  return to.length ? { to, rest } : null;
}

// "Cancel the dentist", "move football to 5pm", "swimming's off this week".
function changeOf(s, { now }) {
  const out = (op, about, to = '') => {
    const w = extractWhen(about, now, { loose: true });
    return { type: 'change', op, about: w.rest.replace(/^(?:the|my|our|that|this)\s+/i, ''), date: /week/i.test(w.dateSaid) ? null : w.date, minutes: w.minutes, to, text: s };
  };
  let m = s.match(/^(?:cancel|delete|remove|scrap|take)\s+(.+?)(?:\s+(?:from|off|out of)\s+(?:the|our|my)\s+(?:calendar|diary))$/i)
    || s.match(/^(?:cancel|delete|remove|scrap|call off)\s+(?!.*\b(?:list|subscription|membership|direct debit|order|contract)\b)(.+)$/i)
    || s.match(/^(.+?)(?:['’]s| is| has been| got| was)?\s+(?:cancelled|canceled|called off|not happening|not on)\b(.*)$/i)
    || s.match(/^(.+?)(?:['’]s| is)\s+off\b(?!\s+(?:to|school|work|sick|ill))(.*)$/i)
    || s.match(/^no\s+(?!school\b)(.+)$/i);
  if (m) return out('cancel', `${m[1]} ${m[2] || ''}`);
  m = s.match(/^(?:move|change|reschedule|shift|(?:push|bring|put)\s+(?:back|forward)|push|bring|switch)\s+(.+?)\s+(?:back |forward )?(?:from\s+\S+\s+)?(?:to|until|till)\s+(.+)$/i)
    || s.match(/^(.+?)(?:['’]s| is| has been| has)?\s+(?:been\s+)?(?:moved|changed|rescheduled|pushed back|brought forward|put back)\s+(?:from\s+\S+\s+)?(?:to|until|till)\s+(.+)$/i)
    || s.match(/^(.+?)(?:['’]s| is)\s+now\s+((?:at|on|from)\s+.+|\d.+|(?:mon|tues|wednes|thurs|fri|satur|sun)day.*)$/i);
  if (m && /^\d{1,2}$/.test(m[2])) m[2] = `at ${m[2]}`;
  if (m) { const w = extractWhen(m[2], now); if (w.date !== null || w.minutes !== null) return out('move', m[1], m[2]); }
  return null;
}

// What to call it, once the day and time are out.
function titleFrom(rest, people, meId) {
  let t = rest;
  t = t.replace(/^(?:we|i)\s+(?=needs?\b)/i, '').replace(/^let['’]?s\s+/i, '').replace(/\b(dinner|lunch|tea|breakfast|training|practice|match|school|football|swimming)['’]s$/i, '$1');
  for (let i = 0; i < 3; i++) {
    t = t.replace(/^(?:there['’]?s|there is|there are|it['’]?s|it is|don['’]?t forget(?: about)?|remember|fyi|just to say|reminder|note|btw|and|also|that)\b[\s:,–-]*/i, '')
      .replace(/^(?:i|we|he|she|they)(?:['’]?(?:ve|re|m|s|ll)|\s+(?:have|has|am|are|is|will|had))\s+(?:(?:got|have|has|be|also)\s+)*(?=\S)/i, '')
      .replace(/^(?:the|a|an)\s+(?=\S)/i, '');
  }
  const named = stripLeadingNames(t, people, meId).replace(/^(?:(?:has|have)\s+)?booked\s+(?:in\s+)?(?:(?:the|an?)\s+)?(?=\S)/i, '');
  // "Orthodontist Harry"
  const tail = named.match(/^(.*\S)\s+([\p{L}’']+)$/u);
  if (tail && personByWord(tail[2], people, meId) && new RegExp(`(?:${APPOINTMENT.source})$`, 'i').test(tail[1])) return tail[1];
  // "Dinner for Harry", "dentist for Monty": the name is shown beside it already.
  return named.replace(/\s+for\s+([\p{L}’']+)$/iu, (all, w) => (personByWord(w, people, meId) ? '' : all)).replace(/\s*[,:;–-]+$/, '').replace(/\s+at$/i, '').trim();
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
  const end = allDay ? addDays(date, 1) : endAt(date, minutes, endMinutes !== null && endMinutes > minutes ? endMinutes : minutes + 60);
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
  const ONE = `(?:${DAY_RE.replace('(', '(?:')},?\\s+)?\\d{1,2}(?:st|nd|rd|th)?`;
  const PAIR = new RegExp(`(${ONE}(?:\\s*,\\s*${ONE})*)\\s*,?\\s*(?:and|&)\\s*(${ONE})\\s+${MON_RE}\\b`, 'i');
  for (let i = bits.length - 1; i >= 0; i--) {
    const m = bits[i].text.match(PAIR);
    if (m) bits.splice(i, 1, ...[...m[1].split(/\s*,\s*(?=.*\d)/), m[2]].map((d, k) => ({ ...bits[i], text: bits[i].text.replace(m[0], `${d} ${m[3]}`), ...(k && { item: true }) })));
  }
  // "INSET days: Monday 4 January, Friday 12 February", and term tables: "Spring term, 5 January, 25 March".
  const FULL = new RegExp(`(?:${DAY_RE.replace('(', '(?:')},?\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+${MON_RE.replace('(', '(?:')}(?:\\s+20\\d\\d)?(?![\\w:.]*\\d)`, 'gi');
  for (let i = bits.length - 1; i >= 0; i--) {
    const { text } = bits[i];
    const all = [...text.matchAll(FULL)];
    if (all.length < 2 || RANGE.test(text)) continue;
    const gaps = all.slice(1).map((m, k) => text.slice(all[k].index + all[k][0].length, m.index).trim());
    const label = (text.slice(0, all[0].index) + text.slice(all.at(-1).index + all.at(-1)[0].length)).replace(/[\s:,.–-]+$/, '').trim();
    if (label.length < 4) continue;
    if (gaps.every((g) => /^(?:,|and|&|, and)$/i.test(g))) bits.splice(i, 1, ...all.map((m) => ({ text: `${label}: ${m[0]}`, item: true })));
    else if (all.length === 2 && !gaps[0]) {
      const [a, b] = all.map((m) => extractWhen(m[0], now).date);
      if (a === null || b === null || b <= a) continue;
      if (b - a < 60 * DAY) bits.splice(i, 1, { text: `${label}: ${all[0][0].replace(/\s+20\d\d$/, '')} to ${all[1][0]}`, item: true });
      else bits.splice(i, 1, { text: `${label} starts: ${all[0][0]}`, item: true }, { text: `${label} ends: ${all[1][0]}`, item: true });
    }
  }
  const explicit = bits.some((b) => NUM_DATE.test(b.text));
  const today = startOfDay(now);
  const everyone = findPeople(raw, people, meId).filter((p) => p !== 'all');
  const BY_DAY = new RegExp(`\\b(?:by|before|no later than)\\s+(?:this\\s+|next\\s+)?${DAY_RE}\\b`, 'i');
  const out = [];
  let heading = '';

  for (const { text, item } of bits) {
    const last = out[out.length - 1];
    const range = text.match(RANGE);
    const loose = explicit && !NUM_DATE.test(text) && BY_DAY.test(text);
    const dated = explicit ? NUM_DATE.test(text) || loose : extractWhen(text, now).date !== null;
    if (!dated) {
      // A date on a line of its own: this line says what it is.
      if (last?.untitled) {
        const w = extractWhen(text, now);
        const t = tidyTitle(show(w.rest), people, meId);
        if (t.length >= 4) {
          Object.assign(last, { title: t.slice(0, 100), untitled: false });
          if (last.allDay && w.minutes !== null) setTime(last, w, text);
          continue;
        }
      }
      const label = text.match(/^(?:time|when|where|venue|location|place|meet(?:ing)?(?: point)?)\s*[:–-]\s*(.+)$/i);
      const w = extractWhen(text, now);
      const wants = /\b(bring|wear|pack|need(?:s|ed)?|pay|cost|collect(?:ed)?|return)\b/i.test(text);
      const home = /\b(?:returns?|returning|back (?:at|by|in school)|home (?:at|by)|collect(?:ed|ion)?|pick(?:ed)?[ -]?up)\b/i.test(text) && !/\b(?:leav\w+|depart\w*|sett?\w* off|starts?|from)\b/i.test(text);
      if (last && home && w.minutes !== null && !last.deadline) {
        // "The coach returns at 3.45pm" is when it finishes, not when it starts.
        if (!last.allDay && atMinutes(startOfDay(last.start), w.minutes) > last.start) last.end = atMinutes(startOfDay(last.start), w.minutes);
        else last.notes = [last.notes, show(text)].filter(Boolean).join('\n').slice(0, 1000);
      } else if (last && /^(?:where|venue|location|place)\b/i.test(text) && label) last.location = show(label[1]).slice(0, 120);
      else if (last && last.allDay && !last.deadline && w.minutes !== null && (label || /^(?:from\s+)?\d/.test(text) || /\b(starts?|begins?|doors|from|at)\b/i.test(text)) && last.end - last.start <= 1.1 * DAY) setTime(last, w, text);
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
    until ||= w.endDate;
    // The date the letter was written, or something already over.
    if (w.date === null || w.date < today || w.date > today + 330 * DAY) continue;

    const early = text.search(NUM_DATE);
    const listed = item || (early >= 0 && early < 14);
    const deadline = !until && new RegExp(`\\b(?:by|before|no later than|deadline(?: is)?|due)\\s*:?\\s+(?:${DAY_RE},?\\s+)?(?:the\\s+)?\\d{1,2}(?!\\d|\\s*(?:am|pm)\\b|[:.]\\d)`, 'i').test(text) || (!until && BY_DAY.test(text));
    const same = out.find((e) => startOfDay(e.start) === w.date && !e.deadline);
    if (same && !listed && !deadline) {
      if (same.allDay && w.minutes !== null) setTime(same, w, text);
      continue;
    }
    // "The disco is in the hall": what, then where.
    const where = show(w.rest).replace(/[\s:,.–-]+$/, '').match(/^(.{3,}?)\s+(?:is|are|will be)\s+(?:in|at)\s+(?:the|our)\s+([\p{L}’' ]{3,40}?)(?:\s+(?:on|at|from))?$/iu)
      || show(w.rest).match(/^(.{3,}?)\s+(?:is|are|will be)\s+(?:in|at)\s+(\p{Lu}[\p{L}’']*(?:\s+\p{Lu}[\p{L}’']*){0,4})(?=\s*(?:[,.!]|$))/u);
    let title = tidyTitle(where ? where[1] : show(w.rest), people, meId);
    const untitled = title.length < 4 && !heading;
    if (title.length < 4) title = heading || tidyTitle(subject, people, meId) || 'From a letter';
    const allDay = w.minutes === null || deadline;
    const named = findPeople(show(text), people, meId).filter((p) => p !== 'all');
    const e = {
      type: 'event', title: `${deadline ? 'Deadline: ' : ''}${title}`.slice(0, 100), people: named.length ? named : everyone.length ? everyone : [meId],
      start: w.date, end: until || addDays(w.date, 1), allDay: true, location: where ? capitalise(where[2].trim()) : '', notes: '', deadline,
    };
    heading = untitled ? heading : '';
    if (untitled) e.untitled = true;
    // Worth a look before it goes in: "Friday 14 May" when the 14th is a Thursday.
    const wrong = w.doubts?.find((d) => /not a|There’s no/.test(d.q));
    if (wrong) e.check = wrong.q.replace(/ Which .*$/, '');
    else if (loose) e.check = 'It only says the day, so check this is the right week.';
    if (!allDay) setTime(e, w, text);
    // "and is every Thursday until half term"
    const each = !until && !deadline && text.match(new RegExp(`\\b(?:every|each)\\s+(?:week|${DAY_RE})\\b`, 'i'));
    if (each && (!each[1] || dayIndex(each[1]) === new Date(w.date).getDay())) e.repeat = 'week';
    const wants = !deadline && show(text).match(/\b((?:bring|wear|pack)\b[^.]{3,100})/i);
    if (wants) e.notes = capitalise(wants[1]);
    out.push(e);
  }

  for (const [i, e] of out.entries()) {
    if (e.untitled && i && !subject) e.title = out[i - 1].title;
    delete e.untitled;
  }
  // Just the one: the subject line usually says it best.
  if (out.length < 2 && single.type === 'event') {
    const one = out[0];
    return [{ location: '', notes: '', ...single, ...(one && { location: one.location, notes: one.notes, start: one.start, end: one.end, allDay: one.allDay, ...(one.check && { check: one.check }), ...(one.repeat && { repeat: one.repeat }) }), ...(one && !subject && { title: one.title }) }];
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 40);
}

// `text` may say when it finishes too: "leave at 9am and return by 3.30".
function setTime(e, w, text = '') {
  const day = startOfDay(e.start);
  const back = w.endMinutes === null && text.match(/\b(?:return(?:ing|s)?|back|finish(?:es|ing)?|ends?|ending|until|home|collect(?:ion|ed)?)\b[^.\d]{0,20}(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)(?![\d/])/i);
  if (back) {
    let end = extractWhen(`at ${back[1]}`, e.start).minutes;
    if (end !== null && end <= w.minutes && !/am|pm/i.test(back[1])) end += 720;
    if (end > w.minutes && end < 1440) w = { ...w, endMinutes: end };
  }
  e.allDay = false;
  e.start = atMinutes(day, w.minutes);
  e.end = endAt(day, w.minutes, w.endMinutes !== null && w.endMinutes > w.minutes ? w.endMinutes : w.minutes + 60);
}

function tidyTitle(text, people, meId) {
  let t = stripLeadingNames(text.replace(/[*_|]+/g, ' ').replace(/^(?:\w+\s+){1,2}news\s*:\s*/i, '').replace(/^[\s:,.–-]+/, '').replace(/^(?:(?:date|when|day)\s*:|dates?$)\s*/i, '').replace(/^please\s+(?!note|remember|be\b)/i, ''), people, meId);
  t = t.replace(/^(?:please\s+(?:note|remember|be aware)(?:\s+that)?|just a reminder(?:\s+(?:that|about))?|(?:(?:i['’]?m\s+)?just\s+)?(?:to say|to let you know|writing to say|letting you know|a (?:quick )?note to say)(?:\s+that)?|(?:a\s+)?reminder(?:\s+that)?:?|we (?:are|will be) (?:pleased|delighted|excited|holding|having|running)(?:\s+to\s+(?:invite (?:you|everyone|parents|all)(?: \w+){0,3}? to|\w+))?|we (?:have|will have)|there (?:will be|is)|(?:the\s+)?(?:children|pupils|students) (?:will be|are)|(?:this|it) (?:will be|is)|(?:our|the|a|an)\s)\s*/i, '');
  t = t.replace(/^(?:our|the|a|an|also|and|oh|btw)\s+/i, '').replace(/^(?:i|we)(?:['’]ve got| have(?: got)?|['’]ve)\s+(?:(?:the|a|an|my|our)\s+)?(?=\p{L}{3})/iu, '').replace(/^your\s+(?=\p{L}+)/iu, '').replace(/^(?:are )?(?:you|we)(?: all| both)?(?: still)? (?:free|around|coming|on)(?: for| to)?\s+/i, '');
  t = t.replace(/^(?:hi|hello|dear)\b[^,]{0,30},\s*/i, '').replace(/^(?:this is\s+)?(?:just\s+)?(?:confirming|to confirm|confirmation of)\s+(?:your|the)?\s*/i, '');
  t = t.split(/\s+(?:is|are)\s*(?:on\s*)?,|\s*,\s*,|,\s*(?:(?:on|at|in)\s+(?:the|our)\b|£|meet\b|(?:finish|start)$)|\s+(?:is|has|have|are)\s+(?:been\s+)?moved\b/i)[0].replace(/\s+(?:this|next) week$/i, '');
  t = t.replace(/\s+(?:will|are going to)\s+(?=(?:visit|go|perform|walk|swim|sing)\b)/i, ' ').replace(/,\s+(?:leaving|setting off|departing|returning)\b.*$/i, '');
  t = t.replace(/^((?:years?|yr|class|reception|nursery)\b[^,.]{0,20}?)\s+will be\s+(\p{L}+ing\b)/iu, '$1 $2');
  t = t.split(/\s+(?:will|takes place|is being held)\b|\s+and will\b|(?<=\w{3})[.;!?](?:\s|$)|,\s+(?:so|and|when|where|please|which|with|from|starting)\b|\s+(?:so please|please|which|bring|wear)\b/i)[0];
  t = t.replace(/\s+(?:will (?:be|take place|start|begin)|is|takes place|on|at|from|by|before|held|for|be|to)\s*$/i, '').replace(/\s+(?:will (?:be|take place|start|begin)|is|are|takes place)\s*$/i, '');
  t = t.replace(/\s+(?:is|are)\s+(?:back(?: on)?|(?:now )?confirmed|booked)$/i, '').replace(/\s+(?:starts|begins|is back)\s+(?:back|again)\b.*$/i, '');
  t = t.replace(/[\s:,.–-]+$/, '').replace(/\s+/g, ' ').trim();
  return capitalise(t.length > 70 ? `${t.slice(0, 68).replace(/\s+\S*$/, '')}…` : t);
}
