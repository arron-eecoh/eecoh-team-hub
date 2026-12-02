-- EECOH Team Hub: lets the app catch up on only what changed (shim.js INCREMENTAL_SYNC).
-- Safe to run more than once. Run in the Supabase SQL editor for project dbehrnapvfopqyxucidz,
-- then set INCREMENTAL_SYNC = true in shim.js and push.

-- 0. Check first (read only): existing triggers and the column type.
--    select tgname, pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.docs'::regclass and not tgisinternal;
--    select column_name, data_type, column_default from information_schema.columns where table_schema = 'public' and table_name = 'docs';
--    If a trigger already sets updated_at := now() on insert AND update, step 1 is not needed.

-- 1. Stamp updated_at on every insert and update, whoever writes (app, sender, SQL editor).
create or replace function public.docs_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists docs_touch_updated_at on public.docs;
create trigger docs_touch_updated_at
  before insert or update on public.docs
  for each row execute function public.docs_touch_updated_at();

-- 2. Fill any gaps so no row is invisible to "updated_at > last sync".
update public.docs set updated_at = now() where updated_at is null;

-- 3. Indexes that match how the app reads.
create index if not exists docs_updated_at_idx on public.docs (updated_at);
-- newest-first loads of log / comments / notify (order by data->>'at' desc, limit N)
create index if not exists docs_col_at_idx on public.docs (col, (data->>'at') desc nulls last);
