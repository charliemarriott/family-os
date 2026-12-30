-- Only adds. Nothing already saved is changed.

-- Lets someone's own iPhone Shortcut (Siri, or the Share button) add things as them.
-- Only a scrambled version of the key is kept.
create table quick_keys (
  user_id text primary key references "user"(id) on delete cascade,
  hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- found: a letter someone shared, waiting for them to check the dates in it.
-- usuals: what the family tends to buy. sorted: a problem somebody has dealt with.
alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('shop', 'meal', 'chore', 'countdown', 'lift', 'kit', 'renewal', 'gift', 'found', 'usuals', 'sorted'));
