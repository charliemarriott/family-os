-- Only adds tables. Nothing already saved is changed.

-- Calendars from elsewhere (Google, a school, a club) that we keep up to date.
create table feeds (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  url text not null,                      -- often a secret address, so it is never sent to phones
  name text not null,
  people text[] not null check (cardinality(people) > 0),
  busy_only boolean not null default false,
  added_by text references "user"(id) on delete cascade,
  checked_at timestamptz,                 -- last time we looked
  ok_at timestamptz,                      -- last time it worked
  problem text,
  primary key (family_id, id)
);

-- Things people deleted, kept for 30 days so they can be brought back.
create table trash (
  family_id uuid not null references families(id) on delete cascade,
  kind text not null check (kind in ('events', 'items', 'memories', 'people')),
  id text not null,
  data jsonb not null,
  owner_user text references "user"(id) on delete cascade, -- only set for private memories
  deleted_by text,
  deleted_at timestamptz not null default now(),
  primary key (family_id, kind, id)
);

-- Lets someone who forgot their password back in. Only a scrambled version is kept.
create table recovery (
  user_id text primary key references "user"(id) on delete cascade,
  hash text not null unique,
  created_at timestamptz not null default now()
);
