-- Only adds. Nothing already saved is changed.
-- School kit, renewals and present ideas are kept with the other household things.
alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('shop', 'meal', 'chore', 'countdown', 'lift', 'kit', 'renewal', 'gift'));
