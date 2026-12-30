// Family OS used by five people at once, in real browsers at iPhone size.
//   TEST_DATABASE_URL=<a database it may wipe> npm run test:family
// Needs Playwright with Chromium on the computer. Skipped without either.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { playwright, joinEveryone, problems, SCREENS, phone } from './phones.js';

const DB = process.env.TEST_DATABASE_URL;
const options = { skip: !DB ? 'set TEST_DATABASE_URL to run these' : !playwright ? 'needs Playwright' : false, timeout: 60e3 };
let server; let origin; let browser; let db;
let Mum; let Dad; let Charlie; let Harry; let Monty; let all;
const DAY1 = '2027-01-04T07:10:00'; // a Monday

const syncAll = async (...who) => { for (const p of who.length ? who : all) await p.sync(); };
const event = (p, title) => p.state((s, t) => s.events.find((e) => e.title === t), title);
const item = (p, title) => p.state((s, t) => s.items.find((x) => (x.title || x.text) === t), title);
const openEvent = async (p, title) => { await p.go('calendar'); await p.tap(`.event:has-text("${title}")`); };
// Change something without going through the screens.
const poke = (p, fn, arg) => p.page.evaluate(`import('./js/store.js').then(({ store }) => { (${fn})(store.state, ${JSON.stringify(arg ?? null)}); store.save(); })`);

before(async () => {
  if (options.skip) return;
  process.env.DATABASE_URL = DB; process.env.SETUP_CODE = 'SETUP-TEST'; delete process.env.VERCEL;
  const pg = (await import('pg')).default;
  const c = new pg.Client(DB); await c.connect();
  await c.query('drop schema public cascade; create schema public'); await c.end();
  const { serve } = await import('../serve.js');
  db = await import('../../server/db.js');
  server = await serve(0); origin = `http://localhost:${server.address().port}`;
  browser = await playwright.chromium.launch();
  ({ Mum, Dad, Charlie, Harry, Monty } = await joinEveryone(browser, origin, DAY1, 'SETUP-TEST'));
  all = [Mum, Dad, Charlie, Harry, Monty];
});
after(async () => { await browser?.close(); if (!server) return; server.closeAllConnections(); server.close(); await (await db.database()).end(); });

test('typed on one phone, seen on the others', options, async () => {
  for (const t of ['Monty swimming every Tuesday 4:30pm', 'Harry dentist Thursday 3pm', 'we need milk, eggs and bread', 'dinner tonight pasta bake', 'Monty needs swimming kit every Tuesday']) await Mum.say(t);
  await poke(Mum, (s) => { s.items.push({ id: 'table', kind: 'chore', title: 'Lay the table', who: 'monty', every: 'day', stars: 2, log: [] }); });
  await Mum.say('remind Harry to take the bins out');
  await Monty.say('tell Mum I got a merit');
  await syncAll(); await syncAll();
  assert.equal((await event(Monty, 'Swimming')).repeat, 'week');
  assert.match(await Dad.text(), /Pasta bake/);
});

test('every screen opens for everyone, and fits the phone', options, async () => {
  await Promise.all(all.map(async (p) => {
    for (const s of SCREENS) {
      await p.go(s);
      assert.ok((await p.text()).length > 20, `${p.name} ${s} is empty`);
      assert.equal(await p.tooWide(), false, `${p.name} ${s} is too wide`);
    }
    await p.go('today');
  }));
  assert.deepEqual(problems, []);
});

test('messages are there as soon as the phone is picked up', options, async () => {
  await Mum.wakeAt('2027-01-04T12:45:00');
  assert.match(await Mum.text(), /I got a merit/);
});

test('two people changing the same event both keep their change', options, async () => {
  await openEvent(Dad, 'Dentist'); await Dad.tap('[data-action=edit-event]');
  await openEvent(Mum, 'Dentist'); await Mum.tap('[data-action=edit-event]');
  await Mum.page.fill('#evFrom', '16:00'); await Mum.page.fill('#evTo', '16:30'); await Mum.tap('#sheet [type=submit]');
  await syncAll(Mum, Dad);
  await Dad.page.fill('#evPlace', 'High Street'); await Dad.tap('#sheet [type=submit]');
  await syncAll(Dad, Mum);
  const e = await event(Mum, 'Dentist');
  assert.equal(new Date(e.start).toISOString(), '2027-01-07T16:00:00.000Z');
  assert.equal(e.location, 'High Street');
});

