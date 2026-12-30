// Every address under /api/. Takes a web Request and gives back a Response, so
// the same code runs on Vercel and on a laptop (tests/serve.js).

import { randomBytes } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { configured, query } from './db.js';
import { authFor, allowedOrigin, googleOn, homeOrigin } from './auth.js';
import * as family from './family.js';
import { Refused } from './family.js';
import { aiAsk, aiSetKey, aiStatus } from './ai.js';
import { tick, pushTo, vapidKeys, familyCalendar } from './notify.js';
import { allowedEndpoint } from './webpush.js';
import { getRev, setRev, watchPass, readPass } from './version.js';
import { listFeeds, addFeed, removeFeed } from './feeds.js';
import { limit, addressOf } from './limit.js';
import { recover, newRecoveryCode, hasRecoveryCode, checkPassword, cutOff } from './recovery.js';
import { serveAssistant, assistantStatus, newAssistantKey, removeAssistantKey } from './mcp.js';
import { serveQuick, quickStatus, newQuickKey, removeQuickKey } from './quick.js';
import { buildIcs } from '../js/shared/ics.js';

const TZ = 'Europe/London';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

// The parts of the sign-in library the app uses. Signing up isn't here because
// it needs an invite code, which is checked in signUp() below.
const AUTH = new Set(['sign-in/email', 'sign-in/social', 'callback/google', 'sign-out', 'change-password', 'update-user', 'error']);

function later(work) {
  const p = work.catch((e) => console.error('background work failed', e));
  if (process.env.VERCEL) waitUntil(p);
}

async function readBody(req) {
  if (!/^application\/json\b/.test(req.headers.get('content-type') || '')) throw new Refused('Bad request.', 415);
  const raw = await req.text();
  if (raw.length > 4e6) throw new Refused('That’s too much at once.', 413);
  try {
    const body = JSON.parse(raw.replace(/\\u0000/gi, '')); // the database can't store these
    if (body && typeof body === 'object') return body;
  } catch { /* fall through */ }
  throw new Refused('Bad request.');
}

async function signUp({ req, auth }) {
  await limit('signup', addressOf(req), 30, 60);
  const { email, password, name, code } = await readBody(req);
  if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || email.length > 200) throw new Refused('That email address doesn’t look right.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new Refused('Use at least 8 characters for your password.');
  if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new Refused('Please add your name.');
  // Allowed with a family's invite code, or to set up the first family.
  const starting = await family.roomForFamily() && family.setupCodeOk(code);
  if (!starting && !await family.findInvite(code)) {
    throw new Refused(code ? 'No family with that code. Check it and try again.' : 'You need an invite code from your family. Whoever set it up can find it in Family.', 403);
  }
  const res = await auth.api.signUpEmail({ body: { email: email.trim(), password, name: name.trim() }, headers: req.headers, asResponse: true });
  if (res.ok) return res;
  const problem = await res.json().catch(() => ({}));
  if (/EXIST/.test(problem.code || '')) throw new Refused('There’s already an account with that email. Try signing in.');
  console.error('sign-up failed', res.status, problem.code);
  throw new Refused('That didn’t work. Try again.', 500);
}

// Everything the app shows, for this person.
async function snapshot({ me, session }, opts) {
  const { user } = session;
  const [login] = await query(`select bool_or("providerId" = 'credential') as password from account where "userId" = $1`, [user.id]);
  const data = await family.loadFamily(me, opts);
  if (data.family) { await setRev(me.familyId, data.rev); later(tick(me.familyId)); }
  return {
    ...data, watch: data.family ? watchPass(me.familyId) : null,
    user: { id: user.id, email: user.email, name: user.name, provider: login?.password ? 'email' : 'google', createdAt: +new Date(user.createdAt) },
  };
}

