-- Family OS migration 0002: shopping list, meal plan, chores and countdowns.
-- They share one flexible table: `kind` says which, `data` holds the rest.
-- Run this after 0001 in the Supabase SQL editor (see docs/SETUP.md).

create table if not exists public.items (
  family_id uuid not null references public.families(id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('shop', 'meal', 'chore', 'countdown')),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (family_id, id)
);
create index if not exists items_family_kind on public.items (family_id, kind);

alter table public.items enable row level security;

drop policy if exists "family items" on public.items;
create policy "family items" on public.items for all
  using (family_id = public.my_family_id())
  with check (family_id = public.my_family_id());

do $$ begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null; end $$;
