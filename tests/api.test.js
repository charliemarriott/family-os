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

test('problems ticked off are shared, and one yes can cover several lifts', options, async () => {
  await jo.load(); await sam.load();
  const row = { kind: 'sorted', data: { by: 'jo', title: 'A clash', until: Date.now() + 864e5 } };
  assert.equal((await jo.sync({ items: [add('s-abc123', row)] })).refused, 0);
  assert.ok((await sam.load()).tables.items.some((x) => x.id === 's-abc123' && x.kind === 'sorted'));
  assert.equal((await jo.sync({ items: [{ op: 'remove', id: 's-abc123' }] })).refused, 0);
  assert.ok(!(await db.query("select 1 from trash where id = 's-abc123'")).length); // nothing to bring back
  const start = Date.parse('2030-01-01T10:00:00Z');
  const lifts = (list) => relay('jo', 'sam', { text: 'if you can take them', action: { type: 'lifts', start, list } });
  assert.equal((await jo.sync({ relays: [add('many', lifts([{ event: 'a', start }, { event: 'b', start }]))] })).refused, 0);
  for (const bad of [[], undefined, [{ event: '../x', start }], [{ event: 'a', start: 'soon' }], [null]]) assert.equal((await jo.sync({ relays: [add('bad', lifts(bad))] })).refused, 1);
  await jo.sync({ relays: [{ op: 'remove', id: 'many' }] });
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

test('deleted things can be brought back, by the right people', options, async () => {
  await jo.sync({ events: [{ op: 'remove', id: 'ok' }], memories: [{ op: 'remove', id: 'm1' }], items: [{ op: 'remove', id: 'i1' }] });
  assert.deepEqual((await sam.call('trash')).trash.map((t) => [t.id, t.title, t.by]), [['ok', 'Fine', 'jo'], ['kim', 'kim', 'jo']]); // not Jo's private memory, not shopping
  assert.equal((await sam.call('trash/restore', { kind: 'memories', id: 'm1' })).status, 404);
  assert.equal((await sam.call('trash/restore', { kind: 'families', id: 'x' })).status, 400);
  assert.equal((await sam.call('trash/restore', { kind: 'events', id: 'ok' })).status, 200);
  assert.equal((await jo.call('trash/restore', { kind: 'memories', id: 'm1' })).status, 200);
  const d = await jo.load();
  assert.equal(d.tables.events.find((e) => e.id === 'ok').start_at, '2030-01-01T10:00:00.000Z');
  assert.equal(d.tables.memories.find((m) => m.id === 'm1').private, true);
  assert.deepEqual((await sam.load()).tables.memories.map((m) => m.id), ['m2']);
  assert.equal((await sam.call('trash/restore', { kind: 'events', id: 'ok' })).status, 404);
});

test('a recovery code works once, and only for its owner', options, async () => {
  assert.equal((await jo.call('recovery')).on, false);
  const { code: rec } = await jo.call('recovery/new', { password: 'password1' });
  assert.equal((await jo.call('recovery')).on, true);
  const go = (email, c, password = 'password9') => stranger.call('recover', { email, code: c, password });
  assert.equal((await go('sam@example.com', rec)).status, 403);
  assert.equal((await go('jo@example.com', `${rec.slice(0, -1)}${rec.endsWith('A') ? 'B' : 'A'}`)).status, 403);
  assert.equal((await go('jo@example.com', rec, 'short')).status, 400);
  assert.equal((await go('JO@example.com ', rec.toLowerCase().replaceAll('-', ' '))).status, 200);
  assert.equal((await go('jo@example.com', rec)).status, 403);
  assert.equal((await jo.call('load')).status, 401); // signed out everywhere
  assert.equal((await jo.call('auth/sign-in/email', { email: 'jo@example.com', password: 'password9' })).status, 200);
  assert.equal((await jo.load()).personId, 'jo');
});

test('lifts and yes-or-no plans are shared safely, and older phones still work', options, async () => {
  const lift = (by) => add('l-ok-2030-01-01', { kind: 'lift', data: { event: 'ok', day: '2030-01-01', by } });
  await jo.sync({ items: [lift('jo')] });
  await sam.sync({ items: [lift('sam')] }); // too late: Jo got there first
  assert.equal((await sam.load()).tables.items.find((i) => i.kind === 'lift').data.by, 'jo');
  await sam.sync({ items: [{ op: 'remove', id: 'l-ok-2030-01-01' }] });
  assert.ok(!(await jo.call('trash')).trash.some((t) => t.id.startsWith('l-')));
  const action = { type: 'event', title: 'Cinema', start: 1, end: 2, people: ['sam'] };
  await sam.sync({ relays: [add('r-act', { ...relay('sam', 'jo'), kind: 'ask', action }), add('r-old', relay('sam', 'jo'))] });
  await jo.sync({ relays: [{ op: 'update', id: 'r-act', was: 'queued', patch: { action: { ...action, title: 'Changed' }, status: 'done', reply: 'Yes' } }] });
  const got = (await jo.load()).tables.relays;
  assert.deepEqual(got.find((r) => r.id === 'r-act').action, action);
  assert.equal(got.find((r) => r.id === 'r-act').reply, 'Yes');
  assert.equal(got.find((r) => r.id === 'r-old').action, null);
  await jo.sync({ people: [{ op: 'update', id: 'sam', patch: { independent: true } }] });
  assert.equal((await sam.load()).tables.people.find((p) => p.id === 'sam').independent, true);
  await jo.sync({ people: [{ op: 'update', id: 'sam', patch: { independent: null } }] });
});

test('a present idea is hidden from the person it’s for', options, async () => {
  const gift = (who) => ({ kind: 'gift', data: { title: 'Head torch', for: who, by: 'jo', bought: false } });
  await jo.sync({ items: [add('g1', gift('sam')), add('kit1', { kind: 'kit', data: { title: 'PE kit', who: 'sam', days: [1] } }), add('ren1', { kind: 'renewal', data: { title: 'MOT', who: 'jo', date: '2030-01-01', months: 12 } })] });
  const seen = async (p) => (await p.load()).tables.items.map((x) => x.id).filter((x) => ['g1', 'kit1', 'ren1'].includes(x));
  assert.deepEqual(await seen(jo), ['g1', 'kit1', 'ren1']);
  assert.deepEqual(await seen(sam), ['kit1', 'ren1']);
  // Guessing the id doesn't help.
  await sam.sync({ items: [{ op: 'update', id: 'g1', patch: { data: { title: 'x', for: 'jo' } } }, { op: 'remove', id: 'g1' }] });
  assert.equal((await jo.load()).tables.items.find((x) => x.id === 'g1').data.for, 'sam');
  await jo.sync({ items: [{ op: 'remove', id: 'g1' }] });
  assert.ok((await jo.call('trash')).trash.some((t) => t.id === 'g1'));
  assert.ok(!(await sam.call('trash')).trash.some((t) => t.id === 'g1'));
  assert.equal((await sam.call('trash/restore', { kind: 'items', id: 'g1' })).status, 404);
  assert.equal((await jo.call('trash/restore', { kind: 'items', id: 'g1' })).status, 200);
  await jo.sync({ items: [{ op: 'remove', id: 'kit1' }, { op: 'remove', id: 'ren1' }] });
});

test('linked calendars fill themselves in', options, async () => {
  const { net, refreshFeeds, STALE } = await import('../server/feeds.js');
  const real = net.get; const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10).replaceAll('-', '');
  const cal = (...rows) => `BEGIN:VCALENDAR\r\n${rows.map(([uid, title, n]) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nLOCATION:Hall\r\nDTSTART:${day(n)}T100000Z\r\nDTEND:${day(n)}T110000Z\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR`;
  const linked = async (p) => (await p.load()).tables.events.filter((e) => e.source?.startsWith('feed:')).map((e) => e.title).sort();
  try {
    net.get = async () => '<html>';
    assert.equal((await jo.call('feeds/add', { url: 'https://example.com/a.ics', name: 'School', people: ['sam'] })).status, 400);
    // A school's page with a Subscribe link on it is as good as the link, but never one to a private machine.
    net.get = async (u) => (u.endsWith('.ics') ? cal(['p', 'Fair', 3]) : '<!doctype html><a href="webcal://school.example/c.ics">Subscribe</a>');
    assert.equal((await jo.call('feeds/add', { url: 'https://school.example/dates', name: 'Page', people: ['sam'] })).count, 1);
    await jo.call('feeds/remove', { id: (await jo.call('feeds')).feeds[0].id });
    net.get = async () => '<!doctype html><a href="webcal://10.0.0.1/c.ics">Subscribe</a>';
    assert.equal((await jo.call('feeds/add', { url: 'https://school.example/dates', name: 'Page', people: ['sam'] })).status, 400);
    net.get = async () => cal(['1', 'Sports day', 3], ['2', 'Play', 5]);
    assert.equal((await jo.call('feeds/add', { url: 'https://10.0.0.1/a.ics', name: 'School', people: ['sam'] })).status, 400);
    assert.equal((await jo.call('feeds/add', { url: 'webcal://example.com/secret-abc.ics', name: 'School', people: ['sam'] })).count, 2);
    assert.deepEqual(await linked(sam), ['Play', 'Sports day']);
    const list = await sam.call('feeds');
    assert.equal(list.feeds[0].name, 'School'); assert.equal(list.feeds[0].mine, false);
    assert.doesNotMatch(JSON.stringify([list, await sam.load(), await jo.call('feeds')]), /secret-abc/);
    // Phones can't change or fake them.
    const e = (await sam.load()).tables.events.find((x) => x.title === 'Play');
    await sam.sync({ events: [{ op: 'update', id: e.id, patch: { title: 'Hacked' } }, { op: 'remove', id: e.id }, add('fake', event({ source: e.source }))] });
    assert.deepEqual(await linked(sam), ['Play', 'Sports day']);
    // Later, one's renamed, one's gone and one's new.
    const [{ id: fid }] = await db.query('select id from families');
    net.get = async () => cal(['1', 'Sports day (moved)', 4], ['3', 'Trip', 6]);
    assert.equal(await refreshFeeds(fid), null); // too soon
    assert.ok(await refreshFeeds(fid, Date.now() + STALE + 1000));
    assert.deepEqual(await linked(jo), ['Sports day (moved)', 'Trip']);
    // If it breaks, what we had stays.
    net.get = async () => { throw new Error('status 404'); };
    await refreshFeeds(fid, Date.now() + 3 * STALE);
    assert.deepEqual(await linked(jo), ['Sports day (moved)', 'Trip']);
    assert.match((await jo.call('feeds')).feeds[0].problem, /stopped working/);
    net.get = async () => cal(['9', 'Appraisal', 2]);
    await sam.call('feeds/add', { url: 'https://example.com/work.ics', name: 'Work', people: ['sam'], busyOnly: true });
    const busy = (await jo.load()).tables.events.find((x) => x.title === 'Busy');
    assert.equal(busy.location, null);
    const school = (await sam.call('feeds')).feeds.find((f) => f.name === 'School');
    assert.equal((await sam.call('feeds/remove', { id: school.id })).status, 403);
    assert.equal((await jo.call('feeds/remove', { id: school.id })).status, 200);
    assert.deepEqual(await linked(jo), ['Busy']);
  } finally { net.get = real; }
});

test('someone’s own assistant (Muse) can use Family OS as them', options, async () => {
  const { Client } = await import('@modelcontextprotocol/client');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const { Client: OldClient } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport: OldTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const connect = async (key, C = Client, T = StreamableHTTPClientTransport) => {
    const c = new C({ name: 'test', version: '1' });
    await c.connect(new T(new URL(`${origin}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    c.use = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); const { text } = r.content[0]; if (r.isError) throw new Error(text); return JSON.parse(text); };
    return c;
  };
  assert.equal((await fetch(`${origin}/api/mcp`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await stranger.call('assistant/new', {})).status, 401);
  assert.equal((await jo.call('assistant')).on, false);
  const { key } = await jo.call('assistant/new', { canChange: true });
  assert.equal((await db.query('select hash from assistant_keys'))[0].hash.includes(key.slice(4)), false);
  await assert.rejects(connect(`fos_${'0'.repeat(48)}`));

  // Muse may use either the older or the newer version of the standard.
  const old = await connect(key, OldClient, OldTransport);
  assert.ok((await old.listTools()).tools.length === 19);
  assert.equal((await old.use('catch_up')).you_are_acting_for, 'jo');
  await old.close();

  const muse = await connect(key);
  const { tools } = await muse.listTools();
  assert.deepEqual(tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort(), ['catch_up', 'find_free_time', 'messages', 'search_family', 'shopping_list', 'whats_on']);

  const addOne = async (e) => { const { added, already_there: there, careful } = await muse.use('add_events', { events: [e] }); return { added: added[0], already_there: there?.[0], careful }; };

  // Dates are on a UK clock, summer and winter, and adding twice does nothing.
  const v = (await sam.load()).rev;
  const { added } = await addOne({ title: 'parents’ evening', start: '2031-07-01T18:00', people: ['Jo', 'sam'] });
  assert.equal(added.title, 'Parents’ evening');
  const row = (await sam.load()).tables.events.find((e) => e.id === added.id);
  assert.deepEqual([row.start_at, row.end_at, row.source, row.created_by], ['2031-07-01T17:00:00.000Z', '2031-07-01T18:00:00.000Z', 'muse', 'jo']);
  assert.notEqual((await sam.load()).rev, v);
  assert.ok((await addOne({ title: 'Parents’  Evening', start: '2031-07-01T17:00:00Z', people: ['everyone'] })).already_there);
  assert.match((await addOne({ title: 'Gym', start: '2031-07-01T18:30', people: ['me'] })).careful[0], /same time/);
  const trip = (await addOne({ title: 'Trip', start: '2031-03-29', end: '2031-03-31', people: ['everyone'] })).added; // the clocks change in the middle
  assert.deepEqual([trip.date, trip.last_date], ['2031-03-29', '2031-03-31']);
  const moved = (await muse.use('change_event', { id: trip.id, start: '2031-04-05' })).changed;
  assert.deepEqual([moved.date, moved.last_date], ['2031-04-05', '2031-04-07']);
  const club = (await addOne({ title: 'Chess', start: '2031-01-06T16:00', people: ['sam'], repeat: 'week', repeat_until: '2031-02-03' })).added;
  await muse.use('remove_event', { id: club.id, only_date: '2031-01-13' });
  await muse.use('change_event', { id: club.id, start: '2031-01-20T16:30' });
  const week = async (from) => (await muse.use('whats_on', { from, days: 7, person: 'sam' })).events.filter((e) => e.title === 'Chess').map((e) => e.start);
  assert.deepEqual([await week('2031-01-06'), await week('2031-01-13'), await week('2031-02-03'), await week('2031-02-10')], [['2031-01-06T16:30'], [], ['2031-02-03T16:30'], []]);
  for (const id of [added.id, trip.id, club.id]) await muse.use('remove_event', { id });
  assert.ok((await jo.call('trash')).trash.some((t) => t.id === added.id));
  await assert.rejects(addOne({ title: 'x', start: '2031-02-30', people: ['me'] }), /isn’t a date/);
  await assert.rejects(addOne({ title: 'x', start: '2031-02-03', people: ['Bob'] }), /nobody called “Bob”.*jo, sam/);

  // Linked calendars stay read-only.
  const linked = (await jo.load()).tables.events.find((e) => e.source?.startsWith('feed:'));
  await assert.rejects(muse.use('remove_event', { id: linked.id }), /linked calendar/);

  assert.deepEqual(await muse.use('add_shopping', { items: ['oat milk', 'Oat Milk', 'bread'] }), { added: ['Oat milk', 'Bread'], already_there: 1 });
  assert.deepEqual(await muse.use('tick_shopping', { items: ['bread', 'gold'] }), { ticked: ['Bread'], not_on_the_list: ['gold'] });
  await muse.use('add_shopping', { items: ['bread'] }); // back on, not twice
  const shop = (await sam.load()).tables.items.filter((i) => i.kind === 'shop');
  assert.deepEqual(shop.map((i) => [i.data.text, i.data.cat, i.data.done]).sort(), [['Bread', 'Bakery', false], ['Oat milk', 'Fridge', false]]);
  await muse.use('plan_dinners', { dinners: [{ date: '2031-01-06', dinner: 'curry' }] });
  assert.equal((await muse.use('plan_dinners', { dinners: [{ date: '2031-01-06', dinner: 'pie' }] })).planned[0].instead_of, 'Curry');

  // Messages: as themselves, and nobody else's. Private memories never.
  await muse.use('message_family', { to: 'sam', kind: 'ask', text: 'about the car' });
  assert.ok((await muse.use('message_family', { to: 'sam', kind: 'ask', text: 'About the car' })).already_waiting_for);
  const { key: samKey } = await sam.call('assistant/new', { canChange: false });
  const samMuse = await connect(samKey);
  assert.equal((await samMuse.listTools()).tools.length, 6);
  await assert.rejects(samMuse.use('add_shopping', { items: ['sweets'] }));
  assert.equal((await samMuse.use('messages')).waiting_for_you.length, 0); // still waiting for a good moment
  await db.query("update relays set status = 'delivered' where text = 'about the car'");
  const [ask] = (await samMuse.use('messages')).waiting_for_you;
  assert.deepEqual([ask.from, ask.text], ['jo', 'about the car']);
  await assert.rejects(muse.use('answer_message', { id: ask.id, reply: 'forged' }), /No message/);
  const samNow = await connect((await sam.call('assistant/new', {})).key);
  await samNow.use('answer_message', { id: ask.id, reply: 'Fine' });
  assert.equal((await muse.use('messages')).you_sent.find((m) => m.id === ask.id).reply, 'Fine');
  await jo.sync({ relays: [{ op: 'remove', id: ask.id }] });
  assert.deepEqual((await muse.use('search_family', { words: 'shared' })).notes.map((n) => n.text), ['shared']);
  assert.deepEqual((await muse.use('search_family', { words: 'secret' })).notes, []);

  // Saying yes through an assistant does what tapping Yes in the app does.
  const swim = (await addOne({ title: 'Swim', start: '2031-01-08T16:00', people: ['sam'] })).added;
  assert.equal(swim.taken_by, 'nobody yet');
  const start = Date.parse('2031-01-08T16:00Z');
  await sam.sync({ relays: [
    add('r-lift', { ...relay('sam', 'jo'), status: 'delivered', action: { type: 'lift', event: swim.id, start } }),
    add('r-film', { ...relay('sam', 'jo'), status: 'delivered', action: { type: 'event', title: 'Film', start: start + 864e5, end: start + 9e7, people: ['sam', 'gone'] } }),
    add('r-maybe', { ...relay('sam', 'jo'), status: 'delivered', action: { type: 'event', title: 'Party', start: start + 864e5, end: start + 9e7, people: ['sam'] } }),
  ] });
  await muse.use('answer_message', { id: 'r-lift', reply: 'Yes' });
  await muse.use('answer_message', { id: 'r-film', reply: 'sure' });
  await muse.use('answer_message', { id: 'r-maybe', reply: 'Yes but not that late' });
  const that = (await muse.use('whats_on', { from: '2031-01-08', days: 2 })).events.map((e) => [e.title, e.people, e.taken_by]);
  assert.deepEqual(that, [['Swim', ['sam'], 'jo'], ['Film', ['sam'], 'nobody yet']]);
  await muse.use('who_is_taking_them', { id: swim.id, date: '2031-01-08', who: 'nobody needed' });
  assert.equal((await muse.use('whats_on', { from: '2031-01-08', days: 1 })).events[0].taken_by, 'no lift needed');

  // One email's worth in one go: the good ones are saved and the rest explained.
  const batch = await muse.use('add_events', { events: [
    { title: 'Nativity', start: '2031-12-10T14:00', people: 'the kids', notes: 'Bring a tea towel' },
    { title: 'Inset day', start: '2031-12-12', people: ['Bob'] },
    { title: 'Nativity', start: '2031-12-10T14:00', people: 'sam' },
  ] });
  assert.deepEqual([batch.added.map((e) => [e.title, e.people, e.day]), batch.already_there.length, batch.not_added.map((e) => e.title)], [[['Nativity', ['sam'], 'Wednesday 10 December 2031']], 1, ['Inset day']]);

  // Changing one of something that repeats leaves the others alone, and keeps its lift.
  const drama = (await addOne({ title: 'Drama', start: '2031-05-05T16:00', people: 'sam', repeat: 'week' })).added;
  await muse.use('who_is_taking_them', { id: drama.id, date: '2031-05-12', who: 'me' });
  const { changed_just_this_one: just } = await muse.use('change_event', { id: drama.id, only_date: '2031-05-12', start: '2031-05-13T17:00' });
  assert.deepEqual([just.start, just.end, just.taken_by], ['2031-05-13T17:00', '2031-05-13T18:00', 'jo']);
  const dramas = (await muse.use('whats_on', { from: '2031-05-05', days: 15 })).events.filter((e) => e.title === 'Drama');
  assert.deepEqual(dramas.map((e) => [e.start, e.taken_by]), [['2031-05-05T16:00', 'nobody yet'], ['2031-05-13T17:00', 'jo'], ['2031-05-19T16:00', 'nobody yet']]);
  await assert.rejects(muse.use('change_event', { id: drama.id, start: '2031-05-21T16:00' }), /isn’t on Wednesday/); // a Wednesday would have been ignored
  await assert.rejects(muse.use('change_event', { id: drama.id, only_date: '2031-05-20', title: 'x' }), /next one is 2031-05-26/);

  // Free time leaves out what's on, and whoever is giving the lift is busy too.
  const free = (args) => muse.use('find_free_time', { people: 'jo and sam', from: '2031-05-13', days: 1, earliest: '16:00', latest: '20:00', ...args });
  assert.deepEqual((await free()).free[0].free, ['16:00 to 17:00', '18:00 to 20:00']);
  assert.deepEqual((await free({ people: 'jo', minutes: 90 })).free[0].free, ['18:00 to 20:00']);
  assert.ok((await free({ minutes: 200 })).none);
  await assert.rejects(free({ earliest: '6pm' }), /HH:MM/);

  // Shopping matches loosely, but never guesses between two.
  await muse.use('add_shopping', { items: 'eggs, brown rice, white rice' });
  const ticks = await muse.use('tick_shopping', { items: ['6 free range eggs', 'rice', 'Hovis bread 800g'] });
  assert.deepEqual([ticks.ticked, ticks.which_one[0].could_be.sort(), ticks.not_on_the_list], [['Eggs', 'Bread'], ['Brown rice', 'White rice'], []]);
  const menu = await muse.use('plan_dinners', { dinners: [{ date: '2031-01-07', dinner: 'risotto', ingredients: ['stock', 'white rice'] }], add_to_shopping: true });
  assert.deepEqual(menu.added_to_shopping, ['Stock']);

  // Notes, things that run out, and chores.
  await muse.use('remember', { text: 'The boiler man is Dave' });
  assert.equal((await muse.use('search_family', { words: 'who is the boiler man' })).notes[0].text, 'The boiler man is Dave');
  await muse.use('track_renewal', { what: 'car MOT', date: '2031-03-01' });
  assert.equal((await muse.use('track_renewal', { what: 'Car MOT', date: '2031-03-02' })).was, '2031-03-01');
  assert.equal((await sam.load()).tables.items.filter((i) => i.kind === 'renewal' && i.data.title === 'Car MOT').length, 1);
  await jo.sync({ items: [add('bins', { kind: 'chore', data: { title: 'Put the bins out', who: 'sam', every: 'day', stars: 1, log: [] } })] });
  assert.equal((await muse.use('tick_chore', { chore: 'bins' })).done, 'Put the bins out (sam)');
  await assert.rejects(muse.use('tick_chore', { chore: 'bins' }), /all done/);

  // Asking someone to take them, so a yes settles it.
  await muse.use('message_family', { to: 'sam', kind: 'ask', text: 'if you can take yourself', lift_for: { id: drama.id, date: '2031-05-19' } });
  assert.equal((await db.query("select action from relays where text = 'if you can take yourself'"))[0].action.type, 'lift');
  await db.query("delete from relays where text = 'if you can take yourself'");
  await assert.rejects(muse.use('message_family', { to: 'everyone', kind: 'tell', text: 'hi', lift_for: { id: drama.id, date: '2031-05-19' } }), /one other person/);

  // The morning summary, in one call. A key that can only look says so.
  const soon = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await addOne({ title: 'Judo', start: `${soon}T16:00`, people: 'sam' });
  const up = await muse.use('catch_up');
  const judo = up.needs_sorting.find((x) => x.problem === 'Nobody’s taking sam to Judo');
  assert.ok(judo.ideas.includes('I’ll take them') && judo.events[0].id);
  await assert.rejects(muse.use('mark_sorted', { id: judo.id }), /who_is_taking_them/);
  await addOne({ title: 'Dentist', start: `${soon}T16:00`, people: 'jo' });
  await addOne({ title: 'Vet', start: `${soon}T16:15`, people: 'jo' });
  const twice = (await muse.use('catch_up')).needs_sorting.find((x) => /Dentist and Vet/.test(x.problem));
  assert.ok(twice.can_mark_sorted);
  await muse.use('mark_sorted', { id: twice.id });
  assert.equal((await muse.use('catch_up')).needs_sorting.some((x) => x.id === twice.id), false);
  assert.deepEqual(up.answers_to_you.filter((x) => x.text === 'about the car'), []); // that one was removed
  const looker = await connect((await sam.call('assistant/new', { canChange: false })).key);
  assert.match(looker.getInstructions(), /can only look/);
  assert.doesNotMatch(muse.getInstructions(), /can only look/);

  // A replaced or removed key stops at once.
  await assert.rejects(samMuse.use('messages'));
  assert.ok((await jo.call('assistant')).lastUsedAt);
  await jo.call('assistant/remove', {});
  await assert.rejects(muse.use('whats_on'));
});

test('changes to different parts of the same thing are both kept', options, async () => {
  await jo.sync({ items: [add('job', { kind: 'chore', data: { title: 'Bins', stars: 1, note: 'x', log: [{ date: '2031-01-01', by: 'sam' }] } })], events: [add('sw', event({ repeat: 'week' }))] });
  const from = { data: { title: 'Bins', stars: 1, note: 'x', log: [{ date: '2031-01-01', by: 'sam' }] } };
  await sam.sync({ items: [{ op: 'update', id: 'job', from, patch: { data: { ...from.data, log: [...from.data.log, { date: '2031-01-02', by: 'sam' }] } } }], events: [{ op: 'update', id: 'sw', from: { skips: [] }, patch: { skips: ['2031-01-08'] } }] });
  const { note, ...rest } = from.data;
  await jo.sync({ items: [{ op: 'update', id: 'job', from, patch: { data: { ...rest, stars: 3, log: [] } } }], events: [{ op: 'update', id: 'sw', from: { skips: [] }, patch: { skips: ['2031-01-15'] } }] });
  const d = await jo.load();
  assert.deepEqual(d.tables.items.find((x) => x.id === 'job').data, { title: 'Bins', stars: 3, log: [{ date: '2031-01-02', by: 'sam' }] });
  assert.deepEqual(d.tables.events.find((x) => x.id === 'sw').skips.sort(), ['2031-01-08', '2031-01-15']);
  // A phone on an older version doesn't say what it changed it from, and still works.
  await sam.sync({ items: [{ op: 'update', id: 'job', patch: { data: { title: 'Old' } } }] });
  assert.deepEqual((await jo.load()).tables.items.find((x) => x.id === 'job').data, { title: 'Old' });
  assert.equal((await jo.sync({ items: [{ op: 'update', id: 'job', from: { data: {} }, patch: { data: { title: 'y'.repeat(30000) } } }] })).refused, 1);
  // The same dinner planned twice: the first stays.
  const dinner = (title) => add('meal-2031-02-01', { kind: 'meal', data: { date: '2031-02-01', title } });
  assert.equal((await jo.sync({ items: [dinner('Pie')] })).refused, 0);
  assert.equal((await jo.sync({ items: [dinner('Pie')] })).refused, 0); // sent twice after a bad signal
  assert.equal((await sam.sync({ items: [dinner('Curry')] })).refused, 1);
  await jo.sync({ items: ['job', 'meal-2031-02-01'].map((id) => ({ op: 'remove', id })), events: [{ op: 'remove', id: 'sw' }] });
});

test('nobody can answer a message for someone else, or change what they were asked', options, async () => {
  const action = { type: 'event', title: 'Cinema', start: 1, end: 2, people: ['sam'] };
  await sam.sync({ relays: [add('f1', relay('sam', 'jo', { status: 'done', reply: 'Yes', action, self: true })), add('f2', relay('sam', 'jo', { status: 'delivered' }))] });
  const get = async (id) => (await jo.load()).tables.relays.find((r) => r.id === id);
  assert.deepEqual([(await get('f1')).status, (await get('f1')).reply, (await get('f1')).self], ['delivered', null, false]);
  await sam.sync({ relays: [{ op: 'update', id: 'f2', was: 'delivered', patch: { status: 'done', reply: 'Yes' } }, { op: 'update', id: 'f2', patch: { reply: 'Yes' } }] });
  assert.deepEqual([(await get('f2')).status, (await get('f2')).reply], ['delivered', null]);
  await jo.sync({ relays: [{ op: 'update', id: 'f2', was: 'delivered', patch: { status: 'done', reply: 'No', text: 'something else' } }] });
  assert.deepEqual([(await get('f2')).status, (await get('f2')).reply, (await get('f2')).text], ['done', 'No', 'about tea']);
  await sam.sync({ relays: [{ op: 'update', id: 'f2', patch: { reply: 'Yes' } }] });
  assert.equal((await get('f2')).reply, 'No');
  assert.equal((await sam.sync({ relays: [add('f3', relay('sam', 'jo', { action: { type: 'event', title: 'x', start: 'soon' } }))] })).refused, 1);
  await sam.sync({ relays: [add('f4', relay('sam', 'sam', { self: true, status: 'done', replied_at: new Date().toISOString() }))] }); // a to-do of your own can arrive done
  assert.equal((await sam.load()).tables.relays.find((r) => r.id === 'f4').status, 'done');
  await sam.sync({ relays: ['f1', 'f2', 'f4'].map((id) => ({ op: 'remove', id })) });
});

test('someone with the code sees nothing until they say who they are, and can be shut out', options, async () => {
  const eve = new Phone();
  await eve.call('signup', { email: 'eve@example.com', password: 'password1', name: 'Eve', code });
  await eve.call('family/join', { code });
  const d = await eve.load();
  assert.ok(d.tables.people.length); assert.equal(d.personId, null);
  for (const t of ['events', 'items', 'memories', 'relays']) assert.deepEqual(d.tables[t], []);
  for (const path of ['calendar-link', 'trash', 'feeds']) assert.equal((await eve.call(path)).status, 403);
  assert.equal((await eve.call('calendar-link', { on: true })).status, 403);

  await eve.call('family/claim', { person: person('eve') });
  await jo.sync({ relays: [add('to-eve', relay('jo', 'eve', { status: 'delivered', text: 'only for eve' }))] });
  assert.equal((await eve.load()).tables.relays.length, 1);
  assert.equal((await sam.call('family/claim', { personId: 'eve' })).status, 409);
  const { url } = await jo.call('calendar-link', { on: true });
  assert.equal((await sam.call('family/remove', { personId: 'eve' })).status, 403);
  assert.equal((await jo.call('family/remove', { personId: 'jo' })).status, 400);
  const old = code;
  code = (await jo.call('family/remove', { personId: 'eve' })).code;
  assert.notEqual(code, old);
  assert.equal((await eve.load()).family, null);
  assert.equal((await eve.call('family/join', { code: old })).status, 404);
  assert.equal((await fetch(url)).status, 404);
  // Whoever signs up as Eve next doesn't find the first one's messages.
  assert.equal((await db.query("select 1 from relays where to_person = 'eve'")).length, 0);
  await eve.call('account/delete', {});
  await jo.sync({ people: [{ op: 'remove', id: 'eve' }] });
});

test('a new password cuts off lost phones, assistants and copied keys', options, async () => {
  const [{ user_id: samId }] = await db.query("select user_id from people where id = 'sam'");
  const plant = async () => {
    await db.query("insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://web.push.apple.com/lost', $1, 'a', 'a')", [samId]);
    await sam.call('assistant/new', {});
  };
  const left = async () => (await db.query('select user_id from push_subscriptions where user_id = $1 union all select user_id from assistant_keys where user_id = $1', [samId])).length;
  assert.equal((await sam.call('recovery/new', {})).status, 403);
  assert.equal((await sam.call('recovery/new', { password: 'wrong-one' })).status, 403);
  await plant(); assert.equal(await left(), 2);
  assert.equal((await sam.call('auth/change-password', { currentPassword: 'wrong-one', newPassword: 'password3' })).code, 'INVALID_PASSWORD');
  assert.equal(await left(), 2);
  assert.equal((await sam.call('auth/change-password', { currentPassword: 'password2', newPassword: 'password3', revokeOtherSessions: true })).status, 200);
  assert.equal(await left(), 0);
  await plant();
  const { code: rec } = await sam.call('recovery/new', { password: 'password3' });
  assert.equal((await stranger.call('recover', { email: 'sam@example.com', code: rec, password: 'password4' })).status, 200);
  assert.equal(await left(), 0);
  assert.equal((await sam.call('auth/sign-in/email', { email: 'sam@example.com', password: 'password4' })).status, 200);
  await plant(); await sam.call('recovery/new', { password: 'password4' });
  const { password } = await jo.call('family/reset', { personId: 'sam' });
  assert.equal(await left(), 0);
  assert.equal((await db.query('select 1 from recovery where user_id = $1', [samId])).length, 0);
  await sam.call('auth/sign-in/email', { email: 'sam@example.com', password });
  await sam.load();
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
    // Each thing due was sent exactly once, however many were looking.
    assert.equal(sent.length, (await db.query('select key from push_log where user_id = $1', [samId])).length);
    assert.equal((await db.query("select status from relays where id = 'r9'"))[0].status, 'delivered');
  } finally { globalThis.fetch = real; }
});

test('guessing passwords is slowed down', options, async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await stranger.call('auth/sign-in/email', { email: 'jo@example.com', password: `guess-${i}` }, { headers: { 'X-Real-IP': '203.0.113.9' } })).status);
  assert.ok(codes.includes(429), codes.join());
});

test('guessing recovery codes is slowed down', options, async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await stranger.call('recover', { email: 'jo@example.com', code: 'AAAAA-AAAAA-AAAAA-AAAAA', password: 'password1' }, { headers: { 'X-Real-IP': '203.0.113.10' } })).status);
  assert.deepEqual([codes[0], codes.at(-1)], [403, 429]);
});

test('when the owner leaves someone takes over, and the last one out clears up', options, async () => {
  await jo.call('assistant/new', {});
  await jo.call('family/leave', {});
  assert.equal((await jo.load()).family, null);
  assert.equal((await db.query('select 1 from trash where owner_user is not null')).length, 0);
  assert.equal((await db.query("select 1 from assistant_keys k join \"user\" u on u.id = k.user_id where u.email = 'jo@example.com'")).length, 0);
  assert.equal((await jo.call('sync', { familyId: sam.familyId, changes: {} })).left, true);
  const d = await sam.load();
  assert.equal(d.family.createdBy, d.user.id);
  await sam.call('account/delete', {});
  assert.deepEqual(await db.query('select count(*)::int as n from families'), [{ n: 0 }]);
  assert.deepEqual(await db.query('select count(*)::int as n from events'), [{ n: 0 }]);
});

test('Siri and Share: adds things as you, and only you', options, async () => {
  const say = async (body, h = {}) => { const r = await fetch(`${origin}/api/say`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); return [r.status, await r.text()]; };
  const q = new Phone(); const other = new Phone();
  await db.query('delete from families');
  const phone = new Phone();
  assert.equal((await phone.call('signup', { email: 'quick@example.com', password: 'password1', name: 'Kim', code: 'SETUP-TEST' })).status, 200);
  await phone.call('family/create', { name: 'Quick', code: 'SETUP-TEST', members: [{ ...person('kim', 'parent'), name: 'Kim' }] });
  await phone.call('family/claim', { personId: 'kim' });
  const d = await phone.load(); const who = d.tables.people[0];
  assert.equal((await q.call('quick')).status, 401);
  const { key } = await phone.call('quick/new', {});
  assert.match(key, /^fq_[0-9a-f]{48}$/);
  assert.deepEqual((await say({ key: `fq_${'0'.repeat(48)}`, text: 'we need milk' }))[0], 401);
  assert.equal((await say({ text: 'we need milk' }))[0], 401);
  assert.equal((await say({ key: { $ne: 1 }, text: 'we need milk' }))[0], 401);

  assert.match((await say({ key, text: 'we need milk and eggs' }))[1], /^Added to the shopping list: Milk, Eggs/);
  assert.match((await say({ key, text: `${who.name} dentist on 5 march at 3pm` }))[1], /Dentist .*5 Mar.*3pm/i);
  await say({ key, text: 'Kim haircut on 5 june at 3pm' }); // summer time
  let now = await phone.load();
  assert.equal(new Date(now.tables.events.find((x) => x.title === 'Haircut').start_at).toISOString().slice(5, 16), '06-05T14:00');
  const e = now.tables.events.find((x) => x.title === 'Dentist' && x.source === 'text');
  assert.equal(new Date(e.start_at).toISOString().slice(5, 16), '03-05T15:00');
  assert.equal(now.tables.items.filter((x) => ['Milk', 'Eggs'].includes(x.data.text)).length, 2);
  assert.match((await say({ key, text: 'when is the dentist?' }))[1], /Dentist is .*5 Mar/i);
  assert.match((await say({ key, text: 'cancel the dentist' }))[1], /in the app/);
  assert.ok((await phone.load()).tables.events.some((x) => x.id === e.id));
  assert.equal((await say({ key, text: '' }))[0], 200);
  assert.equal((await say({ key, text: 'x'.repeat(16000) }))[1].slice(0, 15), 'That’s too long');

  // A letter waits to be checked, and nobody else sees it.
  const letter = 'Dear parents,\n\nThe Year 5 trip to the museum is on Tuesday 12 January 2027 from 9am to 3pm.\n\nParents’ evening is on Thursday 21 January 2027 at 4pm.\n\nThank you, the office';
  assert.match((await say({ key, text: letter }))[1], /^Found 2 things/);
  assert.match((await say({ key, text: letter }))[1], /already shared/);
  now = await phone.load();
  const f = now.tables.items.find((x) => x.kind === 'found');
  assert.equal(f.data.by, d.personId); assert.equal(f.data.n, 2);
  assert.ok(!now.tables.events.some((x) => /museum/.test(x.title)));
  const code2 = (await db.query('select invite_code from families'))[0].invite_code;
  assert.equal((await other.call('signup', { email: 'quick-other@example.com', password: 'password1', name: 'Pat', code: code2 })).status, 200);
  await other.call('family/join', { code: code2 });
  await other.call('family/claim', { person: person('pat') });
  const theirs = await other.load();
  assert.equal(theirs.personId, 'pat');
  assert.ok(!theirs.tables.items.some((x) => x.kind === 'found'));
  await other.sync({ items: [{ op: 'remove', id: f.id }] });
  assert.ok((await phone.load()).tables.items.some((x) => x.id === f.id));
  // Can't leave one for somebody else, either.
  await other.sync({ items: [add('planted', { kind: 'found', data: { by: d.personId, text: 'hello', title: 'x', n: 1, at: 1 } })] });
  assert.ok(!(await phone.load()).tables.items.some((x) => x.id === 'planted'));

  // Private memories aren't read out.
  await phone.sync({ memories: [add('hush', memory({ text: 'the surprise is a trampoline', owner_person: d.personId }))] });
  assert.doesNotMatch((await say({ key, text: 'what do you remember?' }))[1], /trampoline/);

  const next = (await phone.call('quick/new', {})).key;
  assert.equal((await say({ key, text: 'we need tea' }))[0], 401);
  assert.equal((await say({ key: next, text: 'we need tea' }))[0], 200);
  await phone.call('quick/remove', {});
  assert.equal((await say({ key: next, text: 'we need tea' }))[0], 401);
});
