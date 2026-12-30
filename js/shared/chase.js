// When to bring something up again. The app and the server follow the same rules.

import { wall, dayStart } from './recur.js';

const HOUR = 3600e3;

// To-dos keep coming back until they're done. Questions are asked again twice
// at most, and not once the thing they were about has been and gone.
export const canChase = (r, now) => r.status === 'delivered'
  && (r.kind === 'remind' || (r.kind === 'ask' && r.chases < 2 && !(r.action?.start && r.action.start <= now)));

export function chaseGap(r) {
  if (r.kind === 'ask') return (r.action ? 4 : 20) * HOUR;
  // Three hours at first, then only once a day so it never becomes nagging.
  return (r.chases < 3 ? 3 : 20) * HOUR;
}

// "Yes, but..." isn't a plain yes, so that's left for the two of them to sort out.
export const isYes = (reply) => /^(yes|yeah|yep|yup|sure|ok|okay|of course|no problem|no worries|will do|happy to|can do|fine)\b/i.test((reply || '').trim())
  && !/\b(but|unless|if|not|can['’]?t|cannot|won['’]?t|except|instead|late|later)\b/i.test(reply);

// Too late for a yes to do anything: the thing it was about has started.
export const tooLate = (r, now) => {
  const a = r.action;
  // Several lifts at once: there's still time while any of them is to come.
  const until = a?.list?.length ? Math.max(...a.list.map((x) => x.start)) : a?.end ?? a?.start;
  return !!until && until <= now;
};

// "ask Dad if he can take me" was typed about Dad. Dad should read "Can you take me?"
export function asQuestion(text, toName = '') {
  const t = text.trim();
  const them = { mum: 'she', mummy: 'she', dad: 'he', daddy: 'he' }[toName.toLowerCase()];
  const say = (s) => `${s[0].toUpperCase()}${s.slice(1).replace(/[.?!\s]+$/, '')}?`;
  let m = t.match(/^(?:if|whether)\s+(i|we|you|he|she|they)\s+(can|could|should|may|will|would)\s+(.+)$/i);
  if (m) {
    const who = m[1].toLowerCase();
    if (who === 'i' || who === 'we') return say(`${m[2]} ${who === 'i' ? 'I' : 'we'} ${m[3]}`);
    if (who === 'you' || who === them) return say(`${m[2]} you ${m[3]}`);
    return `${t[0].toUpperCase()}${t.slice(1)}`; // someone else: "ask Mum if he can come"
  }
  m = t.match(/^to\s+(?!do\b)([a-z]+\b.*)$/i);
  if (m) return say(`can you ${m[1]}`);
  return `${t[0]?.toUpperCase() || ''}${t.slice(1)}`;
}

// "Tonight" means the night it was written. Read on another day, a reminder just
// drops the word, because it still needs doing, and anything else gets the real day.
const NEAR = /(\s*\b(?:(?:by|for|before|until)\s+)?)\b(?:(today|tonight|tomorrow)(?!['’])(?:\s+(morning|afternoon|evening|night))?|this\s+(morning|afternoon|evening))\b/gi;
export function onTheDay(r, now, tz) {
  const text = r.text.trim();
  if (!r.created) return text;
  const gone = Math.round((dayStart(now, tz) - dayStart(r.created, tz)) / (24 * HOUR));
  if (gone < 1) return text;
  return text.replace(NEAR, (all, before, day, part, thisPart) => {
    const word = day?.toLowerCase();
    const ago = gone - (word === 'tomorrow' ? 1 : 0);
    const bit = (part || thisPart || (word === 'tonight' ? 'night' : '')).toLowerCase();
    if (!ago) return `${before}${bit === 'night' ? 'tonight' : bit ? `this ${bit}` : 'today'}`;
    if (r.kind === 'remind') return '';
    // The day's name reads right whichever way round the sentence is.
    const at = dayStart(r.created, tz, word === 'tomorrow' ? 1 : 0);
    const { wd, d } = wall(at, tz);
    const name = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wd];
    const nth = `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;
    return `${before}${before.match(/\S/) ? '' : 'on '}${name}${ago > 6 ? ` the ${nth}` : ''}${bit && ` ${bit}`}`;
  }).replace(/\s{2,}/g, ' ').trim() || text;
}