async function sync(ctx) {
  const body = await readBody(ctx.req);
  const { me } = ctx;
  if (!me.familyId || body.familyId !== me.familyId) return json({ left: true });
  const { refused, changed } = await family.saveChanges(me, body);
  const [{ rev }] = await query('select rev from families where id = $1', [me.familyId]);
  if (!changed && !refused && String(rev) === body.rev) return json({ same: true });
  return json({ refused, ...await snapshot(ctx) });
}

// The family's owner can give someone a new password, since there's no email service.
async function resetMember({ me, auth, req }) {
  await limit('reset', me.userId, 10, 60);
  const { personId } = await readBody(req);
  if (!me.isOwner) throw new Refused('Only the person who set up the family can do this.', 403);
  const [them] = await query('select user_id from people where family_id = $1 and id = $2 and user_id is not null', [me.familyId, String(personId)]);
  if (!them) throw new Refused('They haven’t signed up yet.', 404);
  if (them.user_id === me.userId) throw new Refused('Change your own password in Settings.');
  const [login] = await query(`select 1 from account where "userId" = $1 and "providerId" = 'credential'`, [them.user_id]);
  if (!login) throw new Refused('They sign in with Google, so there’s no password to reset.');
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const part = () => Array.from(randomBytes(5), (b) => letters[b % letters.length]).join('');
  const password = `${part()}-${part()}`;
  const { password: tools, internalAdapter } = await auth.$context;
  await internalAdapter.updatePassword(them.user_id, await tools.hash(password));
  await internalAdapter.deleteUserSessions(them.user_id);
  await query('delete from recovery where user_id = $1', [them.user_id]);
  await cutOff(them.user_id);
  return json({ password });
}

async function savePush({ me, req }) {
  const { endpoint, keys } = await readBody(req);
  const ok = (v, max) => typeof v === 'string' && v.length <= max && /^[\w-]+=*$/.test(v);
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !allowedEndpoint(endpoint) || !ok(keys?.p256dh, 120) || !ok(keys?.auth, 60)) throw new Refused('This browser’s notifications aren’t supported.');
  await query(`insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ($1, $2, $3, $4)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`, [endpoint, me.userId, keys.p256dh, keys.auth]);
  if (me.familyId) later(tick(me.familyId));
  return json({ ok: true });
}

async function calendar({ url }) {
  const token = url.searchParams.get('token') || '';
  const f = /^[0-9a-f]{48}$/.test(token) ? await familyCalendar(token) : null;
  if (!f) return new Response('This calendar link has been switched off.', { status: 404 });
  const names = Object.fromEntries(f.people.map((p) => [p.id, p.name]));
  const who = (e) => (e.people.includes('all') ? '' : e.people.map((p) => names[p]).filter(Boolean).join(', '));
  return new Response(buildIcs({ name: f.name, events: f.events, who, tz: TZ }), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' },
  });
}

const calendarUrl = (origin, token) => json({ url: token ? `${origin}/api/calendar?token=${token}` : null });
// After someone joins, leaves or changes who they are, other phones should notice.
const changed = async (me) => {
  const [f] = me.familyId ? await query('select rev from families where id = $1', [me.familyId]) : [];
  if (f) await setRev(me.familyId, f.rev);
  return json({ ok: true });
};

// Someone's assistant changed something: tell the other phones, and book any alerts.
async function assistantChanged(familyId) {
  const [f] = await query('select rev from families where id = $1', [familyId]);
  if (f) await setRev(familyId, f.rev);
  later(tick(familyId));
}

