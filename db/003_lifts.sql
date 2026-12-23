-- Only adds. Nothing already saved is changed.

-- Gets around without a lift, so nobody is asked to take them.
alter table people add column independent boolean;

-- What saying "yes" to a question does: { type: 'lift' | 'event', start, ... }
alter table relays add column action jsonb;

-- Who's taking the kids is kept with the other household things.
alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('shop', 'meal', 'chore', 'countdown', 'lift'));
