# Family OS

A working prototype of version one of Family OS: one place for the family's
calendar, passed-on messages, morning rundowns and nudges. It's a website
that works on phones and laptops and can be added to an iPhone home screen
so it behaves like an app.

## What it does

1. **Family calendar, with no forms.** Type (or say) things like
   `Harry dentist Thursday 3pm` or `family dinner Sunday 6pm`, or paste a
   booking email, and it goes in the calendar for the right people.
2. **Message relay.** `ask Mum about my black tie` or
   `remind Harry to take the bins out tonight` doesn't go straight through.
   Family OS waits for that person's next good moment (their "good times",
   avoiding anything in their calendar), then chases reminders until they're done.
3. **Morning rundown.** Each person gets a short summary of their day, which
   can be read aloud.
4. **Proactive nudges.** What's coming up, what's still to do, replies to
   things you asked, and heads-ups for parents like "Does Harry need a lift?".

Left out on purpose for now: the iOS app, kitchen voice, smart home, full
personal agents and photo storage.

## What's new in version two

- **Monty** joins the demo family: Mum, Dad, Charlie (oldest), Harry and Monty (youngest).
- **Accounts.** Sign up and sign in with email, or "Continue with Google" once
  the online database is connected. A family is set up once; everyone else joins
  with its invite code and picks who they are.
- **Ask tab.** A family assistant you can ask "what's on tomorrow?", "when is
  Harry's dentist?", or tell to add things, pass messages on and remember facts.
  It uses AI through OpenRouter (free models only) and falls back to simple
  rules when AI isn't set up, so it always works.
- **Memory.** Facts Family OS keeps about each person and the family (sizes,
  routines, where things live). Shared with the family, or private to you. The
  assistant uses them.
- **Settings and profile.** Your name, password, your profile in the family,
  rundown time, light/dark, AI settings, notifications, download your data,
  leave the family, delete your account.
- **AI-written morning rundown** (optional, once AI is on).

## What's new in version three

- **A showcase page** (`index.html`): an exhibition-style tour with the real app
  running live inside a phone, a "try the brain" playground that uses the app's
  own parser, and a drag-the-clock demo of how messages wait for good moments.
  The app itself now lives at `app.html` (`/demo` opens it with the made-up family).
- **Home tab** with four parts:
  - **Shopping list**, shared, sorted into aisles automatically. Type
    `we need milk and eggs` anywhere.
  - **Meal planner** for the week. `dinner Friday fish and chips`, fill the gaps
    with ideas, and send every ingredient to the shopping list in one tap.
  - **Chores and stars**: daily and weekly jobs, a star chart that resets each
    Monday, and "swap jobs round" to rotate them between the kids.
  - **Countdowns**: Christmas, holidays and everyone's birthday.
- **Weather** on the Today screen and in the rundown ("rain at football, take a coat"),
  from Open-Meteo (free, no account). Set the town in Settings.
- **Kitchen display** (`#kitchen`): a big full-screen view for a tablet on the fridge.
- **Calendar files**: import a school or club calendar (.ics), export the family
  calendar to Apple, Google or Outlook.
- The assistant knows about the lists and can add shopping and plan meals.
- Keyboard shortcuts on a laptop: `/` or Ctrl/Cmd+K to type, 1 to 5 to switch sections.
- Hosted on **Vercel** (free plan), with a demo on GitHub Pages.

## What's new in version four

- **Real accounts and one shared family**, on a free Neon database. The first
  person starts the family with a private set-up link; everyone else joins with
  the invite code.
- **Works with no signal.** Changes are kept on the phone and sent later. Two
  people changing the same thing at once doesn't lose either change.
- **Repeating events**: `Sam swimming every Tuesday 4:30pm`. Tap any event to
  change it, or delete just one of a repeat.
- **Notifications** on a locked phone, at each person's good moments.
- **A private calendar link**, so Google or Apple Calendar (and any assistant
  that reads those) can show the family calendar.
- **Private means private.** Messages only reach the two people involved, and
  "just for me" memories only reach you. The server enforces it, not the app.

## What's new in version five

- **Linked calendars.** Paste a Google, Apple, Outlook, school or club calendar
  link once and its events appear by themselves, checked every few hours. The
  link stays on the server. "Only show Busy" hides the details.
- **Clash warnings**: someone in two places at once, or a child's event when no
  parent is free.
- **The week ahead**, sent to parents on Sunday at 6pm with clashes and dinners
  still to plan.
- **Recently deleted**: bring back anything from the last 30 days.
- **Recovery codes** for forgotten passwords.
- **A "Get set up" list** on Today, different for each phone.

## What's new in version six

- **School kit.** Say "Monty needs his PE kit every Tuesday" once. It comes up the
  night before, and stops by itself when the calendar says half term or holiday.
