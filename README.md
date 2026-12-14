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

## Demo mode and online mode

With `js/config.js` empty, Family OS runs in **demo mode**: accounts and data
live in that one browser. Everything works, but phones don't share.

Filling in the two Supabase values in `js/config.js` switches on **online
mode**: real accounts, Google sign-in, one shared database with live updates
between phones, and the assistant running on the server so the OpenRouter key is
never in the app. Step-by-step instructions, with every click:
[docs/SETUP.md](docs/SETUP.md).

## Honest limits

- **Nudges only arrive while the app is open.** Alerts on a locked phone need
  push notifications from a server. That's a later step.
- **Free AI has a daily limit** (about 50 questions a day across the family on a
  free OpenRouter account). When it runs out, the assistant falls back to rules.
- **All the family data is made up.** The repository is public. Make it private
  before any real family details go in (see docs/SETUP.md).

## Trying it

- Open `index.html` through any simple web server, for example
  `python3 -m http.server` in this folder, then visit http://localhost:8000.
- Tap **Just look around** for a ready-made demo, or create an account.
- In **Settings → Try it out** you can view as someone else, or jump the clock
  forward to watch messages arrive at good moments and reminders get chased.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page itself |
| `css/app.css` | How it looks, phone first |
| `js/app.js` | The screens and buttons |
| `js/auth.js` | Sign in, sign up, joining a family |
| `js/ai.js` | The assistant |
| `js/parser.js` | Understands what people type |
| `js/brain.js` | Good moments, chasing, nudges and rundowns |
| `js/store.js` | The data while the app is open, and the demo family |
| `js/backend/` | Where data is saved: this browser (demo) or Supabase (online) |
| `js/config.js` | Switches online mode on |
| `js/vendor/supabase.js` | Supabase's own library, bundled (MIT licence) |
| `supabase/` | Database set-up and the server-side AI function |
| `manifest.webmanifest`, `sw.js`, `icons/` | Makes it installable and work offline |

No build step. No paid services.
