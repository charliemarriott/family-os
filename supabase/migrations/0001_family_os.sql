-- Family OS database. Paste all of this into Supabase: SQL Editor, New query, Run.
--
-- Every table has Row Level Security switched on, so a signed-in person can only
-- ever read or change their own family's data, and private memories and
-- assistant chats are only visible to the person who made them.

create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our family',
  invite_code text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- One row per signed-in account.
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  person_id text,
  display_name text,
  prefs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Family members. A person can exist before they have an account (e.g. Monty).
create table if not exists public.people (
  family_id uuid not null references public.families(id) on delete cascade,
  id text not null,
  name text not null,
  role text not null default 'child',
  colour text,
  aliases text[] not null default '{}',
  good_times jsonb not null default '[]'::jsonb,
  note text,
  birthday date,
  user_id uuid references auth.users(id) on delete set null,
  primary key (family_id, id)
);

create table if not exists public.events (
  family_id uuid not null references public.families(id) on delete cascade,
  id text not null,
  title text not null,
  people text[] not null default '{}',
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  location text,
  notes text,
  source text,
  created_by text,
  updated_at timestamptz not null default now(),
  primary key (family_id, id)
);

-- Passed-on messages: "ask Mum...", "remind Harry...".
create table if not exists public.relays (
  family_id uuid not null references public.families(id) on delete cascade,
  id text not null,
  from_person text not null,
  to_person text not null,
  kind text not null,
  text text not null,
  created_at timestamptz not null default now(),
  not_before timestamptz,
  deliver_at timestamptz,
  delivered_at timestamptz,
  status text not null default 'queued',
  reply text,
  replied_at timestamptz,
  chases int not null default 0,
  last_nudged_at timestamptz,
  urgent boolean not null default false,
  self boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (family_id, id)
);

-- Things Family OS should remember. Private ones are only for whoever saved them.
create table if not exists public.memories (
  family_id uuid not null references public.families(id) on delete cascade,
  id text not null,
  about text not null default 'all',
  text text not null,
  private boolean not null default false,
  owner_user uuid references auth.users(id) on delete cascade,
  owner_person text,
  source text not null default 'user',
  created_at timestamptz not null default now(),
  primary key (family_id, id)
);

-- Each person's own conversation with the assistant. Always private.
create table if not exists public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  actions jsonb,
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_user on public.assistant_messages (user_id, created_at);

-- ---------- Helpers ----------

-- The family of whoever is signed in.
create or replace function public.my_family_id() returns uuid
language sql stable security definer set search_path = public as $$
  select family_id from public.profiles where user_id = auth.uid()
$$;

-- Make a profile row automatically when someone signs up (email or Google).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)))
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.make_invite_code() returns text
language sql volatile as $$
  select (array['APPLE','MAPLE','RIVER','OTTER','CEDAR','TULIP','ROBIN','HAZEL','BADGER','COMET'])[1 + floor(random() * 10)::int]
         || '-' || (1000 + floor(random() * 9000)::int)::text
$$;

-- Start a new family and put the signed-in person in it.
create or replace function public.create_family(family_name text) returns public.families
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.families (name, invite_code, created_by)
  values (coalesce(nullif(trim(family_name), ''), 'Our family'), public.make_invite_code(), auth.uid())
  returning * into f;
  insert into public.profiles (user_id, family_id) values (auth.uid(), f.id)
  on conflict (user_id) do update set family_id = f.id, person_id = null;
  return f;
end $$;

-- Join a family with its invite code.
create or replace function public.join_family(code text) returns public.families
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into f from public.families where invite_code = upper(trim(code));
  if f.id is null then raise exception 'No family with that code'; end if;
  insert into public.profiles (user_id, family_id) values (auth.uid(), f.id)
  on conflict (user_id) do update set family_id = f.id, person_id = null;
  return f;
end $$;

create or replace function public.new_invite_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text := public.make_invite_code();
begin
  update public.families set invite_code = c where id = public.my_family_id();
  return c;
end $$;

-- Lets someone delete their own account from Settings.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  update public.people set user_id = null where user_id = auth.uid();
  delete from auth.users where id = auth.uid();
end $$;

-- ---------- Security rules ----------

alter table public.families enable row level security;
alter table public.profiles enable row level security;
alter table public.people enable row level security;
alter table public.events enable row level security;
alter table public.relays enable row level security;
alter table public.memories enable row level security;
alter table public.assistant_messages enable row level security;

drop policy if exists "see own family" on public.families;
create policy "see own family" on public.families for select using (id = public.my_family_id());
drop policy if exists "rename own family" on public.families;
create policy "rename own family" on public.families for update using (id = public.my_family_id());

drop policy if exists "own profile" on public.profiles;
-- You can edit your own profile, but only join a family through join_family()
-- (with its invite code), never by writing a family id in directly.
create policy "own profile" on public.profiles for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and (family_id is null or family_id = public.my_family_id()));
drop policy if exists "see family profiles" on public.profiles;
create policy "see family profiles" on public.profiles for select using (family_id = public.my_family_id());

drop policy if exists "family people" on public.people;
create policy "family people" on public.people for all
  using (family_id = public.my_family_id()) with check (family_id = public.my_family_id());

drop policy if exists "family events" on public.events;
create policy "family events" on public.events for all
  using (family_id = public.my_family_id()) with check (family_id = public.my_family_id());

drop policy if exists "family relays" on public.relays;
create policy "family relays" on public.relays for all
  using (family_id = public.my_family_id()) with check (family_id = public.my_family_id());

drop policy if exists "family memories" on public.memories;
create policy "family memories" on public.memories for all
  using (family_id = public.my_family_id() and (not private or owner_user = auth.uid()))
  with check (family_id = public.my_family_id() and (not private or owner_user = auth.uid()));

drop policy if exists "own assistant chat" on public.assistant_messages;
create policy "own assistant chat" on public.assistant_messages for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- Live updates between phones ----------
do $$ begin
  alter publication supabase_realtime add table public.people, public.events, public.relays, public.memories, public.families;
exception when others then null; end $$;