- **Renewals.** "Car MOT due 14 March" tells the right person four weeks ahead, and
  rolls on to next year when it's sorted.
- **Present ideas.** Hidden from the person they're for. The server never sends
  them to that person's phone.
- **Lifts.** When the kids have something on, parents see who's taking them and
  can settle it there: "I'll take them", "Ask Dad" or "No lift needed", for one
  date or every time. Or say `I'll take Harry to football Thursday`.
- **A yes gets things done.** `can Dad pick me up from the station Friday 5pm?`
  goes into the calendar by itself when Dad says yes. "Yes, but..." doesn't.
- **Unanswered questions** are asked again, twice at most, and the asker is told.
- **Needs sorting**, at the top of Today: lifts nobody's doing, clashes, too little
  time between two places, no school with nobody free, tonight's dinner not bought,
  party presents, and passports that run out around a trip. Each has a suggested fix
  to take in one tap, and "Sorted" clears it for everyone. The rules are in
  `js/shared/ahead.js`; the rundown and notifications use the same ones.
- **Share out the lifts**: a fair split of the week, and one message for all of the
  other parent's.
- **Weather that matters.** The rundown and the 8pm note mention rain, ice, snow,
  wind or strong sun only when it changes what someone should do. The forecast is
  from Open-Meteo (free, no account), which is only sent a position rounded to
  about 10km.
- **The night before**, at 8pm: what's on, who's driving, what to bring and any
  lift nobody has taken. Nothing is sent when tomorrow is empty.
- **School letters.** Take a photo, pick a PDF or paste one, and tick which of its
  dates to keep. Photos and PDFs are read on the phone (`vendor/reader`).
- **Siri and Share.** An iPhone Shortcut each person sets up once (Settings). It sends
  one sentence, or a whole email, to `/api/say`. Long things wait on Today to be checked.
- **Probably running low**: shopping you usually buy about now, one tap to add.

## Demo mode and online mode

With no database, Family OS runs in **demo mode**: accounts and data live in
that one browser. GitHub Pages is always demo mode, and `app.html?demo` opens
the made-up family anywhere.

On Vercel, setting `DATABASE_URL` switches on **online mode**. The tables are
made automatically. See [docs/SETUP.md](docs/SETUP.md).

## Honest limits

- **iPhones only allow notifications after "Add to Home Screen"**, then turning
  them on in Settings.
- **Google can take hours to refresh a subscribed calendar.** Apple is quicker.
- **Free AI has a daily limit** and free models may keep or learn from what
  they're sent. Without an AI key the assistant uses simple rules.
- **No email service**, so there are no "forgot password" emails. Whoever set
  up the family can give someone a temporary password from Family, and anyone
  can save a recovery code in Settings. The person who runs the family should.
- **Linked calendars aren't instant.** They're checked every few hours.
- **Backups are short**: Neon's free plan can only go back a few hours.
  Recently deleted covers slips; Settings, Download a copy keeps your own.
- No real family data belongs in this repository, which is public. It lives
  only in the database.

## Trying it

- `npm install`, then `npm run dev`, then http://localhost:3000/app.html. Add
  `DATABASE_URL=postgres://...` in front for online mode.
- `npm test` runs the tests. Set `TEST_DATABASE_URL` to an empty Postgres
  database (it gets wiped) to include the server ones.
- Tap **Just look around** for a ready-made demo, or create an account.
- In **Settings → Try it out** you can view as someone else, or jump the clock
  forward to watch messages arrive at good moments and reminders get chased.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `css/site.css`, `js/site.js` | The showcase page |
| `app.html` | The app itself |
| `css/app.css` | How the app looks, phone first |
| `js/home.js` | Shopping, meals, chores, countdowns, weather, kitchen display, .ics |
| `vercel.json` | Vercel hosting settings |
| `js/app.js` | The screens and buttons |
| `js/auth.js` | Sign in, sign up, joining a family |
| `js/care.js` | Get set up, linked calendars, recently deleted, recovery code |
| `js/lifts.js` | Who's taking the kids |
| `js/routines.js`, `js/gifts.js` | School kit, renewals and present ideas |
| `js/ai.js` | The assistant |
| `js/parser.js` | Understands what people type |
| `js/brain.js` | Good moments, chasing, nudges and rundowns |
| `js/store.js` | The data while the app is open, and the demo family |
| `js/backend/` | Where data is saved: this browser (`local.js`) or the shared database (`online.js`, `sync.js`) |
| `js/shared/` | Dates, repeats and calendar files, used by the app and the server |
| `api/`, `server/` | The server: accounts, who can see what, notifications, AI |
| `db/` | The database tables, applied automatically |
| `tests/` | Tests, and a local server |
| `manifest.webmanifest`, `sw.js`, `icons/` | Makes it installable and work offline |

No build step. No paid services.
