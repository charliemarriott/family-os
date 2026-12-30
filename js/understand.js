// Family OS: works out everything someone asked for in one go.
//
// understand("Harry dentist Thurs 3pm and we need milk", { people, meId, now })
// returns a list, one entry for each thing: { text, r }. `text` is that part as a
// sentence of its own. `r.type` is one of interpret()'s types, or:
//   shop | shop-off { items }, meal { date, title }, countdown { title, date },
//   question, memory (for the assistant)

import { interpret, isQuestion, extractWhen, extractRepeat, startOfDay, addDays, personByWord } from './parser.js';
import { tidy } from './shared/words.js';
import { aisleFor } from './shared/aisles.js';

const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------- Shopping, dinners and countdowns ----------
// Things with an "and" in the middle that are still one thing.
const PAIRS = /\b(fish and chips|mac(?:aroni)? and cheese|salt and vinegar|salt and pepper|cheese and onion|ham and cheese|cheese and ham|cheese and tomato|bread and butter|bubble and squeak|sweet and sour|pie and mash|sausage and mash|bangers and mash|spag(?:hetti)? and meatballs|egg and chips|beans and toast|chicken and mushroom|sage and onion|head and shoulders|m and ms|oil and vinegar crisps|gin and tonic|rice and peas|soup and sandwiches)\b/gi;
export function splitList(s) {
  return s.replace(PAIRS, (m) => m.replace(/ and /i, ' \uE000 ')).split(/\s*(?:,|;|\n|\band\b|&|\s\+\s|\bplus\b)\s*/i)
    .map((x) => x.replace(/\uE000/g, 'and').trim().replace(/^(?:(?:some|a|an|any|more|the|also|get|buy)\s+)+(?=\S)/i, '').replace(/[.!?]+$/, '')).filter(Boolean);
}

const DAYPART = '(?:today|tonight|tomorrow(?: night)?|(?:this\\s+|next\\s+|on\\s+)?(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?(?: night| evening)?)';
const LIST = '(?:the\\s+|our\\s+|my\\s+)?(?:(?:food\\s+|weekly\\s+)?shop(?:ping)?(?:\\s+list)?|list|groceries|basket|trolley)';
const JOB = /^(?:ring|call|phone|pay|email|text|message|book|order|return|renew|cancel|send|post|sort|fix|clean|wash|hoover|tidy|chase|check|sign|print|fill|submit|register|find|reply|charge|water|feed|iron|mow|pack|make|write|finish|speak|talk|arrange|organise|plan|go|take|put|collect|drop|see|visit|meet|leave|be|do|have|decide|discuss|move|change)\b/i;
const NOT_FOOD = /\b(babysitter|plumber|electrician|builder|cleaner|taxi|lift|appointment|plan|holiday|break|chat|talk|present|gift|card for|tickets?|help|time|sleep|rest|new (?:car|house|boiler|sofa)|petrol|diesel|fuel|cash|money|train|bus|passport|prescription)\b/i;
const FOOD_JOB = /\b(?:with|at|out|in|for|round|coming|invited?|friends?|people|guests?|table|reservation|booked|meet(?:ing)?|over)\b/i;

