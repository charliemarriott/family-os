// Tidies up what someone typed or said before the rules read it: misspelt days,
// "tmrw", "half 3", "3 o'clock" and so on. Everything else is left in their words.

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'august', 'september', 'october', 'november', 'december'];
const FIX = {
  tmrw: 'tomorrow', tmr: 'tomorrow', tmw: 'tomorrow', tmoro: 'tomorrow', tomoz: 'tomorrow', tomoro: 'tomorrow', '2moro': 'tomorrow', '2morrow': 'tomorrow', '2mrw': 'tomorrow',
  '2nite': 'tonight', tonite: 'tonight', '2night': 'tonight', '2day': 'today', wkend: 'weekend', wknd: 'weekend', nxt: 'next', evry: 'every', evey: 'every',
  appt: 'appointment', apt: 'appointment', appointmnt: 'appointment', apointment: 'appointment', appointment: 'appointment', bday: 'birthday', 'b-day': 'birthday', birtday: 'birthday', brithday: 'birthday', birthdy: 'birthday',
  dentits: 'dentist', dentst: 'dentist', denist: 'dentist', docs: 'doctors', dr: 'doctor', drs: 'doctors', remnd: 'remind', remid: 'remind', remeber: 'remember', rember: 'remember', shoping: 'shopping', shpping: 'shopping',
  pls: 'please', plz: 'please', plse: 'please', footie: 'football', footbal: 'football', swiming: 'swimming', xmas: 'christmas', chrismas: 'christmas', christmass: 'christmas', calender: 'calendar', calandar: 'calendar', shd: 'should', hav: 'have', im: 'I’m', ive: 'I’ve',
};
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const PAST = { five: 5, ten: 10, twenty: 20, 'twenty five': 25, 'twenty-five': 25 };
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12 };
// Real words that are one slip away from a day, a month or somebody's name.
const REAL = new Set('sundae sundaes monty money month months mandy sandy sunny marry carry hurry sorry worry party parry berry ferry cherry hairy dairy angst match marches friend friends friendly holiday friary many mini mind some same sat saturate sad sum sun him her here there where when that this then them they than what have been from with your good lunch dinner time home work school today please about'.split(' '));