// Needs signing in. `me` says who's asking and which family they're in.
const PRIVATE = {
  'GET load': async (ctx) => json(await snapshot(ctx, { chat: true })),
  'POST sync': sync,
  'POST family/create': async ({ me, req }) => { await family.createFamily(me, await readBody(req)); return json({ ok: true }); },
  'POST family/join': async ({ me, req }) => { await limit('join', me.userId, 20, 60); await family.joinFamily(me, (await readBody(req)).code); return json({ ok: true }); },
  'POST family/claim': async ({ me, req }) => { await family.claimPerson(me, await readBody(req)); return changed(me); },
  'POST family/leave': async ({ me }) => { await family.leaveFamily(me); return changed(me); },
  'POST family/invite': async ({ me }) => json({ code: await family.newInvite(me) }),
  'POST family/reset': resetMember,
  'POST family/remove': async ({ me, req }) => { const code = await family.removeAccount(me, (await readBody(req)).personId); await changed(me); return json({ code }); },
  'POST account/delete': async ({ me }) => { await family.leaveFamily(me, { deleteAccount: true }); return changed(me); },
  // For people who joined with Google and want a password as well.
  'POST account/password': async ({ auth, req }) => {
    const { password } = await readBody(req);
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new Refused('Use at least 8 characters.');
    const res = await auth.api.setPassword({ body: { newPassword: password }, headers: req.headers, asResponse: true });
    if (!res.ok) throw new Refused('You already have a password.');
    return json({ ok: true });
  },
  'POST chat/clear': async ({ me }) => { await query('delete from chat where user_id = $1', [me.userId]); return json({ ok: true }); },
  'GET ai': async () => json({ on: await aiStatus() }),
  'GET feeds': async ({ me }) => json({ feeds: await listFeeds(me) }),
  'POST feeds/add': async ({ me, req }) => {
    await limit('feeds', me.userId, 20, 60);
    const { rev, count } = await addFeed(me, await readBody(req));
    await setRev(me.familyId, rev);
    later(tick(me.familyId));
    return json({ count });
  },
  'POST feeds/remove': async ({ me, req }) => { await setRev(me.familyId, await removeFeed(me, (await readBody(req)).id)); return json({ ok: true }); },
  'GET trash': async ({ me }) => json({ trash: await family.listTrash(me) }),
  'POST trash/restore': async ({ me, req }) => { await setRev(me.familyId, await family.restore(me, await readBody(req))); return json({ ok: true }); },
  'GET recovery': async ({ me }) => json({ on: await hasRecoveryCode(me.userId) }),
  'POST recovery/new': async ({ me, req, auth }) => {
    await limit('recovery', me.userId, 10, 15);
    await checkPassword(auth, me.userId, (await readBody(req)).password);
    return json({ code: await newRecoveryCode(me.userId) });
  },
  'GET assistant': async ({ me }) => json(await assistantStatus(me.userId)),
  'POST assistant/new': async ({ me, req }) => json({ key: await newAssistantKey(me, await readBody(req)) }),
  'POST assistant/remove': async ({ me }) => { await removeAssistantKey(me.userId); return json({ ok: true }); },
  'GET quick': async ({ me }) => json(await quickStatus(me.userId)),
  'POST quick/new': async ({ me }) => { await limit('quick-key', me.userId, 20, 60); return json({ key: await newQuickKey(me) }); },
  'POST quick/remove': async ({ me }) => { await removeQuickKey(me.userId); return json({ ok: true }); },
  'POST ai/key': async ({ me, req }) => json({ on: await aiSetKey(me, (await readBody(req)).key) }),
  'POST ai/ask': async ({ me, req }) => json(await aiAsk(me, await readBody(req))),
  'GET push': async () => json({ key: (await vapidKeys()).publicKey }),
  'POST push/save': savePush,
  'POST push/remove': async ({ me, req }) => {
    await query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [String((await readBody(req)).endpoint), me.userId]);
    return json({ ok: true });
  },
  'POST push/test': async ({ me }) => {
    await limit('push-test', me.userId, 10, 10);
    const r = await pushTo(me.userId, { title: 'Notifications are on', body: 'Family OS will only buzz you when it matters.', url: 'today', tag: 'test' });
    if (r === 'sent') return json({ ok: true });
    throw new Refused(r === 'none' ? 'This phone isn’t set up for notifications yet. Turn them off and on again.' : 'The notification service didn’t accept it. Try again in a minute.', 502);
  },
  'GET calendar-link': async ({ me, origin }) => calendarUrl(origin, await family.calendarLink(me)),
  'POST calendar-link': async ({ me, req, origin }) => calendarUrl(origin, await family.calendarLink(me, !!(await readBody(req)).on)),
};

