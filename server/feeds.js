// Linked calendars: the server reads a calendar's private address every few
// hours and copies what it finds into the family calendar, so nobody types it in.

import https from 'node:https';
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import ICAL from 'ical.js';
import { query, transaction } from './db.js';
import { Refused } from './family.js';
import { allowedOrigin } from './auth.js';
import { fromWall } from '../js/shared/recur.js';
import { same } from '../js/backend/sync.js';

const TZ = 'Europe/London';
const DAY = 864e5;
export const STALE = 3 * 3600e3; // look again after three hours
const MOST = 1000;               // events from one calendar
const BIGGEST = 5e6;             // bytes
const LONGEST = 8000;            // ms spent working out one calendar's repeats

// ---------- Fetching, carefully ----------
// Someone could paste the address of a private machine, so anything that isn't
// on the public internet is refused, including after a redirect.
const inside4 = new BlockList(); const inside6 = new BlockList(); // kept apart: Node treats every IPv4 address as part of ::ffff:0:0/96
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['192.0.2.0', 24], ['192.88.99.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) inside4.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside6.addSubnet(ip, bits, 'ipv6');
export const isPublic = (ip) => (isIP(ip) === 4 ? !inside4.check(ip, 'ipv4') : isIP(ip) === 6 && !inside6.check(ip, 'ipv6'));

const safeLookup = (host, opts, done) => lookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return done(err);
  if (!list.length || list.some((a) => !isPublic(a.address))) return done(new Error('not a public address'));
  return opts.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

export function cleanUrl(text) {
  let u;
  try { u = new URL(String(text).trim().replace(/^webcals?:/i, 'https:')); } catch { throw new Refused('That doesn’t look like a calendar link.'); }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:' || u.port || u.username || u.href.length > 2000 || isIP(u.hostname.replace(/^\[|\]$/g, '')) || !u.hostname.includes('.')) throw new Refused('That doesn’t look like a calendar link.');
  // Copying our own calendar into itself would double it every time.
  if (allowedOrigin(u.origin) || u.hostname === 'family-os-ten-orpin.vercel.app') throw new Refused('That’s this family’s own calendar.');
  return calendarFile(u).href;
}

// People paste the link they can find, which is often the page about a calendar
// and not the calendar. Where the file's address follows from it, use that.
function calendarFile(u) {
  if (u.hostname === 'calendar.google.com' && !u.pathname.includes('/ical/')) {
    let id = u.searchParams.get('src') || u.searchParams.get('cid') || '';
    if (id && !id.includes('@')) id = Buffer.from(id, 'base64').toString('utf8');
    if (/^[^\s@/]+@[\w.#-]+$/.test(id)) return new URL(`https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`);
    // Their own calendar's page, or its settings: only they can see that.
    if (/^\/calendar\/(?:u\/\d+\/)?(?:r\b|$)/.test(`${u.pathname.replace(/\/$/, '')}`)) throw new Refused('That’s the page you see when you’re signed in to Google, so Family OS can’t open it. It needs the “Secret address in iCal format” from that calendar’s settings.');
  }
  if (/^outlook\.(?:live|office|office365)\.com$/.test(u.hostname)) u.pathname = u.pathname.replace(/\/calendar\.html$/i, '/calendar.ics');
  return u;
}

// A school or club page often has a "Subscribe" link in it. Finds that.
export function linkIn(html, base) {
  const links = [...html.matchAll(/(?:href|data-url)\s*=\s*["']([^"']{5,2000})["']/gi)].map((m) => m[1].replace(/&amp;/g, '&').trim());
  const full = (x) => { try { return new URL(x.replace(/^webcals?:/i, 'https:'), base).href; } catch { return null; } };
  const unique = (list) => [...new Set(list.map(full).filter(Boolean))];
  const subscribe = unique(links.filter((x) => /^webcals?:/i.test(x)));
  if (subscribe.length) return subscribe[0];
  // Lots of .ics links are one for each event, which isn't the whole calendar.
  const files = unique(links.filter((x) => /\.ics(?:[?#]|$)|\/ical\//i.test(x)));
  return files.length === 1 ? files[0] : null;
}

function get(url, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup: safeLookup, agent: false, signal: AbortSignal.timeout(12000), headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': 'calendar-sync/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops >= 4) { reject(new Error('too many redirects')); return; }
        try { resolve(get(cleanUrl(new URL(res.headers.location, url).href), hops + 1)); } catch (e) { reject(e); }
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`status ${res.statusCode}`)); return; }
      const parts = []; let size = 0;
      res.on('data', (d) => { size += d.length; if (size > BIGGEST) req.destroy(new Error('too big')); else parts.push(d); });
      res.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}
export const net = { get }; // replaced in tests

// ---------- Reading ----------
const knownZones = new Map();
function isZone(tz) {
  if (!knownZones.has(tz)) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); knownZones.set(tz, true); } catch { knownZones.set(tz, false); } }
  return knownZones.get(tz);
}
// `named` is the zone written in the file, for files that don't also define it.
function toMs(t, named) {
  if (t.isDate) return fromWall(t.year, t.month - 1, t.day, 0, 0, TZ);
  const zone = t.zone;
  if (zone === ICAL.Timezone.utcTimezone) return t.toUnixTime() * 1000;
  const id = zone?.tzid && zone.tzid !== 'floating' ? zone.tzid : named;
  if (id && !isZone(id) && zone?.component) return t.toUnixTime() * 1000; // Outlook's own names
  return fromWall(t.year, t.month - 1, t.day, t.hour, t.minute, id && isZone(id) ? id : TZ);
}

