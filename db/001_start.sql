-- Family OS database (Neon, or any Postgres 15+). Applied automatically by
-- server/db.js the first time the server runs, so there's nothing to paste.
-- Only our server can reach these tables. Who may see what is decided in
-- server/family.js.

-- ---------- Sign-in (table layout belongs to the Better Auth library) ----------
create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);
create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);
create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create table "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);
create index "session_userId_idx" on "session" ("userId");
create index "account_userId_idx" on "account" ("userId");
create index "verification_identifier_idx" on "verification" ("identifier");

-- ---------- The family ----------
create table families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique,
  owner text references "user"(id) on delete set null,
  calendar_token text unique,             -- the private calendar link, if switched on
  rev bigint not null default 1,          -- goes up with every change, so phones know when to fetch
  created_at timestamptz not null default now()
);

-- One row per account.
create table profiles (
  user_id text primary key references "user"(id) on delete cascade,
  family_id uuid references families(id) on delete set null,
  person_id text,
  prefs jsonb not null default '{}',
  joined_at timestamptz not null default now()
);
create index profiles_family on profiles (family_id);

-- Family members. Someone can be here before they have an account.
create table people (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  name text not null,
  role text not null default 'child' check (role in ('parent', 'child')),
  colour text not null,
  aliases text[] not null default '{}',
  good_times jsonb not null default '[]',
  note text,
  birthday text,                          -- 'YYYY-MM-DD'
  user_id text references "user"(id) on delete set null,
  primary key (family_id, id)
);

create table events (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  title text not null,
  people text[] not null check (cardinality(people) > 0),
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  location text,
  notes text,
  source text,
  created_by text,
  repeat text check (repeat in ('day', 'weekday', 'week', 'fortnight', 'month', 'year')),
  repeat_until timestamptz,
  skips text[] not null default '{}',     -- days left out of a repeat, 'YYYY-MM-DD'
  updated_at timestamptz not null default now(),
  primary key (family_id, id),
  check (end_at > start_at)
);
create index events_when on events (family_id, end_at);

-- Passed-on messages: "ask Mum...", "remind Harry...". Only the two people involved see them.
create table relays (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  from_person text not null,
  to_person text not null,
  kind text not null check (kind in ('ask', 'remind', 'tell')),
  text text not null,
  created_at timestamptz not null default now(),
  not_before timestamptz,
  deliver_at timestamptz,
  delivered_at timestamptz,
  status text not null default 'queued' check (status in ('queued', 'delivered', 'done')),
  reply text,
  replied_at timestamptz,
  chases int not null default 0,
  last_nudged_at timestamptz,
  urgent boolean not null default false,
  self boolean not null default false,
  primary key (family_id, id)
);
create index relays_open on relays (family_id, status);

-- Things to remember. Private ones are only for whoever saved them.
create table memories (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  about text not null default 'all',
  text text not null,
  private boolean not null default false,
  owner_user text references "user"(id) on delete cascade,
  owner_person text,
  source text not null default 'user',
  created_at timestamptz not null default now(),
  primary key (family_id, id)
);

-- Shopping, meals, chores and countdowns: `kind` says which, `data` holds the rest.
create table items (
  family_id uuid not null references families(id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('shop', 'meal', 'chore', 'countdown')),
  data jsonb not null default '{}',
  primary key (family_id, id)
);

-- Each person's own conversation with the assistant. Always private.
create table chat (
  user_id text not null references "user"(id) on delete cascade,
  id text not null,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  actions jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- ---------- Notifications ----------
create table push_subscriptions (
  endpoint text primary key,
  user_id text not null references "user"(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on push_subscriptions (user_id);
-- What has been sent, so nobody gets the same alert twice.
create table push_log (
  user_id text not null references "user"(id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table ai_usage (
  user_id text not null references "user"(id) on delete cascade,
  day date not null default current_date,
  n int not null default 0,
  primary key (user_id, day)
);

-- Keys only the server needs (made by the server, or saved from Settings).
create table secrets (
  name text primary key,
  value text not null
);
