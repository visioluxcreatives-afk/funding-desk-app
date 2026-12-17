-- Funding Desk database. Run the whole file once in Supabase: SQL Editor > New query > Run.
-- It is safe to run again.

-- Version 1 kept prop-firm settings in columns. Version 2 keeps the whole plan as one validated JSON document.
-- Upgrading drops the old settings table (only the old settings, not your trades).
drop function if exists public.replace_all(jsonb, jsonb);
do $$ begin
  if exists (select from information_schema.columns where table_schema = 'public' and table_name = 'settings' and column_name = 'stage') then
    drop table public.settings;
  end if;
end $$;

create table if not exists public.settings (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  plan       jsonb not null check (jsonb_typeof(plan) = 'object' and pg_column_size(plan) < 100000),
  updated_at timestamptz not null default now()
);

create table if not exists public.trades (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  id         bigint  not null check (id > 0),
  trade_date date    not null,
  pair       text    not null check (char_length(pair) between 1 and 20),
  dir        text    not null check (dir in ('Buy', 'Sell')),
  emo        text    not null check (emo in ('Calm', 'Confident', 'Fear of missing out', 'Revenge', 'Fearful', 'Bored')),
  risk       numeric not null check (risk between 0 and 1e12),
  pnl        numeric not null check (pnl between -1e12 and 1e12),
  plan       boolean not null,
  note       text    not null default '' check (char_length(note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists touch on public.settings;
create trigger touch before update on public.settings for each row execute function public.touch_updated_at();
drop trigger if exists touch on public.trades;
create trigger touch before update on public.trades for each row execute function public.touch_updated_at();

-- Stops one account from filling the database.
create or replace function public.limit_trades() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.trades where user_id = auth.uid()) > 10000 then
    raise exception 'trade_limit';
  end if;
  return null;
end $$;
drop trigger if exists limit_trades on public.trades;
create trigger limit_trades after insert on public.trades for each statement execute function public.limit_trades();

-- Access: signed-in users only, and only their own rows.
revoke all on public.settings, public.trades from anon, authenticated;
grant select, insert, update, delete on public.settings, public.trades to authenticated;

alter table public.settings enable row level security;
alter table public.trades enable row level security;

drop policy if exists own_rows on public.settings;
create policy own_rows on public.settings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists own_rows on public.trades;
create policy own_rows on public.trades for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Restore or reset in one transaction: if any row is bad, nothing changes.
create or replace function public.replace_all(new_plan jsonb, new_trades jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from public.trades where user_id = auth.uid();
  delete from public.settings where user_id = auth.uid();
  insert into public.trades (user_id, id, trade_date, pair, dir, emo, risk, pnl, plan, note)
    select auth.uid(), id, trade_date, pair, dir, emo, risk, pnl, plan, note
    from jsonb_to_recordset(new_trades) as t(id bigint, trade_date date, pair text, dir text, emo text,
                                             risk numeric, pnl numeric, plan boolean, note text);
  if new_plan is not null and jsonb_typeof(new_plan) = 'object' then
    insert into public.settings (user_id, plan) values (auth.uid(), new_plan);
  end if;
end $$;
revoke all on function public.replace_all(jsonb, jsonb) from public, anon;
grant execute on function public.replace_all(jsonb, jsonb) to authenticated;
