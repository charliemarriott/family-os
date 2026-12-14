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

Left out on purpose: the iOS app, kitchen voice, smart home, personal agents
and photo storage.

## Honest limits of this prototype

- **Each device has its own copy of the data.** Nothing is sent anywhere.
  For the family to share one calendar across phones it needs a small online
  database. That's the next step and needs a decision about which service to use.
- **The "brain" is simple rules, not an AI model.** It understands short texts,
  dates, times and pasted emails. A real AI model can be dropped in later
  (everything goes through `interpret()` in `js/parser.js`), but that costs
  money per use, so it waits until it's priced and agreed.
- **Nudges only arrive while the app is open.** Alerts on a locked phone need a
  server to send them.
- **All the family data is made up.** Don't put real family details in
  a public repository.

## Trying it

- Open `index.html` through any simple web server, for example
  `python3 -m http.server` in this folder, then visit http://localhost:8000.
- Pick who you are, then type into the box at the bottom.
- In **Family → Try it out** you can jump the clock forward to watch messages
  arrive at good moments and reminders get chased.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page itself |
| `css/app.css` | How it looks, phone first |
| `js/app.js` | The screens and buttons |
| `js/parser.js` | Understands what people type |
| `js/brain.js` | Good moments, chasing, nudges and rundowns |
| `js/store.js` | Saved data and the demo family |
| `manifest.webmanifest`, `sw.js`, `icons/` | Makes it installable and work offline |

No build step, no dependencies, no paid services.
