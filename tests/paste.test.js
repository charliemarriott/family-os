// Plans pasted from a chat, or read off a screenshot of a calendar. All made up.
process.env.TZ = 'Europe/London';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPasted, splitChat } from '../js/paste.js';
import { linkIn, cleanUrl } from '../server/feeds.js';

const people = [['mum', 'Mum'], ['dad', 'Dad'], ['sam', 'Sam'], ['kit', 'Kit']].map(([id, name]) => ({ id, name, aliases: [], goodTimes: [] }));
const now = new Date(2026, 11, 31, 15, 20).getTime(); // Thursday
const hm = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const read = (text, extra) => readPasted(text, { people, meId: 'mum', now, ...extra }).map((e) => `${e.title} | ${e.people.join('+')} | ${e.allDay ? hm(e.start).split(' ')[0] : `${hm(e.start)}-${hm(e.end).split(' ')[1]}`}${e.location ? ` | ${e.location}` : ''}${e.repeat ? ` | ${e.repeat}` : ''}${e.check ? ' | check' : ''}`);

test('a WhatsApp chat: the time stamps aren’t plans, and tomorrow is counted from the message', () => {
  assert.deepEqual(read(`[31/12/2026, 14:02:11] Coach Dave: Hi all, training is back on Tuesday 5th January, 6pm at the 3G pitch
[31/12/2026, 14:05:40] Coach Dave: First match is Sunday 10th Jan, 10.30am
[31/12/2026, 14:06:01] Priya: Thanks! Kit will be there`), ['Training | mum | 05/01 18:00-19:00', 'First match | mum | 10/01 10:30-11:30']);
  assert.deepEqual(read('30/12/2026, 18:20 - Jo: Party at ours on Saturday from 7pm\n30/12/2026, 18:21 - Dad left\n30/12/2026, 18:22 - Dad: Great'), ['Party at ours | mum | 02/01 19:00-20:00']);
  assert.deepEqual(read('[18:20, 29/12/2026] Jo: lunch tomorrow at 1pm\n[18:25, 31/12/2026] Jo: dentist tomorrow at 2pm'), ['Dentist | mum | 01/01 14:00-15:00']); // the lunch has been
  assert.deepEqual(read('[31/12/2026, 09:00] Dad: I’ve got the dentist on Monday at 3pm'), ['Dentist | dad | 04/01 15:00-16:00']);
  assert.deepEqual(read('[31/12/2026, 09:00] Jo: Are you free for lunch on Sunday at 1pm?'), ['Lunch | mum | 03/01 13:00-14:00 | check']);
});
test('things that only look like a chat are left alone', () => {
  assert.equal(splitChat('Dear parents,\n12/01/2027, 09:00 - Trip: bring lunch', now), null);
  assert.equal(splitChat('Meet at 9:00: bring boots', now), null);
  assert.equal(splitChat('[1/1/27, 9:05 PM] Jo: hi', now)[0].at, new Date(2027, 0, 1, 21, 5).getTime());
  assert.equal(splitChat('[30/12, 09:05] Jo: hi', new Date(2027, 0, 2).getTime())[0].at, new Date(2026, 11, 30, 9, 5).getTime());
});

const WEEK = ['Dentist | mum | 07/01 09:00-09:30 | High Street', 'Kit swimming | kit | 07/01 16:00-17:00', 'Inset day | mum | 08/01', 'Football match | mum | 09/01 10:00-11:30 | Playing fields'];
test('a calendar shown as a list: finishes and places go with what’s above', () => {
  assert.deepEqual(read('Thursday 7 January\n09:00 Dentist\n09:30 High Street\n16:00 Kit swimming\n17:00\nFriday 8 January\nall-day Inset day\nSaturday 9 January\n10:00 Football match\n11:30 Playing fields\nToday Calendars Inbox'), WEEK);
  assert.deepEqual(read('Thursday 7 January\nDentist 09:00\nHigh Street 09:30\nKit swimming 16:00\n17:00\nFriday 8 January\nInset day all-day\nSaturday 9 January\nFootball match 10:00\nPlaying fields 11:30'), WEEK);
  assert.deepEqual(read('THU 7 JAN\nDentist\n09:00 - 09:30\nHigh Street\nKit swimming\n4 - 5pm\nFRI 8 JAN\nInset day\nall-day\nSAT 9 JAN\nFootball match\n10:00 - 11:30\nPlaying fields'), WEEK);
});
test('a timetable with a name beside every time stays separate', () => {
  const day = 'Monday 11 January\n9:00 Assembly\n10:00 Museum talk';
  assert.deepEqual(read(day), ['Assembly | mum | 11/01 09:00-10:00', 'Museum talk | mum | 11/01 10:00-11:00']);
  assert.deepEqual(read(day, { lines: day }), ['Assembly | mum | 11/01 09:00-10:00 | Museum talk | check']); // from a picture it can't tell, so it asks
});
test('overlapping screenshots don’t add things twice', () => {
  const one = 'Thursday 7 January\n09:00 Dentist\n09:30\n';
  assert.equal(read(one + one).length, 1);
});
test('term dates in a table or a row', () => {
  assert.deepEqual(read('INSET days: Monday 4 January, Friday 12 February\nSpring term 5 January 2027 25 March 2027'), ['INSET days | mum | 04/01', 'Spring term starts | mum | 05/01', 'INSET days | mum | 12/02', 'Spring term ends | mum | 25/03']);
  assert.deepEqual(read('Swimming starts again on Thursday 14th January and is every Thursday until half term.'), ['Swimming | mum | 14/01 | week']);
});

test('the link people can find leads to the calendar', () => {
  const ical = 'https://calendar.google.com/calendar/ical/club%40group.calendar.google.com/public/basic.ics';
  assert.equal(cleanUrl(`https://calendar.google.com/calendar/u/0?cid=${Buffer.from('club@group.calendar.google.com').toString('base64')}`), ical);
  assert.equal(cleanUrl('https://calendar.google.com/calendar/embed?src=club%40group.calendar.google.com&ctz=Europe%2FLondon'), ical);
  assert.equal(cleanUrl(ical), ical);
  assert.throws(() => cleanUrl('https://calendar.google.com/calendar/u/0/r/settings'), /signed in/);
  assert.match(cleanUrl('https://outlook.live.com/owa/calendar/a/b/calendar.html'), /calendar\.ics$/);
  assert.equal(linkIn('<a href="webcal://school.example/cal.ics?a=1&amp;b=2">Subscribe</a>', 'https://school.example/dates'), 'https://school.example/cal.ics?a=1&b=2');
  assert.equal(linkIn('<a href="/feeds/all.ics">Download</a>', 'https://school.example/dates'), 'https://school.example/feeds/all.ics');
  assert.equal(linkIn('<a href="/1.ics">Trip</a><a href="/2.ics">Play</a>', 'https://school.example/dates'), null);
});