test('ticking a chore while someone else edits it keeps the tick', options, async () => {
  await Dad.ctx.setOffline(true);
  await poke(Monty, (s) => { s.items.find((x) => x.id === 'table').log.push({ date: '2027-01-04', by: 'monty' }); });
  await poke(Dad, (s) => { const c = s.items.find((x) => x.id === 'table'); c.stars = 3; c.log.push({ date: '2027-01-03', by: 'monty' }); });
  await syncAll(Monty);
  await Dad.ctx.setOffline(false);
  await syncAll(Dad, Monty);
  const c = await item(Monty, 'Lay the table');
  assert.equal(c.stars, 3);
  assert.deepEqual(c.log.map((l) => l.date).sort(), ['2027-01-03', '2027-01-04']);
});

test('ticking someone else’s chore gives them the star', options, async () => {
  await poke(Mum, (s) => { s.items.push({ id: 'plants', kind: 'chore', title: 'Water plants', who: 'harry', every: 'day', stars: 1, log: [] }); });
  await Mum.go('home&chores'); await Mum.tap('[data-action=chore-toggle][data-id=plants]');
  assert.match(await Mum.heard(), /1 star for Harry/);
  await syncAll(Mum, Dad);
  assert.equal((await item(Dad, 'Water plants')).log.length, 1); // and everyone else sees it's done
});

test('two people planning the same dinner end up with one', options, async () => {
  for (const [p, t] of [[Mum, 'dinner Friday curry'], [Dad, 'dinner Friday fish pie']]) { await p.ctx.setOffline(true); await p.say(t); }
  await Mum.ctx.setOffline(false); await Mum.sync();
  await Dad.ctx.setOffline(false); await syncAll(Dad, Mum, Dad);
  const friday = (s) => s.items.filter((x) => x.kind === 'meal' && x.date === '2027-01-08').map((x) => x.title);
  assert.equal((await Mum.state(friday)).length, 1);
  assert.deepEqual(await Mum.state(friday), await Dad.state(friday));
});

test('a panel left open doesn’t leave the screen behind it out of date', options, async () => {
  await Dad.go('calendar'); await Dad.tap('.event:has-text("Swimming")');
  await Mum.say('Harry orthodontist Wednesday 2pm'); await syncAll(Mum, Dad);
  await Dad.tap('#sheet [data-action=close]');
  assert.match(await Dad.text(), /Orthodontist/);
});

test('a good time that ends at midnight is kept', options, async () => {
  await Dad.go('family'); await Dad.tap('[data-action=edit-person][data-id=dad]');
  await Dad.page.locator('[name=ts]').last().fill('21:00'); await Dad.page.locator('[name=te]').last().fill('00:00');
  await Dad.tap('#sheet [type=submit]');
  assert.deepEqual(await Dad.state((s) => s.people.find((p) => p.id === 'dad').goodTimes.at(-1)), [1260, 1440]);
  await Dad.tap('[data-action=edit-person][data-id=dad]');
  assert.equal(await Dad.page.locator('[name=te]').last().inputValue(), '00:00');
  await Dad.tap('#sheet [data-action=close]');
});

test('something deleted and undone isn’t still in Recently deleted', options, async () => {
  await openEvent(Mum, 'Orthodontist'); await Mum.tap('[data-action=delete-event]');
  await Mum.sync(); await Mum.tap('[data-action=undo]'); await Mum.sync();
  assert.ok(await event(Mum, 'Orthodontist'));
  const titles = await Mum.page.evaluate(async () => (await import('./js/store.js')).store.backend.trash().then((t) => t.map((x) => x.title)));
  assert.ok(!titles.includes('Orthodontist'));
});

test('no signal: the app opens, takes changes, and sends them later', options, async () => {
  await Harry.page.evaluate(() => navigator.serviceWorker.ready);
  await Harry.page.reload(); await Harry.page.waitForSelector('.rundown');
  await Harry.ctx.setOffline(true);
  await Harry.page.reload(); await Harry.page.waitForSelector('.rundown');
  await Harry.say('we need cereal');
  await Harry.page.waitForTimeout(400); // saved to the phone a moment later
  await Harry.page.reload(); await Harry.page.waitForSelector('.rundown');
  assert.match(await Harry.text(), /No signal/);
  await Harry.go('home&shopping'); assert.match(await Harry.text(), /Cereal/);
  await Harry.ctx.setOffline(false); await syncAll(Harry, Mum);
  assert.ok(await item(Mum, 'Cereal'));
  assert.doesNotMatch(await Harry.text(), /No signal/);
});

test('the kitchen screen moves on to the next day by itself', options, async () => {
  await Monty.wakeAt('2027-01-04T23:58:30'); await Monty.go('kitchen');
  assert.match(await Monty.text(), /Monday 4 January/);
  await Monty.ctx.clock.runFor(150e3);
  assert.match(await Monty.text(), /Tuesday 5 January/);
  assert.match((await Monty.text()).split(/tomorrow/i)[0], /Swimming/);
});

test('nothing went wrong inside any page', options, () => assert.deepEqual(problems, []));
