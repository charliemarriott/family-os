# CLAUDE.md: Family OS

## Stack
Next.js (App Router) + TypeScript + Tailwind + shadcn/ui, Supabase (Postgres, auth, storage),
hosted on Vercel. Based on the official `with-supabase` starter (see `STARTER_README.md`).

## Commands
- `npm run dev`: local dev server on :3000
- `npm run lint` / `npm run typecheck` / `npm run build`
- `npm run test:e2e`: Playwright smoke tests (needs `npm run build` first)
- `npm run check`: everything CI runs, in order

The app runs **without** Supabase keys (it shows a "connect Supabase" screen), so lint, build and
the smoke tests never need secrets.

## How to work in this repo
1. Read `docs/PRODUCT_BRIEF.md`, `docs/TASKS.md` and `docs/DECISIONS.md` first.
2. Before starting, check open branches and pull requests, and don't duplicate work in progress.
3. Take the top task marked **approved** in `docs/TASKS.md`. Do one small slice only.
4. Every task ships with a test (Playwright for user-facing behaviour).
5. Run `npm run check` and make it pass before opening a pull request. Never merge to `main` yourself.
6. Log any non-obvious choice in `docs/DECISIONS.md`.
7. If a product decision is needed, stop and ask. Don't guess.

## Hard rules: always ask the owner first
- Anything that spends money (paid tiers, API usage, domains).
- Deploying to production.
- Deleting data, changing auth or row-level-security policies, touching live user data.
- Adding a new third-party service, MCP server or plugin.

## Database
- Schema changes go in SQL migration files under `supabase/migrations/`, never ad hoc in the dashboard.
- Every table holding family data must have row-level security enabled, with policies.
- Never commit `.env*` files or keys. The service-role key never goes in client code.
