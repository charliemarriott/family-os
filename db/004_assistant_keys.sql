-- Only adds a table. Nothing already saved is changed.

-- Lets someone's own assistant (Meta's Muse) use Family OS as them.
-- Only a scrambled version of the key is kept.
create table assistant_keys (
  user_id text primary key references "user"(id) on delete cascade,
  hash text not null unique,
  can_change boolean not null default true, -- false: it can look but not touch
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
