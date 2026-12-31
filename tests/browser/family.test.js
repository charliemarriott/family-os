// Family OS used by five people at once, in real browsers at iPhone size.
//   TEST_DATABASE_URL=<a database it may wipe> npm run test:family
// Needs Playwright with Chromium on the computer. Skipped without either.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { playwright, joinEveryone, problems, SCREENS, phone, signUp } from './phones.js';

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

test('a late night shows when it ends on the next day, and isn’t tomorrow’s news', options, async () => {
  await Mum.wakeAt('2027-01-08T19:00:00');
  await Mum.say('Mum party tonight 10pm to 2am');
  const e = await event(Mum, 'Party'); assert.equal(e.end - e.start, 4 * 3600e3);
  await Mum.go('today'); assert.doesNotMatch(await Mum.text('.rundown'), /Tomorrow:[^.]*Party/);
  await Mum.go('calendar&2027-01-09');
  assert.match(await Mum.text('.event:has-text("Party")'), /Until\s+2am/);
  if (process.env.SHOTS) for (const h of ['calendar&2027-01-09', 'today']) { await Mum.go(h); await Mum.page.screenshot({ path: `${process.env.SHOTS}/${h.split('&')[0]}.png` }); }
  await Mum.wakeAt('2027-01-09T09:00:00');
});

test('the night the clocks go forward doesn’t lose anything', options, async () => {
  await Mum.wakeAt('2027-03-26T10:00:00');
  assert.doesNotMatch(await Mum.say('Harry flight Sunday 1:30am'), /couldn’t be saved/);
  await Mum.sync(); await Harry.sync();
  assert.ok(await event(Harry, 'Flight'));
  await Mum.wakeAt('2027-01-09T09:05:00');
});

test('dates in a photo, a PDF and a scanned PDF', options, async () => {
  const c = await browser.newContext({ deviceScaleFactor: 2 }); const pg = await c.newPage();
  const html = (t) => `<body style="font:22px Arial;padding:40px;width:700px;background:#fff"><h2>Hill School</h2><p>${t}</p>`;
  await pg.setContent(html('School disco on Friday 12 February from 6pm to 7.30pm.')); const png = await pg.screenshot();
  await pg.setContent(html('Parents evening is on Thursday 28 January from 4pm to 7pm.')); const pdf = await pg.pdf();
  await pg.setContent(html('Sports day is on Wednesday 9 June at 1pm.')); const scan = await pg.screenshot();
  await pg.setContent(`<img style="width:100%" src="data:image/png;base64,${scan.toString('base64')}">`); const scanned = await pg.pdf();
  await c.close();
  for (const [name, mimeType, buffer, want] of [['a.png', 'image/png', png, /disco/i], ['b.pdf', 'application/pdf', pdf, /Parents evening/i], ['c.pdf', 'application/pdf', scanned, /Sports day/i]]) {
    await Mum.go('calendar'); await Mum.tap('[data-action=bring]'); await Mum.tap('#sheet [data-action=email]');
    await Mum.page.setInputFiles('#letterFile', { name, mimeType, buffer });
    await Mum.page.waitForSelector('#emailPreview .preview', { timeout: 40000 });
    assert.match(await Mum.page.evaluate(() => document.querySelector('#emailPreview').innerText + [...document.querySelectorAll('#emailPreview input')].map((x) => x.value).join()), want, name);
    await Mum.tap('[data-action=email-add]');
  }
  await syncAll(Mum, Dad);
  const got = await Dad.state((s) => s.events.map((e) => e.title).join());
  for (const x of [/disco/i, /parents evening/i, /sports day/i]) assert.match(got, x);
});

test('removing someone’s name leaves nothing of theirs behind', options, async () => {
  await poke(Mum, (s) => {
    s.people.push({ ...s.people.find((p) => p.id === 'monty'), id: 'nanny', name: 'Nanny', userId: null, role: 'parent' });
    s.items.push({ id: 'nchore', kind: 'chore', title: 'Feed the cat', who: 'nanny', every: 'day', stars: 1, log: [] });
  });
  await Mum.sync();
  await Mum.go('family'); await Mum.tap('[data-action=edit-person][data-id=nanny]'); await Mum.tap('[data-action=delete-person]');
  await syncAll(Mum, Dad);
  assert.equal(await Dad.state((s) => s.items.some((x) => x.who === 'nanny' && !x.done)), false);
  for (const p of [Mum, Dad]) for (const s of SCREENS) { await p.go(s); assert.ok((await p.text()).length > 20, s); }
});