// Every event between two moments. Repeats become separate events, which copes
// with any rule, moved dates and cancelled ones.
export function readCalendar(ics, from, to) {
  let cal;
  try { cal = new ICAL.Component(ICAL.parse(ics)); } catch { throw new Refused('That link isn’t a calendar. Check you copied the iCal one.'); }
  if (cal.name !== 'vcalendar') throw new Refused('That link isn’t a calendar. Check you copied the iCal one.');
  const events = []; const moved = new Map();
  for (const c of cal.getAllSubcomponents('vevent')) {
    if (!c.getFirstPropertyValue('dtstart')) continue;
    const e = new ICAL.Event(c);
    if (e.isRecurrenceException()) moved.set(e.uid, [...(moved.get(e.uid) || []), e]);
    else events.push(e);
  }
  const zoneOf = (e) => e.component.getFirstProperty('dtstart').getParameter('tzid');
  const have = new Set(events.map((e) => e.uid));
  const out = [];
  const add = (e, startDate, endDate, key) => {
    if (String(e.component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') return;
    const start = toMs(startDate, zoneOf(e)); let end = endDate ? toMs(endDate, zoneOf(e)) : start;
    if (end <= start) end = startDate.isDate ? fromWall(startDate.year, startDate.month - 1, startDate.day + 1, 0, 0, TZ) : start + 15 * 60e3;
    if (end <= from || start >= to) return;
    out.push({ key: `${e.uid}|${key}`, title: String(e.summary || 'Untitled').trim().slice(0, 200) || 'Untitled', start, end, allDay: startDate.isDate, location: String(e.location || '').slice(0, 200), notes: String(e.description || '').slice(0, 2000) });
  };
  const started = Date.now();
  for (const e of events) {
    try {
      if (!e.isRecurring()) { add(e, e.startDate, e.endDate, ''); continue; }
      (moved.get(e.uid) || []).forEach((x) => e.relateException(x));
      const it = e.iterator();
      for (let n = 0, next = it.next(); next && n < 20000; n++, next = it.next()) {
        // A broken or hostile file could keep the server busy for ever.
        if (out.length > 20 * MOST || (n % 100 === 0 && Date.now() - started > LONGEST)) throw new Refused('That calendar has too many repeating events to read.');
        if (toMs(next, zoneOf(e)) >= to) break;
        const d = e.getOccurrenceDetails(next);
        add(d.item, d.startDate, d.endDate, d.recurrenceId.toString());
      }
    } catch (err) {
      if (err instanceof Refused) throw err;
      console.warn('skipped a calendar event', err.message);
    }
  }
  // A changed date sent without the event it belongs to.
  for (const [uid, list] of moved) if (!have.has(uid)) list.forEach((e) => add(e, e.startDate, e.endDate, e.recurrenceId.toString()));
  return out.sort((a, b) => a.start - b.start).slice(0, MOST);
}

// ---------- Keeping the family calendar in step ----------
const idFor = (feedId, key) => `f${createHash('sha256').update(`${feedId}|${key}`).digest('hex').slice(0, 20)}`;

async function apply(familyId, feed, found) {
  const source = `feed:${feed.id}`;
  return transaction(async (c) => {
    await c.query('select 1 from families where id = $1 for update', [familyId]);
    const { rows: [still] } = await c.query('select 1 from feeds where family_id = $1 and id = $2', [familyId, feed.id]);
    if (!still) return null; // unlinked while we were reading it
    const { rows: known } = await c.query('select id from people where family_id = $1', [familyId]);
    const people = feed.people.filter((p) => p === 'all' || known.some((k) => k.id === p));
    const want = new Map(found.map((e) => [idFor(feed.id, e.key), {
      title: feed.busy_only ? 'Busy' : e.title.replaceAll('\0', ''), people: people.length ? people : ['all'], start_at: new Date(e.start), end_at: new Date(e.end), all_day: e.allDay,
      location: feed.busy_only ? null : e.location.replaceAll('\0', '') || null, notes: feed.busy_only ? null : e.notes.replaceAll('\0', '') || null,
    }]));
    const { rows: old } = await c.query('select id, title, people, start_at, end_at, all_day, location, notes from events where family_id = $1 and source = $2', [familyId, source]);
    const text = (r) => ({ ...r, start_at: +r.start_at, end_at: +r.end_at });
    const before = new Map(old.map(({ id, ...r }) => [id, r]));
    const gone = [...before.keys()].filter((id) => !want.has(id));
    const changed = [...want].filter(([id, r]) => !before.has(id) || !same(text(r), text(before.get(id))));
    if (gone.length) await c.query('delete from events where family_id = $1 and source = $2 and id = any($3)', [familyId, source, gone]);
    for (const [id, r] of changed) {
      await c.query(`insert into events (family_id, id, title, people, start_at, end_at, all_day, location, notes, source) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        on conflict (family_id, id) do update set title = excluded.title, people = excluded.people, start_at = excluded.start_at, end_at = excluded.end_at,
          all_day = excluded.all_day, location = excluded.location, notes = excluded.notes, updated_at = now() where events.source = excluded.source`,
      [familyId, id, r.title, r.people, r.start_at, r.end_at, r.all_day, r.location, r.notes, source]);
    }
    await c.query('update feeds set ok_at = now(), problem = null where family_id = $1 and id = $2', [familyId, feed.id]);
    if (!gone.length && !changed.length) return null;
    return (await c.query('update families set rev = rev + 1 where id = $1 returning rev', [familyId])).rows[0].rev;
  });
}

const fromText = (ics, now) => readCalendar(ics, now - 7 * DAY, now + 200 * DAY);
const read = async (url, now) => fromText(await net.get(url), now);

// Looks at any calendars not checked lately. Returns the new version if something changed.
export async function refreshFeeds(familyId, now = Date.now()) {
  // Marking them first means two phones opening at once don't both do it.
  const due = await query(`update feeds set checked_at = $2 where family_id = $1 and (checked_at is null or checked_at < $3) returning *`, [familyId, new Date(now), new Date(now - STALE)]);
  const revs = await Promise.all(due.map(async (feed) => {
    try { return await apply(familyId, feed, await read(feed.url, now)); } catch (e) {
      console.warn('linked calendar failed', feed.id, e.message);
      // What we already had stays put.
      await query('update feeds set problem = $3 where family_id = $1 and id = $2', [familyId, feed.id, /status 40[134]|status 410/.test(e.message) ? 'The link has stopped working. Remove it and add a new one.' : 'Couldn’t be read last time. Trying again soon.']);
      return null;
    }
  }));
  const newest = Math.max(0, ...revs.map(Number));
  return newest || null;
}

export async function listFeeds(me) {
  const rows = await query(`select f.*, x.name as adder from feeds f left join people x on x.family_id = f.family_id and x.user_id = f.added_by where f.family_id = $1 order by f.name`, [me.familyId]);
  return rows.map((f) => ({
    id: f.id, name: f.name, people: f.people, busyOnly: f.busy_only, addedBy: f.adder, mine: f.added_by === me.userId || me.isOwner, okAt: f.ok_at && +f.ok_at, problem: f.problem,
  }));
}

export async function addFeed(me, { url, name, people, busyOnly }) {
  if (!me.personId) throw new Refused('Join a family first.', 403);
  if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new Refused('Give the calendar a name.');
  if (!Array.isArray(people) || !people.length || people.length > 50 || !people.every((p) => /^[\w-]{1,60}$/.test(p))) throw new Refused('Pick who it’s for.');
  const [{ n }] = await query('select count(*)::int as n from feeds where family_id = $1', [me.familyId]);
  if (n >= 15) throw new Refused('That’s the most calendars you can link. Remove one first.');
  const now = Date.now();
  let found;
  let link = cleanUrl(url);
  try {
    const page = await net.get(link);
    if (!/^\s*(?:\ufeff)?BEGIN:VCALENDAR/i.test(page) && /<(?:!doctype|html|head|body)\b/i.test(page)) {
      const inside = linkIn(page, link);
      if (!inside) throw new Refused('That’s a web page, and there’s no calendar to link on it. Look for a button like “Subscribe” or “Add to calendar”, hold your finger on it, and copy that link.');
      link = cleanUrl(inside);
      found = await read(link, now);
    } else found = fromText(page, now);
  } catch (e) {
    if (e instanceof Refused) throw e;
    console.warn('new calendar failed', e.message);
    if (/\/public\/basic\.ics$/.test(link)) throw new Refused('That Google calendar isn’t public, so Family OS needs its secret address instead. In Google Calendar’s settings it’s called “Secret address in iCal format”.');
    throw new Refused('Couldn’t open that link. Check you copied all of it, and that it’s the secret or public iCal one.');
  }
  const feed = { id: randomBytes(6).toString('hex'), url: link, name: name.trim(), people, busy_only: !!busyOnly };
  await query('insert into feeds (family_id, id, url, name, people, busy_only, added_by, checked_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [me.familyId, feed.id, feed.url, feed.name, feed.people, feed.busy_only, me.userId, new Date(now)]);
  return { rev: await apply(me.familyId, feed, found), count: found.length };
}

export function removeFeed(me, id) {
  return transaction(async (c) => {
    await c.query('select 1 from families where id = $1 for update', [me.familyId]);
    const { rowCount } = await c.query('delete from feeds where family_id = $1 and id = $2 and (added_by = $3 or $4)', [me.familyId, String(id), me.userId, me.isOwner]);
    if (!rowCount) throw new Refused('Only the person who linked it, or whoever set up the family, can remove it.', 403);
    await c.query('delete from events where family_id = $1 and source = $2', [me.familyId, `feed:${id}`]);
    return (await c.query('update families set rev = rev + 1 where id = $1 returning rev', [me.familyId])).rows[0].rev;
  });
}