const DISH = /\b(?:pasta(?: bake)?|pizzas?|curry|lasagne?|spag(?:hetti)?(?: bol(?:ognese)?)?|bolognese|carbonara|risotto|stir[- ]?fry|fajitas|tacos|burritos|enchiladas|chilli(?: con carne)?|casserole|stew|soup|omelettes?|burgers?|fish (?:and|&) chips|fish fingers|(?:sausages?|bangers|pie) (?:and|&) mash|mac(?:aroni)? (?:and|&) cheese|(?:shepherd|cottage)['’]?s? pie|toad in the hole|jacket potatoes|jackets|roast(?: (?:chicken|beef|lamb|pork))?|noodles|ramen|salmon|paella|moussaka|leftovers|takeaway|kebabs|hot ?dogs|meatballs|quiche|salad)$/i;

// Returns null if it isn't a household command, so the normal rules run.
export function parseHome(text, ref, people = []) {
  const t = text.trim().replace(/[.!]+$/, '').replace(/\s+(?:please|thanks|ta|x+)$/i, '')
    .replace(/^(?:(?:can|could|would|will) (?:you|u|we)\s+|please\s+|also\s+|and\s+|oh\s+)+/i, '');
  const named = (s) => s.split(/[^\p{L}’']+/u).some((w) => w && personByWord(w, people, '') !== null);
  // "Milk eggs bread" with no commas
  const loose = (x) => { const l = x.split(' '); return l.length > 2 && l.every((w) => aisleFor(w) !== 'Other') ? l : [x]; };
  const shop = (s) => ({ type: 'shop', items: splitList(s).flatMap(loose) });
  const known = (s) => { if (/^(?:i|we)(?:['’]?ve)?\s|[:?]|\b(?:mum|dad|is|was|has|emptied|done|did|finished)\b|['’]s (?:done|empty|full|broken)\b/i.test(s) || named(s)) return false; const l = splitList(s); return l.length > 0 && l.flatMap(loose).every((x) => x.split(' ').length <= 4 && aisleFor(x) !== 'Other'); };
  const dated = (s) => { const w = extractWhen(s, ref, { loose: true }); return w.date !== null || w.minutes !== null; };

  let m = t.match(new RegExp(`^(?:add|put|stick|pop|chuck|get|need)\\s+(.+?)\\s+(?:to|on|onto|in)\\s+${LIST}\\??$`, 'i'));
  if (m && !/\b(?:calendar|diary)\b/i.test(m[1])) return shop(m[1]);
  m = t.match(new RegExp(`^(?:take|remove|delete|cross|tick|scratch|knock)\\s+(.+?)\\s+(?:off|from|off of)\\s+${LIST}$`, 'i')) || t.match(new RegExp(`^(?:take|cross|tick)\\s+off\\s+(.+?)(?:\\s+(?:from|on)\\s+${LIST})?$`, 'i'))
    || t.match(/^(?:(?:i|we)(?:['’]?ve| have)?\s+(?:just\s+|already\s+)?(?:got|bought)(?:\s+(?:plenty of|enough|some))?|(?:just\s+)?(?:got|bought)|don['’]?t need(?: any)?(?: more)?|we don['’]?t need(?: any)?(?: more)?|no more)\s+(.+?)(?:\s+(?:any ?more|now))?$/i);
  if (m && (/^(?:take|remove|delete|cross|tick|scratch|knock)/i.test(t) || known(m[1]))) return { type: 'shop-off', items: splitList(m[1]) };

  m = t.match(/^(?:shopping(?:\s+list)?)\s*[:,–-]?\s+(.+)$/i);
  if (m && !dated(m[1])) return shop(m[1]);
  m = t.match(/^(?:we(?:['’]?re| are)?|i(?:['’]?m| am)?)?\s*(?:have\s+|['’]ve\s+|ve\s+)?(?:nearly\s+|almost\s+|all\s+)?(?:(?:run|ran|running)\s+(?:out of|low on|short of)|out of|low on|short of|need more|need some more)\s+(.+)$/i);
  if (m && !/^time\b|^(?:patience|energy|ideas|petrol|diesel)\b/i.test(m[1])) return shop(m[1]);
  m = t.match(/^((?:we|i)\s+(?:also\s+)?(?:need|want)(?:\s+to\s+(?:buy|get|pick up))?|(?:need|want)(?:\s+to\s+(?:buy|get|pick up))?|buy|get|grab|pick up|add|order)\s+(.+)$/i);
  if (m) {
    const what = m[2].replace(/\s+(?:(?:on|from)\s+(?:your|the|my)\s+way(?:\s+home)?|from\s+(?:the\s+)?(?:shops?|supermarket|co-?op|tesco|aldi|lidl|asda|sainsbury['’]?s|morrisons|waitrose|m&s))$/i, '');
    if (known(what) && !NOT_FOOD.test(what)) return shop(what);
    const list = splitList(what);
    // Some of it is food, so the rest of the list probably belongs there too.
    if (list.length > 1 && !dated(what) && !JOB.test(what) && !NOT_FOOD.test(what) && list.some((x) => aisleFor(x) !== 'Other') && list.every((x) => x.split(' ').length <= 4 && !JOB.test(x))) return shop(what);
    if (!dated(what) && !JOB.test(what) && !/^to\b/i.test(what) && !NOT_FOOD.test(what) && !/^(?:up|out|in|on|ready|better|well|home|back|dressed|rid)\b/i.test(what) && !/\b(?:to|for|his|her|my)\b/i.test(what) && !named(what) && !/^(?:mum|dad)\b/i.test(what)) {
      if (/^(?:buy|grab)\b|\b(?:buy|get|pick up)$/i.test(m[1])) return shop(what);
      if (/^(?:add|(?:we |i )?(?:also )?need)/i.test(m[1]) && list.every((x) => x.split(' ').length <= 4)) {
        return { type: 'unsure', question: 'Is that for the shopping list?', options: [{ label: 'Shopping list', text: `add ${what} to the shopping list` }, { label: 'My to-dos', text: `to-do: get ${what}` }] };
      }
    }
  }
  const meal = (when, title) => {
    const w = when ? extractWhen(when, ref, { loose: true }) : { date: startOfDay(ref) };
    const name = title.replace(/^(?:is|will be|we['’]?re having|having|let['’]?s have|it['’]?s)\s+/i, '').replace(/^(?:some|a)\s+/i, '').replace(/[.!]+$/, '').trim();
    return w.date === null || !name ? null : { type: 'meal', date: w.date, title: name };
  };
  const elders = /\b(?:gran|grandad|granny|nan|nana|grandma|grandpa|auntie?|uncle|cousins?)\b/i;
  const food = (x) => x.split(/\s+/).length <= 7 && !FOOD_JOB.test(x.replace(/^(?:a|some)\s+/i, '')) && !elders.test(x) && !/^(?:book|cancel|what|who|when|where|how|ask|tell|remind|is|are|cook|make|get|buy|need|no)\b/i.test(x) && !/\b\d{1,2}(?::\d\d)?\s*(?:am|pm)\b|\bat \d|\b(?:hours?|hrs?|min(?:ute)?s?)\s+(?:later|earlier)\b|^(?:is\s+)?(?:(?:going to be|running|a bit|very|really)\s+)*(?:late|later|early|earlier|ready|cancelled|sorted|done|made|bought)\b/i.test(x) && !/^\w+['’]s$/i.test(x);
  m = t.match(new RegExp(`^(?:the\\s+)?(?:dinner|tea|supper)\\s+(?:for\\s+)?(?:on\\s+)?(${DAYPART})\\s*(?:is|will be|:|-|–|=)?\\s+(.+)$`, 'i'))
    || t.match(new RegExp(`^(${DAYPART})(?:['’]s)?\\s+(?:dinner|tea|supper)\\s*(?:is|will be|:|-|–|=)?\\s+(.+)$`, 'i'));
  if (m && food(m[2])) return meal(m[1], m[2]);
  // "Dinner boxing day leftovers", "tea 3rd jan curry": any other day we know
  m = t.match(/^(?:dinner|tea|supper)\s+(?:for\s+|on\s+)?(.+)$/i);
  if (m && !dated(m[1].split(' ')[0])) {
    const words = m[1].split(' ');
    for (let i = 2; i < words.length && i <= 3; i++) {
      const w = extractWhen(words.slice(0, i).join(' '), ref);
      if (w.date !== null && w.minutes === null && !w.rest && !w.doubts.length && food(words.slice(i).join(' '))) return meal(words.slice(0, i).join(' '), words.slice(i).join(' '));
    }
  }
  m = t.match(new RegExp(`^(?:the\\s+)?(?:dinner|tea|supper)\\s*(?:is|:|-|–|=)\\s*(.+?)(?:\\s+(${DAYPART}))?$`, 'i'));
  if (m && food(m[1])) return meal(m[2], m[1]);
  m = t.match(new RegExp(`^(?:(?:let['’]?s|shall we|we(?:['’]?re| are|['’]?ll| will)?|i(?:['’]?m| am))?\\s*(?:have|having|do|doing|making|cooking)\\s+)?(.+?)\\s+for\\s+(?:our\\s+)?(?:dinner|tea|supper)(?:\\s+(${DAYPART}))?$`, 'i'))
    || t.match(new RegExp(`^(?:(?:let['’]?s|shall we|we(?:['’]?re| are|['’]?ll| will)?|i(?:['’]?m| am))?\\s*(?:have|having|do|doing|making|cooking)\\s+)?(.+?)\\s+(${DAYPART})\\s+for\\s+(?:dinner|tea|supper)$`, 'i'));
  if (m) {
    const turned = /for\s+(?:dinner|tea|supper)$/i.test(t) && m[2] && new RegExp(`${DAYPART}\\s+for`, 'i').test(t);
    if (food(m[1])) return meal(turned || m[2] ? m[2] : null, m[1]);
  }

  // "Pasta tonight", "Friday pizza"
  m = t.match(new RegExp(`^(?:(?:let['’]?s have|(?:we(?:['’]?re| are)\\s+)?having|we(?:['’]?ll| will) have)\\s+)?(.+?)\\s+(${DAYPART})$`, 'i'));
  if (!m) { const back = t.match(new RegExp(`^(${DAYPART})\\s+(.+)$`, 'i')); if (back) m = [t, back[2], back[1]]; }
  if (m && !/^(?:can|could|may|shall)\b/i.test(text.trim()) && DISH.test(m[1]) && food(m[1]) && !named(m[1])) return meal(m[2], m[1]);

  m = t.match(/^(?:start\s+a\s+|add\s+a\s+)?(?:countdown|count\s+down)(?:\s+to|\s+for|\s+until)?\s*:?\s+(.+)$/i);
  if (m) {
    const w = extractWhen(/^christmas$/i.test(m[1]) ? 'christmas day' : m[1], ref);
    if (w.date === null || w.date <= startOfDay(ref) || w.past) return { type: 'unsure', question: `What date is ${m[1]}?`, options: [], ask: 'when', rest: t };
    if (w.doubts.some((d) => !/^Is that/.test(d.q))) { const d = w.doubts[0]; return { type: 'unsure', question: d.q, options: d.options.map((o) => ({ label: o.label, text: t.replace(d.said, o.swap) })) }; }
    return { type: 'countdown', title: capital((w.rest || m[1]).replace(/^(?:the|our|my)\s+/i, '')), date: w.date };
  }
  // Just "milk", or "milk, eggs, bread"
  if (known(t) && !JOB.test(t) && !dated(t)) return shop(t);
  return null;
}

// ---------- Several things at once ----------
const DAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?';
const VERBS = 'ask|remind|tell|let|text|message|nudge|add|buy|ring|call|phone|book|pay|order|cancel|email|renew|send|post|sort|fix|check|move|make sure|don[’\']?t forget|remember that|note that|countdown|we need|we[’\']?re out of|we[’\']?ve run out of|i need|i have to|need|put|get|pick up|collect|wash|clean|tidy|hoover|water|feed|find|chase|print|sign|return|can you|could you|please';
const NEW = new RegExp(`^(?:please\\s+|also\\s+|then\\s+|can you\\s+|could you\\s+)*(?:${VERBS})\\b`, 'i');
const RELAY = /^(?:please\s+|also\s+|can you\s+|could you\s+)*(?:ask|remind|tell|let|text|message|nudge|make sure|get)\s+/i;

const name0 = (w, { people, meId }) => !!w && !!personByWord(w, people, meId);

// Splits "Harry dentist Thursday 3pm and remind Dad to get petrol" into its parts,
// carrying over a name or a day that was only said once.
export function splitRequests(input, ctx) {
  const { people, meId, now } = ctx;
  // "...at 5? Urgent" belongs to what came before it.
  input = input.replace(/[.!?]+\s+(?:it[’']?s\s+|this is\s+)?(?:really\s+|very\s+)?(urgent|asap)[.!]*$/gim, ' $1');
  const text = input.replace(/^(.+?),?\s+((?:tell|text|message)\s+[\p{L}’']+|let\s+[\p{L}’']+\s+know)[.!]*$/iu, (all, a, b) => (RELAY.test(a) || !name0(b.split(/\s+/)[1], ctx) || /\b(?:and|to|will|can|you|i|don[’']?t)$/i.test(a) || extractWhen(a, now, { loose: true }).date !== null && !/late/i.test(a) ? all : `${b.replace(/\s+know$/i, '').replace(/^let/i, 'tell')} ${a}`)).split(/\n+/).map((l) => tidy(l.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, ''), people)).filter(Boolean).join('\n');
  const name = (w) => !!w && !!personByWord(w, people, meId) && !/^(?:me|my|i)$/i.test(w);
  const first = (s) => s.match(/^[\p{L}’']+/u)?.[0] || '';
  const read = (s) => { const w = extractWhen(s, now, { loose: true }); return { ...w, dated: w.date !== null || w.minutes !== null, bare: !w.rest.replace(/\b(?:and|also|then)\b/gi, '').replace(/[\W_]/g, '') }; };
  const command = (s) => NEW.test(s) || (name(first(s)) && /^\S+\s+(?:to|needs?|has to|should|must|can you|don[’']?t)\s/i.test(s)) || parseHome(s, now, people)?.type === 'meal';

  const out = [];
  for (const line of text.split('\n')) {
    // Every place it might split. Then join back anything that isn't a request by itself.
    const bits = line.replace(new RegExp(`\\b(${DAY})\\s+(?=${DAY}(?:\\s+${DAY})*\\b)`, 'gi'), '$1 and ').replace(PAIRS, (m) => m.replace(/ and /i, ' \uE000 ')).split(/((?<=[a-z0-9)’'][.!?])\s+(?=\S)|\s*;\s*|(?<=[a-z])\s+[-–]\s+(?=[a-z])|\s*,\s*(?:and\s+|then\s+|also\s+|plus\s+)*(?=\S)|\s+(?:and then|and also|and|then|also|plus|&)\s+)/i).map((x) => x?.replace(/\uE000/g, 'and'));
    const parts = [{ text: bits[0], sep: '' }];
    for (let i = 1; i < bits.length; i += 2) {
      const sep = bits[i]; const right = bits[i + 1];
      if (right === undefined) continue;
      const last = parts[parts.length - 1];
      const stop = /[.!?;]|^\s*$/.test(sep) || /[.!?]$/.test(last.text);
      const join = () => { last.text += sep + right; };
      const L = read(last.text); const R = read(right);
      const leftRelay = RELAY.test(last.text) && interpret(last.text, ctx).type === 'relay';
      const leftHome = parseHome(last.text, now, people);
      const leftMemory = /^(?:please\s+)?(?:remember|note)\s+that\b/i.test(last.text);
      // "Harry and Monty need to...", "ask Mum and Dad to...": still listing names.
      const justNames = last.text.replace(RELAY, '').split(/[\s,&]+/).filter((w) => w && !/^(?:and|the|please)$/i.test(w));
      if (justNames.every((w) => name(w)) && !stop) join();
      else if (/[-–]/.test(sep) && (R.bare || !command(right))) join();
      else if (isQuestion(last.text, people, meId) && !stop) join();
      else if (L.dated && !R.dated && /^(?:(?:he|she|they)\s+)?(?:needs|bring|wear|take|must bring|has to bring)\b/i.test(right) && !leftRelay && !leftHome) last.notes = [last.notes, capital(right)].filter(Boolean).join('. ');
      else if (RELAY.test(right) && interpret(right, ctx).type === 'relay' && !(leftRelay && /^get\b/i.test(right))) parts.push({ text: right });
      else if (leftRelay || leftMemory) {
        // "tell Mum I'm at Sam's and I'll be back at 6" is all one message.
        const job = name(first(right)) && /^\S+\s+(?:to|needs? to|has to)\s/i.test(right);
        if (job || (stop && !leftMemory && command(right)) || (NEW.test(right) && /^(?:we need|we[’']?re out|we[’']?ve run|add|remember that|countdown|dinner|cancel)\b/i.test(right))) parts.push({ text: job && leftRelay ? `remind ${right}` : right });
        else join();
      } else if (leftHome && leftHome.type !== 'meal' && !command(right) && !R.dated) join(); // the rest of a shopping list
      else if (extractRepeat(last.text, now) && L.minutes === null && extractWhen(right.replace(/\b(?:until|till|up to|starting|from|for)\b.*$/i, '').replace(/days\b/gi, 'day'), now, { loose: true }).rest === '') join(); // "Mondays and Wednesdays"
      else if (/\bfrom$|\bbetween\b[^,]*$/i.test(last.text)) join();
      else if (stop) {
        // A sentence about the thing before it goes with it.
        if (L.dated && !R.dated && !command(right) && !parseHome(right, now, people) && !isQuestion(right, people, meId)) last.notes = [last.notes, right].filter(Boolean).join(' ');
        else parts.push({ text: right });
      } else if (/^(?:meet|arrive|be there|leave|doors|kick[ -]?off|starts?|finish(?:es)?|ends)\b/i.test(right) && L.dated && R.date === null) last.notes = [last.notes, capital(right)].filter(Boolean).join('. ');
      // "off to London Tuesday, back Wednesday"
      else if (/^(?:back|home|return(?:ing)?|coming (?:back|home))\b/i.test(right) && L.date !== null && R.date !== null && L.minutes === null && R.minutes === null && L.dateSaid) last.text = last.text.replace(L.dateSaid, `${L.dateSaid.replace(/^on\s+/i, '')} to ${R.dateSaid.replace(/^on\s+/i, '')}`);
      else if (command(right) && !(L.bare || !last.text.trim())) parts.push({ text: right });
      else if (R.bare && R.dated && L.dated && L.date !== null && R.date !== null) parts.push({ text: right, same: true }); // "football Tuesday and Thursday 4pm"
      else if (R.dated && !R.bare && L.dated && !L.bare && L.rest.replace(/\b(?:and|the|a)\b/gi, '').trim().split(' ').some((x) => !name(x.replace(/[’']s$/, '')))) parts.push({ text: right, share: true });
      else if (R.dated && !R.bare && !L.dated && leftHome) parts.push({ text: right });
      else if (parseHome(right, now, people)?.type === 'shop' && L.dated && !leftHome && /^(?:we|i|buy|need|get|out of)\b/i.test(right)) parts.push({ text: right });
      else join();
    }

    // Fill in what was only said once.
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i]; const prev = parts[i - 1];
      const L = read(prev.text); const R = read(p.text);
      if (p.same) {
        // "football Tuesday and Thursday 4pm": same thing, same time, each day.
        let first = i - 1;
        while (parts[first].same) first -= 1;
        const run = [first];
        for (let j = first + 1; parts[j]?.same; j++) run.push(j);
        const got = run.map((j) => ({ part: parts[j], w: read(parts[j].text) }));
        const timed = got.find((x) => x.w.minutes !== null);
        const time = timed ? timed.part.text.replace(timed.w.dateSaid, ' ').replace(timed.w.rest, ' ').trim() : '';
        const title = got[0].w.rest;
        for (const x of got) x.part.text = `${title} ${x.w.dateSaid} ${time}`;
        i = run.at(-1);
      } else if (p.share) {
        const who = prev.text.match(/^([\p{L}’']+?)(?:[’']s)?(?:\s+(?:and|&)\s+([\p{L}’']+))?\s+(?:has|have|got|is|are)?\s*/iu);
        if (R.date === null && L.date !== null && L.dateSaid) p.text += ` ${L.dateSaid}`;
        if (L.date === null && R.date !== null && R.dateSaid) prev.text += ` ${R.dateSaid}`;
        const named = p.text.split(/\s+/).some((w) => name(w.replace(/[^\p{L}’'].*$/u, '')) || /^(?:we|i|everyone|kids|i[’']m|my)$/i.test(w));
        if (who && name(who[1]) && !named) p.text = `${who[1]}${who[2] && name(who[2]) ? ` and ${who[2]}` : ''} ${p.text}`;
      }
    }
    out.push(...parts);
  }
  return out.map((p) => ({ text: p.text.replace(/^[\s,;:]+|[\s,;]+$/g, '').replace(/\s+/g, ' '), ...(p.notes && { notes: p.notes }) })).filter((p) => p.text).slice(0, 12);
}

// One part on its own.
export function read(text, ctx) {
  if (/^(?:please\s+)?(?:remember|note|don[’']?t forget)\s+that\b/i.test(text)) return { type: 'memory' };
  const q = isQuestion(text, ctx.people, ctx.meId);
  if (!q || /^(?:can|could|shall) we (?:add|have|get|buy)\b/i.test(text)) {
    const home = parseHome(text, ctx.now, ctx.people);
    if (home) return home;
  }
  const r = interpret(text, ctx);
  // "Can Dad pick me up at 5?" is one to pass on.
  if (q && !(r.type === 'relay' && !r.self) && !(r.type === 'unsure' && /^Who shall/.test(r.question))) return { type: 'question' };
  return r;
}

export function understand(input, ctx) {
  return splitRequests(input, ctx).map((p) => {
    // "Remember the wifi code is on the fridge" is a fact, not a job to do.
    const fact = p.text.match(/^(?:please\s+)?remember\s+((?!to\b|that\b|when\b|if\b|how\b).+?\s(?:is|are|lives?|likes?|hates?|can['’]?t|doesn['’]?t|takes?|wears?)\s.+)$/i);
    if (fact) { const w = extractWhen(fact[1], ctx.now); if (w.date === null && w.minutes === null) return { text: `remember that ${fact[1]}`, r: { type: 'memory' } }; }
    const r = read(p.text, ctx);
    if (p.notes && r.type === 'event') r.notes = p.notes;
    return { text: p.text, r };
  });
}

// Puts a typed answer together with what was being asked about.
export function withAnswer(r, answer) {
  return r.ask === 'what' ? `${answer} ${r.rest}` : `${r.rest} ${/^\d{1,2}$/.test(answer.trim()) ? 'at ' : ''}${answer}`;
}