test('two new people can’t both be the same person, and a wrong code says so', options, async () => {
  await poke(Mum, (s) => { for (const n of ['Gran', 'Grandad']) s.people.push({ ...s.people.find((p) => p.id === 'monty'), id: n.toLowerCase(), name: n, userId: null, role: 'parent' }); });
  await Mum.sync();
  const code = await Mum.state((s) => s.family.inviteCode);
  const wrong = await phone(browser, origin, 'Nobody', DAY1, '#join=OTTER-AAAAA-AAAAA');
  await signUp(wrong); await wrong.page.waitForSelector('#authError:not([hidden])');
  assert.match(await wrong.text('#authError'), /code/i); await wrong.ctx.close();
  const two = [];
  for (const n of ['Gran', 'Grandad']) { const p = await phone(browser, origin, n, '2027-01-09T09:05:00', `#join=${code}`); await signUp(p); await p.page.waitForSelector('[data-pick=gran]'); two.push(p); }
  await Promise.all(two.map((p) => p.tap('[data-pick=gran]')));
  await Promise.any(two.map((p) => p.page.waitForSelector('.rundown')));
  await two[0].page.waitForTimeout(500);
  const late = []; for (const p of two) if (await p.page.locator('[data-pick]').count()) late.push(p);
  assert.equal(late.length, 1);
  assert.match(await late[0].text('#authError'), /already signed up/);
  await late[0].tap('[data-pick=grandad]'); await late[0].page.waitForSelector('.rundown');

  // Mum shuts one of them out. Their phone mustn't go on showing the family.
  await Mum.sync(); await Mum.go('family'); await Mum.tap('[data-action=edit-person][data-id=grandad]'); await Mum.tap('[data-action=delete-person]');
  await Mum.page.waitForTimeout(400);
  await late[0].sync().catch(() => {}); await late[0].page.waitForTimeout(400);
  assert.doesNotMatch(await late[0].text('body'), /Pasta bake|Swimming|Dentist/i);
  await late[0].page.reload(); await late[0].page.waitForSelector('#joinForm');

  // The other leaves by themselves, and comes back with the new code.
  const gran = two.find((p) => p !== late[0]);
  await gran.go('settings'); await gran.tap('[data-action=leave-family]'); await gran.page.waitForSelector('#joinForm');
  await gran.page.fill('#jCode', await Mum.state((s) => s.family.inviteCode)); await gran.tap('#joinForm [type=submit]');
  await gran.tap('[data-pick=gran]'); await gran.page.waitForSelector('[data-action=leave-family]'); // back in, on the screen they left from
  for (const p of two) await p.ctx.close();
});

test('signing out with no signal warns before losing anything', options, async () => {
  await Harry.go('today'); await Harry.ctx.setOffline(true);
  await Harry.say('we need pears'); await Harry.go('settings'); await Harry.tap('[data-action=sign-out]');
  await Harry.page.waitForTimeout(500);
  assert.match(await Harry.heard(), /sign out/i);
  await Harry.ctx.setOffline(false); await syncAll(Harry, Mum);
  assert.ok(await item(Mum, 'Pears'));
  await Harry.tap('[data-action=sign-out]'); await Harry.page.waitForSelector('#authForm');
  assert.equal(await Harry.page.evaluate(() => Object.keys(localStorage).filter((k) => /pears/i.test(localStorage[k])).length), 0);
});

test('a question closed without answering doesn’t come back later', options, async () => {
  await Mum.go('today');
  assert.match(await Mum.say('Harry has a sore knee'), /What shall I do with that/);
  await Mum.page.keyboard.press('Escape');
  await Mum.say('Monty has a cold');
  await Mum.tap('#sheet [data-action=settle] >> nth=0'); await Mum.page.waitForTimeout(80);
  assert.equal(await Mum.page.isVisible('#sheet'), false);
});

test('nothing went wrong inside any page', options, () => assert.deepEqual(problems, []));

test('a normal week can be tapped in, and turns up on the other phones', options, async () => {
  await Dad.go('today');
  await Dad.page.evaluate("import('./js/firstday.js').then((m) => m.firstDayClick('week-start'))");
  await Dad.tap('#sheet label:has-text("Dad")'); await Dad.tap('#sheet label:has-text("Harry")');
  await Dad.tap('[data-title=Rugby]'); await Dad.tap('#sheet label:has-text("Wed")'); await Dad.tap('#sheet label:has-text("Sat")');
  await Dad.tap('#sheet [type=submit]');
  assert.equal(await Dad.page.locator('[data-action=week-undo]').count(), 2);
  assert.equal(await Dad.tooWide(), false);
  await Dad.tap('[data-action=week-done]');
  await syncAll(Dad, Mum);
  const e = await event(Mum, 'Rugby');
  assert.deepEqual([e.repeat, e.people], ['week', ['harry']]);
  assert.deepEqual(problems, []);
});
