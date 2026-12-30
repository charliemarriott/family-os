# Setting up Family OS

Everything here is free. If any screen asks for a card or an upgrade, stop.

## 1. The database (Neon) and the website (Vercel)

These settings live in Vercel: the project, Settings, Environment Variables,
Production. A change only counts after the next deployment.

| Name | What it is |
| --- | --- |
| `DATABASE_URL` | Neon's **pooled** connection string. It contains a password, so never put it in the repository. |
| `SETUP_CODE` | A code starting `SETUP-`. Until the first family exists, only someone with it can start one. |

The tables are made the first time someone opens the site.

## 2. Starting the family

1. Open the private set-up link: `https://<your site>/app.html#join=<SETUP_CODE>`
2. Make your account, name the family and list who's in it.
3. Tap which one is you. You're now the owner: you can change the invite code,
   reset passwords and add the AI key.
4. Go to **Family** and send everyone the invite link.

## 3. On each phone

1. Open the invite link in Safari (iPhone) or Chrome (Android) and sign up.
2. iPhone: Share button, **Add to Home Screen**, then open it from there.
   You'll need to sign in once more, because iPhones keep the two apart.
3. Follow **Get set up** on Today: notifications, a recovery code, your good
   times and any calendars you already use.

## 4. Real AI (optional)

1. Sign up at openrouter.ai, then Keys, **Create API Key**. Set its credit limit to 0.
2. In Family OS: Settings, AI assistant, paste the key, Save. It's kept on the
   server, for the whole family. Only free models are used.

What you ask, plus the calendar, lists and memories, is sent to OpenRouter and
the free model it picks. Free models may keep or learn from it.

## 5. Google sign-in (optional)

1. In console.cloud.google.com, make a project, then an OAuth client (Web application).
2. Authorised redirect URI: `https://<your site>/api/auth/callback/google`
3. Put the client's ID and secret in Vercel as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, then deploy again.

## Family calendar in Google or Apple Calendar

Settings, **Share with other calendars**, Make a link. Anyone with the link can
see the calendar, so treat it like a key. It never includes messages or
memories. "Switch off" stops it working straight away.

## Bringing other calendars in

Settings, **Link a calendar**, paste the calendar's link. The screen says where
to find it in Google, Apple and Outlook. Some work and school accounts don't
allow links.

## Connecting Muse (Meta's assistant)

Settings, **Muse**, Connect Muse, and follow the steps. Each person connects
their own. It uses Muse's official custom connectors, so there's nothing to
install and no cost on our side.

- Muse acts as that person, with the same limits as their phone. It never gets
  private memories, or messages between other people.
- What Muse reads goes to Meta. Meta doesn't review custom connectors.
- **Disconnect** in Settings stops the key at once.

For developers: it's an MCP server (Streamable HTTP, bearer key) at `/api/mcp`,
in `server/mcp.js`. `catch_up` is the tool to start from. The steps in the app are in
`js/muse.js`.
