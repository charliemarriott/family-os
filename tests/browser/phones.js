// Five pretend iPhones for the browser tests: each is a separate browser with
// its own sign-in, its own clock and its own signal. Talks only to the local
// server the tests start, never to the live site.
import { createRequire } from 'node:module';

export const playwright = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return null; } })();

export const NAMES = ['Mum', 'Dad', 'Charlie', 'Harry', 'Monty'];
export const SCREENS = ['today', 'calendar', 'messages', 'home&shopping', 'home&meals', 'home&chores', 'home&kit', 'home&countdowns', 'ask', 'family', 'settings', 'memory', 'kitchen'];
export const problems = []; // anything that went wrong inside a page

// The weather service is pretend, so the tests need no internet.
const FORECAST = { current: { temperature_2m: 6, weather_code: 61, wind_speed_10m: 9, apparent_temperature: 3 }, daily: { time: ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'], weather_code: [61, 3, 71, 0], temperature_2m_max: [7, 8, 2, 5], temperature_2m_min: [1, 2, -2, 0], precipitation_probability_max: [70, 20, 60, 5] } };

export async function phone(browser, origin, name, time, hash = '') {
  const { defaultBrowserType, ...iPhone } = playwright.devices['iPhone 13'];
  const ctx = await browser.newContext({ ...iPhone, deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Europe/London' });
  await ctx.route(/open-meteo\.com/, (r) => r.fulfill({ json: r.request().url().includes('geocoding') ? { results: [{ name: 'Exeter', latitude: 50.7, longitude: -3.5, admin1: 'England' }] } : FORECAST, headers: { 'access-control-allow-origin': '*' } }));
  await ctx.clock.install({ time: new Date(time) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.stack}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET|Estimating resolution/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  page.on('dialog', (d) => d.accept());
  const p = {
    name, ctx, page,
    open: (h = '') => page.goto(`${origin}/app.html${h}`),
    async go(h) { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForFunction((x) => document.body.dataset.tab === x, h.split('&')[0]); },
    async say(text) { await page.fill('#composerInput', text); await page.press('#composerInput', 'Enter'); await page.waitForTimeout(60); return p.heard(); },
    // The message at the bottom, or the panel that opened.
    heard: () => page.evaluate(() => ['#toast', '#sheet'].map((s) => document.querySelector(s)).filter((x) => !x.hidden).map((x) => x.innerText.replace(/\s*\n\s*/g, ' | ')).join(' || ')),
    // Send what's changed here and fetch what others changed.
    sync: () => page.evaluate(async () => { const { store } = await import('./js/store.js'); await new Promise((r) => { setTimeout(r, 350); }); await store.backend.refresh(); }),
    text: (s = '#view') => page.innerText(s),
    state: (fn, arg) => page.evaluate(`import('./js/store.js').then(({ store }) => (${fn})(store.state, ${JSON.stringify(arg ?? null)}))`),
    // Pick the phone up again at another time.
    async wakeAt(t) { await ctx.clock.setSystemTime(new Date(t)); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(150); },
    tap: (s) => page.click(s),
    async tooWide() { return page.evaluate(() => { const d = document.documentElement; return d.scrollWidth > d.clientWidth; }); },
  };
  await p.open(hash);
  return p;
}

export async function signUp(p) {
  await p.page.fill('#aName', p.name);
  await p.page.fill('#aEmail', `${p.name.toLowerCase()}@example.com`);
  await p.page.fill('#aPw', 'password1');
  await p.tap('#authForm [type=submit]');
}

// Mum sets the family up and everyone else joins from her invite link.
export async function joinEveryone(browser, origin, time, setupCode) {
  const mum = await phone(browser, origin, 'Mum', time, `#join=${setupCode}`);
  await signUp(mum);
  await mum.page.fill('#fName', 'The Tests');
  await mum.page.fill('#fPeople', 'Mum, Dad, Charlie, Harry and Monty');
  await mum.tap('#createForm [type=submit]');
  await mum.tap('[data-pick=mum]');
  await mum.page.waitForSelector('.rundown');
  const code = await mum.state((s) => s.family.inviteCode);
  const others = await Promise.all(NAMES.slice(1).map(async (name) => {
    const p = await phone(browser, origin, name, time, `#join=${code}`);
    await signUp(p);
    await p.tap(`[data-pick=${name.toLowerCase()}]`);
    await p.page.waitForSelector('.rundown');
    return p;
  }));
  await mum.sync();
  return Object.fromEntries([mum, ...others].map((p) => [p.name, p]));
}
