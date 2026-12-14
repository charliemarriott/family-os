# Decision log

| Date | Decision | Why |
|------|----------|-----|
| 2026-12-14 | Stack: Next.js + Supabase + Vercel, from the official `with-supabase` starter | Recommended setup; avoids inventing a foundation |
| 2026-12-14 | Playwright pinned to 1.63.0 | Matches the browser preinstalled in Claude Code cloud sessions; CI installs its own browser |
| 2026-12-14 | Smoke tests run without Supabase keys | CI and cloud sessions need no secrets for basic checks |