// How many slips apart two words are: a letter wrong, missing, extra or swapped.
export function slips(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function fixWord(word, names) {
  const w = word.toLowerCase();
  if (names.includes(w)) return word;
  if (Object.hasOwn(FIX, w)) return FIX[w];
  if (w.length < 5 || REAL.has(w) || DAYS.includes(w) || MONTHS.includes(w)) return word;
  const plural = /s$/.test(w);
  if (plural && DAYS.includes(w.slice(0, -1))) return word;
  for (const stem of plural ? [w.slice(0, -1), w] : [w]) {
    const day = DAYS.find((d) => d[0] === stem[0] && slips(stem, d) <= (d.length > 6 ? 2 : 1));
    if (day) return day + (stem === w ? '' : 's');
  }
  if (w === 'tomorow' || (w[0] === 't' && w.length > 6 && slips(w, 'tomorrow') <= 2)) return 'tomorrow';
  return MONTHS.find((m) => m.length > 5 && m[0] === w[0] && slips(w, m) <= (m.length > 7 ? 2 : 1)) || word;
}

// Someone's name spelt slightly wrong, where a name was expected ("tell Hary").
export function nearName(word, names) {
  const w = word.toLowerCase();
  if (w.length < 4 || REAL.has(w)) return null;
  const near = names.filter((n) => n.length > 3 && slips(w, n) === 1);
  return near.length === 1 ? near[0] : null;
}

// Ways of saying a time, turned into digits.
export function clock(text) {
  const past = (h, m, ap = '') => `at ${h}:${String(m).padStart(2, '0')}${ap}`;
  const to = (h, m, ap = '') => past(h === 1 ? 12 : h - 1, 60 - m, ap);
  const H = `(\\d{1,2}|${Object.keys(NUM).join('|')})(?![:.\\d])\\b(?:\\s*o['’]?\\s?clock\\b)?(?:\\s*(am|pm)\\b)?`;
  const num = (x) => NUM[x.toLowerCase()] || +x;
  const ok = (x) => num(x) >= 1 && num(x) <= 12;
  const AT = '(?:\\b(?:at|for|around|about)\\s+)?\\b';
  return text
    .replace(/(\d)\s*([ap])\.\s?m\b\.?/gi, '$1$2m')
    .replace(/\s@\s*(?=\d)/g, ' at ')
    .replace(new RegExp(`${AT}half\\s+(?:past\\s+)?${H}`, 'gi'), (all, h, ap) => (ok(h) ? past(num(h), 30, ap) : all))
    .replace(new RegExp(`${AT}quarter\\s+(past|to)\\s+${H}`, 'gi'), (all, w, h, ap) => (ok(h) ? (w.toLowerCase() === 'to' ? to : past)(num(h), 15, ap) : all))
    .replace(new RegExp(`${AT}(twenty[ -]five|five|ten|twenty|20|25)(\\s+min(?:ute)?s?)?\\s+(past|to)\\s+${H}`, 'gi'), (all, m, x, w, h, ap) => (ok(h) ? (w.toLowerCase() === 'to' ? to : past)(num(h), PAST[m.toLowerCase()] || +m, ap) : all))
    .replace(/\b(at|from|until|till|by|before|after)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s+(thirty|fifteen|forty[ -]five))?(?=\s*(?:$|[,.;!?]|am\b|pm\b|o['’]?\s?clock|on\b|in the\b|and\b|to\b|this\b|for\b|with\b|tomorrow\b|tonight\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day))/gi,
      (all, p, h, m) => `${p} ${NUM[h.toLowerCase()]}${m ? { t: ':30', f: /^fif/i.test(m) ? ':15' : ':45' }[m[0].toLowerCase()] : ''}`)
    .replace(/\b(?:at\s+|around\s+|about\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*o['’]?\s?clock\b/gi, (all, h) => `at ${num(h)}`)
    .replace(/\b(?:at\s+|around\s+|about\s+)?(\d{1,2}(?:[:.]\d{2})?)\s*-?ish\b/gi, 'at $1')
    .replace(/\b(\d{1,2}(?:[:.]\d{2})?)\s+in the (morning|afternoon|evening)\b/gi, (all, h, p) => `${h}${/^m/i.test(p) ? 'am' : 'pm'}`)
    .replace(/\b(?:at\s+)?(?:around|about|roughly|approx\.?)\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)(?=\s*(?:$|[,.;!?]|on\b|tomorrow\b|tonight\b))/gi, 'at $1')
    .replace(/\bbetween\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s+and\s+(?=\d)/gi, '$1 to ')
    .replace(/\b(at|from|by)\s+([01]\d|2[0-3])([0-5]\d)\b(?!\s*(?:am|pm))/gi, '$1 $2:$3')
    .replace(/\b([01]?\d|2[0-3])([0-5]\d)\s*(?:hrs|hours)\b/gi, '$1:$2')
    .replace(/\b(1[0-2]|0?[1-9])([0-5]\d)\s*(am|pm)\b/gi, '$1:$2$3');
}

export function tidy(text, people = []) {
  const names = people.flatMap((p) => [p.name, ...(p.aliases || [])]).map((x) => x.toLowerCase());
  const months = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
  return clock(text.trim().replace(/[\u2018\u2032`]/g, '’').replace(/\s+/g, ' ')
    .replace(/[\p{L}\d][\p{L}\d’'-]*/gu, (w) => fixWord(w, names))
    .replace(new RegExp(`\\b(?:the\\s+)?(${Object.keys(ORD).join('|')})\\s+(?:of\\s+)?(?=${months}\\b)`, 'gi'), (all, w) => `${ORD[w.toLowerCase()]} `)
    // "Harrys dentist" and "mums birthday"
    .replace(/\b([a-z]+)s\b(?=\s+[a-z\d])/gi, (all, w) => (names.includes(w.toLowerCase()) && !names.includes(all.toLowerCase()) ? `${w}’s` : all)));
}
