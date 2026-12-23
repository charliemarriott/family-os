// The server against a real Postgres database, checking who can see and change what.
// Needs TEST_DATABASE_URL, a database it may wipe. Skipped without one.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const DB = process.env.TEST_DATABASE_URL;
const options = { skip: DB ? false : 'set TEST_DATABASE_URL to run these' };
let server; let origin; let db; let notify;

class Phone {
  cookies = {};
  async call(path, body, { headers = {}, raw = false } = {}) {
    const res = await fetch(`${origin}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '), ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }), ...headers },
    });
    for (const c of res.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); this.cookies[k] = v; }
    if (raw) return res;
    return { status: res.status, ...await res.json() };
  }
  async sync(changes, more = {}) { return this.call('sync', { familyId: this.familyId, rev: this.rev, changes, ...more }); }
  async load() { const d = await this.call('load'); this.familyId = d.family?.id; this.rev = d.rev; return d; }
}
const person = (id, role = 'child') => ({ id, name: id, role, colour: '#C8553D', aliases: [], good_times: [[0, 1440]], note: null, birthday: null });
const relay = (from, to, extra = {}) => ({ from_person: from, to_person: to, kind: 'ask', text: 'about tea', created_at: new Date().toISOString(), not_before: null, deliver_at: null, delivered_at: null, status: 'queued', reply: null, replied_at: null, chases: 0, last_nudged_at: null, urgent: false, self: false, ...extra });
const memory = (extra = {}) => ({ about: 'all', text: 'a secret', private: true, owner_person: 'jo', source: 'user', created_at: new Date().toISOString(), ...extra });
const event = (extra = {}) => ({ title: 'Swimming', people: ['sam'], start_at: '2030-01-01T10:00:00Z', end_at: '2030-01-01T11:00:00Z', all_day: false, location: null, notes: null, source: null, created_by: 'jo', repeat: null, repeat_until: null, skips: [], ...extra });
const add = (id, row) => ({ op: 'insert', id, row });

const jo = new Phone(); const sam = new Phone(); const stranger = new Phone();
let code;

before(async () => {
  if (!DB) return;
  process.env.DATABASE_URL = DB;
  process.env.SETUP_CODE = 'SETUP-TEST';
  delete process.env.VERCEL;
  const pg = (await import('pg')).default;
  const c = new pg.Client(DB); await c.connect();
  await c.query('drop schema public cascade; create schema public'); await c.end();
  const { serve } = await import('./serve.js');
  db = await import('../server/db.js'); notify = await import('../server/notify.js');
  server = await serve(0); origin = `http://localhost:${server.address().port}`;
});
after(async () => { if (!server) return; server.closeAllConnections(); server.close(); await (await db.database()).end(); });

test('the first person sets up the family', options, async () => {
  assert.deepEqual(await stranger.call('status'), { status: 200, online: true, google: false, home: null });
  assert.equal((await stranger.call('load')).status, 401);
  assert.equal((await stranger.call('signup', { email: 'x@example.com', password: 'password1', name: 'X' })).status, 403);
  assert.equal((await stranger.call('auth/sign-up/email', { email: 'x@example.com', password: 'password1', name: 'X' })).status, 404);
  assert.equal((await jo.call('signup', { email: 'jo@example.com', password: 'password1', name: 'Jo', code: 'setup-test' })).status, 200);
  assert.equal((await jo.load()).family, null);
  assert.equal((await jo.call('family/create', { name: 'Us', members: [person('jo', 'parent'), person('sam')] })).status, 403);
  assert.equal((await jo.call('family/create', { name: 'Us', code: 'SETUP-TEST', members: [person('jo', 'parent'), person('sam')] })).status, 200);
  await jo.call('family/claim', { personId: 'jo' });
  const d = await jo.load();
  assert.equal(d.personId, 'jo'); assert.equal(d.tables.people.length, 2);
  code = d.family.inviteCode;
  assert.match(code, /^[A-Z]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
});

test('others need the code, and can’t be someone who’s taken', options, async () => {
  assert.equal((await sam.call('signup', { email: 'sam@example.com', password: 'password1', name: 'Sam', code: 'SETUP-TEST' })).status, 403);
  assert.equal((await sam.call('signup', { email: 'sam@example.com', password: 'password1', name: 'Sam', code: 'OTTER-AAAAA-AAAAA' })).status, 403);
  assert.equal((await sam.call('signup', { email: 'sam@example.com', password: 'password1', name: 'Sam', code: code.toLowerCase() })).status, 200);
  assert.match((await stranger.call('signup', { email: 'SAM@example.com', password: 'password1', name: 'Sam', code })).error, /already an account/);
  assert.equal((await sam.call('family/create', { name: 'Mine', code: 'SETUP-TEST' })).status, 403);
  assert.equal((await sam.call('family/join', { code })).status, 200);
  assert.equal((await sam.call('family/claim', { personId: 'jo' })).status, 409);
  assert.equal((await sam.call('family/claim', { personId: 'sam' })).status, 200);
  assert.equal((await sam.load()).personId, 'sam');
});

test('other websites can’t use someone’s sign-in', options, async () => {
  assert.equal((await jo.call('sync', {}, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await jo.call('sync', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await jo.call('auth/sign-out', {}, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await jo.call('load', undefined, { headers: { 'X-Forwarded-Host': 'evil.example' } })).status, 421);
});

test('shared things reach the other phone, and the version changes', options, async () => {
  const before = await jo.load();
  const v = (await jo.call(`version?watch=${before.watch}`)).rev;
  assert.equal(v, before.rev);
  assert.equal((await stranger.call(`version?watch=${before.watch.slice(0, -2)}xx`)).status, 403);
  const saved = await jo.sync({ events: [add('e1', event())], items: [add('i1', { kind: 'shop', data: { text: 'Milk' } })] }, { familyName: 'The Us', prefs: { theme: 'dark' } });
  assert.equal(saved.refused, 0);
  assert.notEqual((await sam.call(`version?watch=${before.watch}`)).rev, v);
  const d = await sam.load();
  assert.equal(d.tables.events[0].title, 'Swimming'); assert.equal(d.tables.items[0].data.text, 'Milk'); assert.equal(d.family.name, 'The Us');
  assert.deepEqual(d.prefs, {});
  assert.deepEqual((await jo.load()).prefs, { theme: 'dark' });
  const again = await sam.sync({}, { rev: d.rev });
  assert.equal(again.same, true);
});

test('two people editing different parts of one event', options, async () => {
  await jo.sync({ events: [{ op: 'update', id: 'e1', patch: { title: 'Swimming gala' } }] });
  const d = await sam.sync({ events: [{ op: 'update', id: 'e1', patch: { location: 'Pool' } }] });
  assert.equal(d.tables.events[0].title, 'Swimming gala'); assert.equal(d.tables.events[0].location, 'Pool');
});

test('private memories stay private', options, async () => {
  await jo.sync({ memories: [add('m1', memory()), add('m2', memory({ private: false, text: 'shared' }))] });
  const d = await sam.load();
  assert.deepEqual(d.tables.memories.map((m) => m.id), ['m2']);
  await sam.sync({ memories: [{ op: 'update', id: 'm1', patch: { text: 'hacked', private: false } }, { op: 'remove', id: 'm1' }] });
  const mine = (await jo.load()).tables.memories.find((m) => m.id === 'm1');
  assert.equal(mine.text, 'a secret'); assert.equal(mine.private, true);
});

test('messages are only for the two people involved', options, async () => {
  const kim = new Phone();
  await kim.call('signup', { email: 'kim@example.com', password: 'password1', name: 'Kim', code });
  await kim.call('family/join', { code });
  await kim.call('family/claim', { person: person('kim') });
  await kim.load();
  await jo.sync({ relays: [add('r1', relay('jo', 'sam', { status: 'delivered' }))] });
  assert.equal((await kim.load()).tables.relays.length, 0);
  assert.equal((await kim.sync({ relays: [add('r2', relay('jo', 'sam', { text: 'forged' }))] })).refused, 1);
  await kim.sync({ relays: [{ op: 'update', id: 'r1', patch: { reply: 'forged' } }, { op: 'remove', id: 'r1' }] });
  await sam.sync({ relays: [{ op: 'remove', id: 'r1' }] }); // only the sender can take it back
  await sam.sync({ relays: [{ op: 'update', id: 'r1', was: 'delivered', patch: { status: 'done', reply: 'Pasta', from_person: 'kim' } }] });
  await jo.sync({ relays: [{ op: 'update', id: 'r1', was: 'queued', patch: { status: 'delivered' } }] }); // an old phone can't reopen it
  const r = (await jo.load()).tables.relays[0];
  assert.deepEqual([r.id, r.status, r.reply, r.from_person], ['r1', 'done', 'Pasta', 'jo']);
  // Kim leaves, and their things go with them.
  await kim.call('account/delete', {});
  assert.equal((await kim.call('load')).status, 401);
  await jo.sync({ people: [{ op: 'remove', id: 'kim' }] });
  assert.deepEqual((await jo.load()).tables.people.map((p) => p.id), ['jo', 'sam']);
});

test('bad data is refused without losing the good', options, async () => {
  const d = await sam.sync({
    people: [{ op: 'update', id: 'jo', patch: { colour: 'red"><script>', user_id: 'x' } }, { op: 'remove', id: 'jo' }],
    events: [add('ok', event({ title: 'Fine\u0000' })), add('bad<', event()), add('back', event({ end_at: '2029-01-01T00:00:00Z' })), { op: 'drop', id: 'x' }, null],
  }, { chat: [{ id: 'c1', role: 'user', text: 'hello', at: new Date().toISOString() }] });
  assert.equal(d.refused, 5);
  assert.deepEqual(d.tables.events.map((e) => e.id).sort(), ['e1', 'ok']);
  assert.equal(d.tables.people.find((p) => p.id === 'jo').colour, '#C8553D');
  assert.equal(d.tables.people.length, 2);
  // Sending the same again (after a lost reply) changes nothing.
  assert.equal((await sam.sync({ events: [add('ok', event({ title: 'Twice' }))] }, { chat: [{ id: 'c1', role: 'user', text: 'hello', at: new Date().toISOString() }] })).tables.events.find((e) => e.id === 'ok').title, 'Fine');
  assert.equal((await sam.load()).chat.length, 1);
  assert.equal((await jo.load()).chat.length, 0);
});

test('only the owner does the owner’s jobs', options, async () => {
  assert.equal((await sam.call('family/invite', {})).status, 403);
  assert.equal((await sam.call('family/reset', { personId: 'jo' })).status, 403);
  assert.equal((await sam.call('ai/key', { key: 'sk-or-v1-aaaaaaaaaaaaaaaaaaaaaaaa' })).status, 403);
  assert.deepEqual(await sam.call('ai'), { status: 200, on: false });
  assert.equal((await sam.call('ai/ask', { messages: [{ role: 'user', content: 'hi' }] })).off, true);
  const old = code;
  code = (await jo.call('family/invite', {})).code;
  assert.notEqual(code, old);
  assert.equal((await stranger.call('signup', { email: 'x@example.com', password: 'password1', name: 'X', code: old })).status, 403);
});

test('forgotten and changed passwords', options, async () => {
  const { password } = await jo.call('family/reset', { personId: 'sam' });
  assert.equal((await sam.call('load')).status, 401);
  assert.equal((await sam.call('auth/sign-in/email', { email: 'sam@example.com', password: 'password1' })).status, 401);
  assert.equal((await sam.call('auth/sign-in/email', { email: 'sam@example.com', password })).status, 200);
  assert.equal((await sam.call('auth/change-password', { currentPassword: 'wrong-one', newPassword: 'password2' })).code, 'INVALID_PASSWORD');
  assert.equal((await sam.call('auth/change-password', { currentPassword: password, newPassword: 'password2', revokeOtherSessions: true })).status, 200);
  assert.equal((await sam.load()).personId, 'sam');
});

test('the calendar link', options, async () => {
  const { url } = await jo.call('calendar-link', { on: true });
  const res = await fetch(url); const ics = await res.text();
  assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.match(ics, /SUMMARY:Swimming gala \(sam\)/);
  assert.doesNotMatch(ics, /Pasta|secret/);
  await jo.call('calendar-link', { on: false });
  assert.equal((await fetch(url)).status, 404);
});

test('notifications go out once, and mark the message as delivered', options, async () => {
  const [{ user_id: samId }] = await db.query("select user_id from people where id = 'sam'");
  assert.equal((await sam.call('push/save', { endpoint: 'https://evil.example/x', keys: { p256dh: 'aa', auth: 'aa' } })).status, 400);
  const { createECDH, randomBytes } = await import('node:crypto');
  const k = createECDH('prime256v1'); k.generateKeys();
  const sent = []; const real = globalThis.fetch;
  globalThis.fetch = (u, o) => (String(u).startsWith('https://web.push.apple.com') ? (sent.push(o), Promise.resolve(new Response('', { status: 201 }))) : real(u, o));
  try {
    await sam.call('push/save', { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: k.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } });
    await jo.sync({ relays: [add('r9', relay('jo', 'sam', { deliver_at: new Date(Date.now() - 1000).toISOString() }))] });
    const [f] = await db.query('select id from families');
    await Promise.all([notify.tick(f.id), notify.tick(f.id), notify.tick(f.id)]);
    await new Promise((r) => { setTimeout(r, 200); });
    const log = await db.query("select key from push_log where user_id = $1 and key like 'relay%'", [samId]);
    assert.deepEqual(log, [{ key: 'relay-r9-0' }]);
    assert.ok(sent.length >= 1 && sent.length <= 2); // the morning rundown may be due too
    assert.equal((await db.query("select status from relays where id = 'r9'"))[0].status, 'delivered');
  } finally { globalThis.fetch = real; }
});

test('guessing passwords is slowed down', options, async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await stranger.call('auth/sign-in/email', { email: 'jo@example.com', password: `guess-${i}` }, { headers: { 'X-Real-IP': '203.0.113.9' } })).status);
  assert.ok(codes.includes(429), codes.join());
});

test('when the owner leaves someone takes over, and the last one out clears up', options, async () => {
  await jo.call('family/leave', {});
  assert.equal((await jo.load()).family, null);
  assert.equal((await jo.call('sync', { familyId: sam.familyId, changes: {} })).left, true);
  const d = await sam.load();
  assert.equal(d.family.createdBy, d.user.id);
  await sam.call('account/delete', {});
  assert.deepEqual(await db.query('select count(*)::int as n from families'), [{ n: 0 }]);
  assert.deepEqual(await db.query('select count(*)::int as n from events'), [{ n: 0 }]);
});
