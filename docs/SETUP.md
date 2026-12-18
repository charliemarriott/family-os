# Switching on accounts, the shared database and AI

Family OS works straight away in **demo mode**: everything is saved in the
browser on one device, and the assistant uses simple built-in rules. This guide
switches on the real thing, one part at a time. Each part is free. Nothing here
asks for a card, and if any screen does ask you to pay or upgrade, stop and
check first.

| Part | What it gives you | Cost | Time |
| --- | --- | --- | --- |
| 1. OpenRouter key | Real AI in the Ask tab | Free (free models only, about 50 questions a day) | 5 min |
| 2. Supabase | Real accounts, one shared calendar on every phone, live updates | Free plan | 20 min |
| 3. Google sign-in | "Continue with Google" button | Free | 15 min |

Do them in this order. Part 1 works on its own in demo mode.

**Before any real family information goes in: make the GitHub repository private.**
GitHub, the repository, Settings, scroll to the bottom ("Danger Zone"), Change
visibility, Private. (GitHub Pages on a private repository needs a paid GitHub
plan, so when you do this we'll move the website to a free host such as
Cloudflare Pages or Netlify. Ask Claude to do that move.)

---

## 1. OpenRouter (the AI)

OpenRouter lets one key talk to lots of AI models, including free ones.
Family OS is built to **only ever use free models**: anything not ending in
`:free` (or the `openrouter/free` picker) is refused, both in the app and on the
server.

1. Go to **openrouter.ai** and click **Sign in** (top right). Sign in with Google is easiest.
2. Click your picture (top right), then **Keys**, then **Create API Key**.
3. Name it `Family OS`. If it offers a **credit limit**, set it to **0**. That is
   a hard stop so the key can never spend money. Click **Create**.
4. Copy the key (it starts `sk-or-v1-`). You only see it once.
5. **To try it now (demo mode):** open Family OS, Settings, AI assistant, paste
   the key into the box, tap **Save key**. It tests itself. Then try the Ask tab.
   This key is stored only in that browser on that device.
6. **Don't paste the key anywhere else**: not in chat, not in GitHub, not in
   `js/config.js`. For the online version it goes into Supabase (step 2.6).

Free models are limited (roughly 50 requests a day and 20 a minute on a free
account). If you ever want more, OpenRouter raises it after a one-off $10
top-up. That's your call; nothing in Family OS needs it.

---

## 2. Supabase (accounts and the shared database)

Supabase is a hosted database with sign-in built in. The free plan easily covers
one family. One quirk: a free project goes to sleep after 7 days with nobody
using it. Supabase emails a warning first, and you wake it with one click
(Dashboard, the project, **Resume project**). Your data stays.

### 2.1 Create the project
1. Go to **supabase.com**, click **Start your project**, sign up (GitHub sign-in is easiest).
2. It creates an organisation for you. If asked for a plan, pick **Free**.
3. Click **New project**. Name: `family-os`. Database password: click **Generate**,
   then save it in your password manager. Region: **West EU (London)** or the
   nearest UK/EU one. Click **Create new project** and wait a minute or two.

### 2.2 Create the tables
1. In the left menu click **SQL Editor**, then **New query**.
2. Open `supabase/migrations/0001_family_os.sql` from this repository, copy
   all of it, paste it in, and click **Run**. It should say "Success. No rows returned".
3. Do the same with `supabase/migrations/0002_items.sql` (the shopping list,
   meal plan, chores and countdowns).

That makes the tables (families, people, events, messages, memories, assistant
chats) and the security rules that keep each family's data to itself, and private
memories and chats to their owner.

### 2.3 Tell Supabase where the website is
1. Left menu: **Authentication**, then **URL Configuration**.
2. **Site URL**: your Vercel address, e.g. `https://family-os.vercel.app/app.html` (or the GitHub Pages one, `https://charliemarriott.github.io/family-os/app.html`)
3. Under **Redirect URLs** click **Add URL** and add the same address, plus
   `http://localhost:8000/` if you'll test on a laptop. Save.

