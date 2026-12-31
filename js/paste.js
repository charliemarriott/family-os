// Reads plans out of things people already have: a WhatsApp chat, a screenshot of
// a calendar, or (through parser.js) a school letter. Also used by the server.

import { parseLetter, extractWhen, startOfDay, addDays, atMinutes, endAt, personByWord } from './parser.js';

const HOUR = 36e5;
const DAY = 24 * HOUR;

export function readPasted(raw, ctx) {
  const text = raw.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\u202f\u00a0]/g, ' ');
  const chat = splitChat(text, ctx.now);
  if (chat) return readChat(chat, ctx);
  // A photo's lines as they lay on the page, before sentences were joined back up.
  const list = readAgenda(ctx.lines || text, ctx);
  if (list) return list;
  // Times by themselves in a screenshot of a chat are when each message was sent.
  const stamp = /^\s*\d{1,2}[:.]\d{2}\s*(?:[ap]m)?[\s✓√vVJ/]*$/i;
  const rows = text.split('\n');
  const found = parseLetter(ctx.lines && rows.filter((l) => stamp.test(l)).length > 1 ? rows.filter((l) => !stamp.test(l)).join('\n') : text, ctx);
  // "January 2027" is the top of a page, not a plan.
  return found.filter((e) => !new RegExp(`^${MO}(?: 20\\d\\d)?$`, 'i').test(e.title));
}

// ---------- WhatsApp ----------
// "[31/12/2026, 14:02:11] Jo: Hi", "[14:02, 31/12/2026] Jo: Hi" or "31/12/2026, 14:02 - Jo: Hi".
const DATE = String.raw`(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?`;
const TIME = String.raw`(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?`;
const HEADS = [
  [new RegExp(String.raw`^\s*\[${DATE},?\s+${TIME}\]\s*(?:~\s*)?([^:]{1,60}):\s?(.*)$`, 'i'), 0],
  [new RegExp(String.raw`^\s*${DATE},?\s+${TIME}\s+[-–]\s+(?:~\s*)?([^:]{1,60}):\s?(.*)$`, 'i'), 0],
  [new RegExp(String.raw`^\s*\[${TIME},?\s+${DATE}\]\s*(?:~\s*)?([^:]{1,60}):\s?(.*)$`, 'i'), 3],
];
// "Dad added Jo", "Messages are end-to-end encrypted": stamped like a message, but nobody said it.
const NOTICE = new RegExp(String.raw`^\s*(?:\[${DATE},?\s+${TIME}\]|${DATE},?\s+${TIME}\s+[-–])\s`, 'i');

export function splitChat(text, now) {
  const out = [];
  let quiet = false;
  for (const line of text.split(/\r?\n/)) {
    let m; let swap;
    for (const [re, s] of HEADS) if ((m = line.match(re))) { swap = s; break; }
    if (m) {
      const [d, mo, y] = swap ? [m[4], m[5], m[6]] : [m[1], m[2], m[3]];
      const [h, mi, ap] = swap ? [m[1], m[2], m[3]] : [m[4], m[5], m[6]];
      let year = y ? +y + (+y < 100 ? 2000 : 0) : new Date(now).getFullYear();
      const hour = ap ? (+h % 12) + (/p/i.test(ap) ? 12 : 0) : +h;
      let at = new Date(year, mo - 1, +d, hour, +mi).getTime();
      if (!y && at > now + DAY) at = new Date(--year, mo - 1, +d, hour, +mi).getTime(); // a message from last December
      out.push({ at, from: m[7].trim(), text: m[8] });
      quiet = false;
    } else if (NOTICE.test(line)) quiet = true;
    else if (out.length && !quiet) out[out.length - 1].text += `\n${line}`;
    else if (line.trim() && !out.length) return null; // starts as something else
  }
  return out.length ? out : null;
}

const NOTHING = /^\s*(?:<?(?:media|image|video|audio|sticker|gif|document|contact card)\s+omitted>?|<attached:.*>|this message was deleted\.?|missed (?:voice|video) call.*)\s*$/i;

