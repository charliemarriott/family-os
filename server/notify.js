// Sends the notifications that are due for a family, then arranges to be woken
// for the next one. Between wake-ups nothing runs, so the free database can sleep.

import { send } from '@vercel/queue';
import { query, transaction, getSecret } from './db.js';
import { planFamily, nextWake, wantsWeather } from './plan.js';
import { forecast, placesFor } from './weather.js';
import { makeVapidKeys, sendPush } from './webpush.js';
import { setRev } from './version.js';
import { refreshFeeds, STALE } from './feeds.js';

const TOPIC = 'family-wake'; // also in vercel.json
const MIN = 60e3;
const LONGEST = 5 * 864e5; // the queue holds messages for up to seven days

const ms = (d) => (d == null ? null : +d);
const event = (r) => ({ id: r.id, title: r.title, people: r.people, start: +r.start_at, end: +r.end_at, allDay: r.all_day, location: r.location, notes: r.notes, source: r.source, repeat: r.repeat, repeatUntil: ms(r.repeat_until), skips: r.skips, updated: +r.updated_at });
const relay = (r) => ({
  id: r.id, from: r.from_person, to: r.to_person, kind: r.kind, text: r.text, created: ms(r.created_at), status: r.status, deliverAt: ms(r.deliver_at), deliveredAt: ms(r.delivered_at),
  reply: r.reply, repliedAt: ms(r.replied_at), chases: r.chases, lastNudgedAt: ms(r.last_nudged_at), self: r.self, action: r.action,
});

export async function familyCalendar(token) {
  const [f] = await query('select id, name from families where calendar_token = $1', [token]);
  if (!f) return null;
  const people = await query('select id, name from people where family_id = $1', [f.id]);
  return { name: f.name, people, events: (await query('select * from events where family_id = $1 order by start_at', [f.id])).map(event) };
}

// The key pair that proves to Apple and Google that alerts come from us. Made once.
export async function vapidKeys() {
  let saved = await getSecret('vapid');
  if (!saved) {
    await query('insert into secrets (name, value) values ($1, $2) on conflict do nothing', ['vapid', JSON.stringify(await makeVapidKeys())]);
    saved = await getSecret('vapid');
  }
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || 'localhost';
  return { ...JSON.parse(saved), subject: `https://${host}` };
}

export async function pushTo(userId, payload) {
  const subs = await query('select endpoint, p256dh, auth from push_subscriptions where user_id = $1', [userId]);
  if (!subs.length) return 'none';
  const vapid = await vapidKeys();
  const results = await Promise.all(subs.map(async (s) => {
    const r = await sendPush(s, payload, vapid);
    if (r === 'gone') await query('delete from push_subscriptions where endpoint = $1', [s.endpoint]);
    return r;
  }));
  return results.includes('sent') ? 'sent' : results.includes('failed') ? 'failed' : 'none';
}

export async function tick(familyId, now = Date.now()) {
  const [{ n: feeds }] = await query('select count(*)::int as n from feeds where family_id = $1', [familyId]);
  if (feeds) await setRev(familyId, await refreshFeeds(familyId, now));
  const next = await alerts(familyId, now);
  // Look at linked calendars a few times a day even if nobody opens the app.
  const wake = Math.min(next ?? Infinity, feeds ? Math.floor(now / (2 * STALE) + 1) * 2 * STALE : Infinity, now + LONGEST);
  if (next || feeds) await wakeAt(familyId, wake, now);
  return next;
}

async function alerts(familyId, now) {
  const members = (await query(
    `select p.user_id, p.person_id, p.prefs from profiles p
     where p.family_id = $1 and p.person_id is not null and exists (select 1 from push_subscriptions s where s.user_id = p.user_id)`, [familyId],
  )).map((m) => ({ userId: m.user_id, personId: m.person_id, prefs: m.prefs }));
  if (!members.length) return null; // nobody has notifications on

  const soon = new Date(now - 864e5).toISOString();
  const [people, events, relays, items] = await Promise.all([
    query('select id, name, role, good_times, independent from people where family_id = $1', [familyId]),
    query('select * from events where family_id = $1 and (end_at > $2 or (repeat is not null and (repeat_until is null or repeat_until > $2)))', [familyId, soon]),
    query("select * from relays where family_id = $1 and (status <> 'done' or replied_at > $2 or (kind = 'ask' and replied_at > $3))", [familyId, soon, new Date(now - 21 * 864e5).toISOString()]),
    query("select id, kind, data from items where family_id = $1 and (kind in ('meal', 'lift', 'kit', 'renewal', 'countdown', 'sorted') or (kind = 'shop' and data->>'done' is distinct from 'true'))", [familyId]),
  ]);
  const family = {
    people: people.map((p) => ({ id: p.id, name: p.name, role: p.role, goodTimes: p.good_times, independent: p.independent })),
    events: events.map(event), relays: relays.map(relay), items: items.map((x) => ({ ...x.data, id: x.id, kind: x.kind })),
  };
  const forecasts = {};
  const wanted = wantsWeather(members, now);
  if (wanted.length) {
    const places = placesFor(members, family.people);
    await Promise.all(wanted.filter((m) => places[m.personId]).map(async (m) => { forecasts[m.personId] = await forecast(places[m.personId], now); }));
  }
  const { updates, pushes } = planFamily(family, members, now, undefined, forecasts);

  if (updates.length) {
    const rev = await transaction(async (c) => {
      await c.query('select 1 from families where id = $1 for update', [familyId]);
      for (const { id, was, patch } of updates) {
        const { rowCount } = await c.query(
          `update relays set status = coalesce($3, status), chases = coalesce($4, chases), delivered_at = coalesce($5, delivered_at), last_nudged_at = $6
           where family_id = $1 and id = $2 and status = $7 and chases = coalesce($8, chases)`,
          [familyId, id, patch.status ?? null, patch.chases ?? null, patch.delivered_at ? new Date(patch.delivered_at) : null, new Date(patch.last_nudged_at), was.status, was.chases ?? null]);
        const r = family.relays.find((x) => x.id === id);
        if (rowCount) Object.assign(r, { status: patch.status ?? r.status, chases: patch.chases ?? r.chases, lastNudgedAt: patch.last_nudged_at });
      }
      return (await c.query('update families set rev = rev + 1 where id = $1 returning rev', [familyId])).rows[0].rev;
    });
    await setRev(familyId, rev);
  }

  const has = new Set(members.map((m) => m.userId));
  await Promise.all(pushes.filter((p) => has.has(p.userId)).map(async (p) => {
    // Write it down first. Whoever manages to is the one that sends it.
    const mine = await query('insert into push_log (user_id, key) values ($1, $2) on conflict do nothing returning key', [p.userId, p.key]);
    if (!mine.length) return;
    const result = await pushTo(p.userId, { title: p.title, body: p.body, url: p.url, tag: p.key });
    if (result === 'failed') await query('delete from push_log where user_id = $1 and key = $2', [p.userId, p.key]);
  }));
  await query("delete from push_log where user_id = any($1) and sent_at < now() - interval '30 days'", [[...has]]);

  return nextWake(family, members, now);
}

async function wakeAt(familyId, at, now) {
  if (!process.env.VERCEL) return;
  const minute = Math.ceil(at / MIN) * MIN;
  const delaySeconds = Math.max(1, Math.ceil((minute - now) / 1000) + 1);
  // The same minute is only booked once, however many phones ask.
  await send(TOPIC, { familyId }, { delaySeconds, retentionSeconds: Math.min(delaySeconds + 86400, 604800), idempotencyKey: `${familyId}-${minute}` });
}