### 2.4 Email sign-up settings
Left menu: **Authentication**, **Sign In / Providers**, **Email**. It's on by
default. "Confirm email" means new accounts get a link to tap first. Supabase's
built-in email only sends a few emails an hour, which is fine for a family. If it
gets in the way, you can switch "Confirm email" off.

### 2.5 Connect the app
1. Left menu: **Project Settings** (cog), then **API** (or **Data API**).
2. Copy the **Project URL** and the **anon public** key.
3. Send both to Claude and ask it to put them in `js/config.js`. These two are
   designed to be public, so they're safe in the repository. **Never** send or
   commit the `service_role` key: that one is a master key.

### 2.6 Put the AI on the server
This runs `supabase/functions/ai/index.ts` on Supabase, so the OpenRouter key
lives on the server and never reaches anyone's phone.

1. Left menu: **Edge Functions**, then **Deploy a new function**, then **Via Editor**.
2. Name it exactly `ai`.
3. Delete the example code, paste in all of `supabase/functions/ai/index.ts`, click **Deploy**.
4. Still in Edge Functions, open **Secrets**. Add:
   - Name `OPENROUTER_API_KEY`, value: your OpenRouter key.
   - (Optional) Name `OPENROUTER_MODEL`, value: a free model such as `openrouter/free`.
   Don't add `ALLOW_PAID_MODELS` unless you've decided to pay for a model.
5. Done. In Family OS, Settings, AI assistant should now say "through your Family OS server". Tap **Test the AI**.

---

## 3. Google sign-in

Google needs to know about Family OS before it'll let people sign in with it.

### 3.1 Find your callback address
In Supabase: **Authentication**, **Sign In / Providers**, **Google**. Copy the
**Callback URL** it shows. It looks like `https://abcdefgh.supabase.co/auth/v1/callback`.
Leave this tab open.

### 3.2 Make the Google OAuth client
1. Go to **console.cloud.google.com** and sign in with your Google account.
2. At the top, click the project picker, then **New project**. Name `Family OS`, click **Create**, then select it.
3. Search the top bar for **Google Auth Platform** (it may be called "OAuth consent screen") and open it. Click **Get started**.
   - App name: `Family OS`. Support email: yours. Click **Next**.
   - Audience: **External**. Next.
   - Contact email: yours. Next, tick the agreement, **Create**.
4. In **Audience**, under **Test users**, add the Gmail address of everyone in the
   family. (While the app is in "Testing", only these people can sign in. That's
   exactly what a family app wants, and it avoids Google's review process.)
5. Go to **Clients** and click **Create client**.
   - Application type: **Web application**. Name: `Family OS web`.
   - **Authorised JavaScript origins**: add `https://charliemarriott.github.io`
   - **Authorised redirect URIs**: paste the Supabase **Callback URL** from 3.1.
   - Click **Create**. Copy the **Client ID** and **Client secret**.

### 3.3 Give them to Supabase
Back in the Supabase Google tab from 3.1: switch **Enable Sign in with Google**
on, paste the Client ID and Client secret, **Save**.

Now "Continue with Google" works. Each family member signs in, then types the
family's invite code (shown in Family) and picks who they are.

---

## What's where (for the curious)

| File | What it does |
| --- | --- |
| `js/config.js` | The two public Supabase values. Empty means demo mode. |
| `js/backend/local.js` | Demo mode: accounts and data in this browser. |
| `js/backend/supabase.js` | Online mode: real accounts, the database, live updates. |
| `js/ai.js` | The assistant: what it knows, what it can do, free-models-only rule. |
| `supabase/migrations/0001_family_os.sql` | Database tables and security rules. |
| `supabase/migrations/0002_items.sql` | Shopping, meals, chores and countdowns. |
| `supabase/functions/ai/index.ts` | The server part that holds the OpenRouter key. |