function readChat(chat, ctx) {
  const out = [];
  for (const m of chat) {
    if (NOTHING.test(m.text)) continue;
    const sender = personByWord(m.from.split(/\s+/)[0].toLowerCase(), ctx.people, null);
    // "Tomorrow" means the day after the message was sent, whenever it's pasted.
    // Someone in the family saying "I" means themselves.
    const found = parseLetter(m.text.replace(/\s*<this message was edited>/i, '').replace(/\p{Extended_Pictographic}\ufe0f?/gu, ''), { ...ctx, meId: sender?.id || sender || ctx.meId, now: Math.min(m.at, ctx.now) });
    for (const e of found) {
      if (e.end <= ctx.now) continue;
      const old = out.find((x) => x.title.toLowerCase() === e.title.toLowerCase() && startOfDay(x.start) === startOfDay(e.start));
      if (old) { if (old.allDay && !e.allDay) Object.assign(old, { start: e.start, end: e.end, allDay: false }); continue; }
      if (/\?\s*$/.test(m.text.trim()) && !e.check) e.check = `${m.from} was asking, so it may not be settled.`;
      out.push(e);
    }
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 40);
}

// ---------- A calendar's own list of what's on ----------
const WD = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
const MO = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const HEAD = new RegExp(`^(?:(today|tomorrow)\\b[\\s·•,–-]*)?(?:${WD}\\b[\\s·•,.–-]*)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+${MO}|${MO}\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:[\\s,]+(\\d{4}))?$`, 'i');
const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?`;
const SPAN = new RegExp(`^${T}\\s*(?:-|–|—|to)\\s*${T}$`, 'i');
const ONE = new RegExp(`^${T}$`, 'i');
const LEAD = /^((?:\d{1,2}[:.]\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm))(?:\s*(?:-|–|—|to)\s*(?:\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?))?)\s*[|·•,–-]?\s+(\S.*)$/i;
const TRAIL = /^(.*\S)\s+((?:\d{1,2}[:.]\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm))(?:\s*(?:-|–|—|to)\s*(?:\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?))?)$/i;
const ALL = /^all[\s-]?day$/i;
// The buttons round the edge of a calendar app.
const BUTTONS = /^(?:(?:today|calendars|inbox(?:\s*\(?\d+\)?)?|search|month|week|day|list|schedule|add|edit)\b\s*)+$/i;

const mins = (h, m, ap) => {
  if (+h > 23 || +(m || 0) > 59 || (ap && +h > 12)) return null;
  return (ap ? (+h % 12) + (/p/i.test(ap) ? 12 : 0) : +h) * 60 + +(m || 0);
};
function times(s) {
  const r = s.match(SPAN);
  if (r) {
    // "9 – 9:30 am" says am once, for both.
    const to = mins(r[4], r[5], r[6]);
    let from = mins(r[1], r[2], r[3] || r[6]);
    if (!r[3] && r[6] && from > to) from = mins(r[1], r[2], /p/i.test(r[6]) ? 'am' : 'pm');
    return from === null || to === null || (!r[2] && !r[5] && !r[3] && !r[6]) ? null : { from, to };
  }
  const o = s.match(ONE);
  if (!o || (!o[2] && !o[3])) return null;
  const from = mins(o[1], o[2], o[3]);
  return from === null ? null : { from, to: null };
}

// Turns one line into what's on it: { day }, or { title, from, to, all }.
function lineOf(text, now) {
  const h = text.match(HEAD);
  if (h) {
    const day = h[1] && !h[2] && !h[5] ? null : extractWhen(`${h[2] || h[5]} ${h[3] || h[4]} ${h[6] || ''}`, now).date;
    if (day !== null) return { day };
  }
  if (ALL.test(text)) return { all: true };
  const alone = times(text);
  if (alone) return alone;
  const all = text.match(/^all[\s-]day[\s|·•]+(.+)$/i) || text.match(/^(.+?)\s+all[\s-]day$/i);
  if (all) return { title: all[1], all: true };
  const lead = text.match(LEAD);
  const a = lead && times(lead[1]);
  if (a) return { ...a, title: lead[2] };
  const trail = text.match(TRAIL);
  const b = trail && !/\b(?:at|from|by|until|till|before|after|and|to)$/i.test(trail[1]) && times(trail[2]);
  if (b) return { ...b, title: trail[1] };
  return { title: text };
}

export function readAgenda(raw, ctx) {
  const texts = raw.split(/\r?\n/).map((x) => x.replace(/^[\s•*·‣▪|]+|[\s|]+$/g, '')).filter((x) => x && !BUTTONS.test(x));
  const lines = texts.map((x) => lineOf(x, ctx.now));
  const start = lines.findIndex((l) => l.day);
  if (start < 0) return null;
  const body = lines.slice(start).filter((l) => !l.day);
  const timed = body.filter((l) => l.from !== undefined || l.all);
  const long = body.filter((l) => l.title && (l.title.length > 60 || /[.!?]$/.test(l.title)));
  if (!timed.length || long.length || timed.length * 3 < body.length) return null;
  // Apple shows the start beside the name, and the finish beside the place or by itself.
  const apple = body.some((l) => l.from !== undefined && l.to === null && !l.title);
  // Every one has a place, so nothing says which lines are places. A guess, and it says so.
  const guess = !apple && ctx.lines && lines.slice(start).every((l, i, a) => l.day || l.all || (l.title && l.from !== undefined && l.to === null && (pairs(a, i))));

  const out = [];
  let day = null; let cur = null; let name = null;
  const put = (title, l) => {
    const allDay = !!l.all;
    cur = {
      type: 'event', title: title.slice(0, 100), allDay, start: allDay ? day : atMinutes(day, l.from),
      end: allDay ? addDays(day, 1) : l.to === null ? atMinutes(day, l.from) + HOUR : endAt(day, l.from, l.to), location: '', notes: '', people: whose(title, ctx),
      open: !allDay && l.to === null ? l.from : null,
    };
    out.push(cur); name = null;
  };
  for (let i = start; i < lines.length; i++) {
    const l = lines[i];
    if (l.day) { day = l.day; cur = null; name = null; continue; }
    const when = l.from !== undefined || l.all;
    if (when && !l.title) {
      // The time a name was waiting for, or when the last thing finishes.
      if (name) put(name, l);
      else if (cur && cur.open !== null && cur.open !== undefined && l.to === null && l.from > cur.open) { cur.end = endAt(day, cur.open, l.from); cur.open = null; }
    } else if (when) {
      if ((apple || guess) && cur && cur.open !== null && l.to === null && !l.all && l.from > cur.open) { cur.end = endAt(day, cur.open, l.from); cur.location = l.title.slice(0, 120); if (guess) cur.check = `is it at ${cur.location}, or is that something separate?`; cur.open = null; name = null; } else {
        if (name && cur && !cur.location) cur.location = name.slice(0, 120);
        put(l.title, l);
      }
    } else {
      if (name && cur && !cur.location) cur.location = name.slice(0, 120);
      name = l.title;
    }
  }
  if (name && cur && !cur.location) cur.location = name.slice(0, 120);
  // Screenshots often overlap, so the same thing can be there twice.
  const fresh = out.filter((e, i) => e.end > ctx.now && out.findIndex((x) => x.title === e.title && x.start === e.start) === i).map(({ open, ...e }) => e);
  return fresh.length ? fresh.slice(0, 60) : null;
}

// Are the timed lines between two days an even number, each pair going forwards?
function pairs(lines, i) {
  let a = i; let b = i;
  while (a > 0 && !lines[a - 1].day && !lines[a - 1].all) a--;
  while (b < lines.length - 1 && !lines[b + 1].day && !lines[b + 1].all) b++;
  const run = lines.slice(a, b + 1);
  return run.length % 2 === 0 && run.every((l, k) => k % 2 === 0 || l.from > run[k - 1].from);
}

function whose(title, { people, meId }) {
  const ids = [...new Set((title.toLowerCase().match(/[\p{L}’'-]+/gu) || []).map((w) => personByWord(w.replace(/['’]s$/, ''), people, meId)).map((p) => p?.id || p).filter(Boolean))].filter((x) => x !== 'all');
  return ids.length ? ids : [meId];
}