// These show or change family things, so they're only for people who have said who they are.
const MEMBERS = /^(feeds|trash|calendar-link|ai\/ask|assistant|quick)(\/|$)/;

async function route(req) {
  const url = new URL(req.url);
  // Vercel sends everything to one function and passes the address in `route`.
  const rewritten = /^\/api(\/index(\.js)?)?\/?$/.test(url.pathname) && url.searchParams.get('route');
  if (rewritten) url.pathname = `/api/${rewritten}`;
  url.searchParams.delete('route');
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');

  if (path === 'status') return json({ online: configured(), google: configured() && googleOn(), home: homeOrigin() });
  if (!configured()) return json({ error: 'The online database isn’t connected yet.', off: true }, 503);

  if (req.method === 'GET' && path === 'version') {
    const id = readPass(url.searchParams.get('watch'));
    return id ? json({ rev: await getRev(id) }) : json({ error: 'Not allowed.' }, 403);
  }
  if (req.method === 'GET' && path === 'calendar') return calendar({ url });
  if (req.method === 'POST' && path === 'say') return serveQuick(req, readBody, assistantChanged); // likewise its own keys
  if (path === 'mcp') return serveAssistant(req, assistantChanged); // has its own keys, not sign-ins

  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host;
  const origin = `${process.env.VERCEL ? 'https' : 'http'}://${host}`;
  if (!allowedOrigin(origin)) return json({ error: `Family OS lives at ${homeOrigin()}. Open it there.` }, 421);
  // Other websites can't make changes using someone's sign-in.
  if (req.method !== 'GET' && req.headers.get('origin') !== origin) return json({ error: 'Not allowed.' }, 403);
  const auth = await authFor(origin);

  if (path.startsWith('auth/')) {
    if (!AUTH.has(path.slice(5))) return json({ error: 'Not found.' }, 404);
    const target = `${origin}${url.pathname}${url.search}`;
    const body = req.method === 'GET' ? undefined : await req.text();
    const changing = path === 'auth/change-password' && await auth.api.getSession({ headers: req.headers });
    const res = await auth.handler(new Request(target, { method: req.method, headers: req.headers, body }));
    if (changing && res.ok) await cutOff(changing.user.id);
    return res;
  }
  if (req.method === 'POST' && path === 'signup') return signUp({ req, auth });

  if (req.method === 'POST' && path === 'recover') { await limit('recover', addressOf(req), 10, 15); await recover(auth, await readBody(req)); return json({ ok: true }); }

  const handler = PRIVATE[`${req.method} ${path}`];
  if (!handler) return json({ error: 'Not found.' }, 404);
  const signedIn = await auth.api.getSession({ headers: req.headers, asResponse: true });
  const session = signedIn.ok ? await signedIn.json() : null;
  if (!session?.user) return json({ error: 'Please sign in again.', signedOut: true }, 401);
  const me = await family.membership(session.user.id);
  if (MEMBERS.test(path) && !me.personId) throw new Refused('Join a family first.', 403);
  const res = await handler({ req, url, origin, auth, session, me });
  for (const c of signedIn.headers.getSetCookie()) res.headers.append('Set-Cookie', c); // keeps phones signed in
  return res;
}

export async function handle(req) {
  try { return await route(req); } catch (e) {
    if (e instanceof Refused) return json({ error: e.message, off: e.off }, e.status);
    console.error(req.method, new URL(req.url).pathname, e);
    return json({ error: 'Something went wrong on the server. Try again in a minute.' }, 500);
  }
}
