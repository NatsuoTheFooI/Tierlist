-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Safe to run again: it skips anything that already exists.

-- ---------- usernames ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_.-]{2,24}$'),
  username_lower text generated always as (lower(username)) stored unique,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop policy if exists "profiles are viewable" on public.profiles;
create policy "profiles are viewable" on public.profiles for select using (true);
drop policy if exists "users create their profile" on public.profiles;
create policy "users create their profile" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "users rename themselves" on public.profiles;
create policy "users rename themselves" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

-- When someone signs up, make their profile from the username they picked on the sign-up form.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_user_meta_data ? 'username' then
    insert into public.profiles (id, username) values (new.id, new.raw_user_meta_data ->> 'username');
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- admins ----------
-- Admins approve new tier list templates. Nobody can make themselves an admin from the site:
-- add one here in the SQL Editor, by username:
--   insert into public.admins (user_id) select id from public.profiles where username = 'YOURNAME';
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;
drop policy if exists "admins are viewable" on public.admins;
create policy "admins are viewable" on public.admins for select using (true);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;

-- ---------- tier list templates (the numbered song sets everyone ranks) ----------
-- Anyone logged in can suggest one; it stays 'pending' until an admin approves it and gives it a number.
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  num int,                                           -- tierlist number within its category, set when approved
  name text not null check (length(name) between 1 and 80),
  songs jsonb not null default '[]',
  status text not null default 'pending' check (status in ('pending', 'official', 'rejected')),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  check (status <> 'official' or num is not null)
);
-- Category: 'op' opening lists, 'ed' ending lists, 'show' show lists. Each category has its own numbers
-- (opening list 1 posts in #tierlist-1, ending list 1 in #ending-tierlist-1, show list 1 in #show-tierlist-1).
alter table public.templates add column if not exists kind text not null default 'op';
alter table public.templates drop constraint if exists templates_kind_check;
alter table public.templates add constraint templates_kind_check check (kind in ('op', 'ed', 'show'));
alter table public.templates drop constraint if exists templates_num_key;   -- numbers used to be unique across all lists
create unique index if not exists templates_kind_num_key on public.templates (kind, num);
alter table public.templates enable row level security;

drop policy if exists "official templates are viewable" on public.templates;
create policy "official templates are viewable" on public.templates for select
  using (status = 'official' or created_by = auth.uid() or public.is_admin());
drop policy if exists "anyone can suggest a template" on public.templates;
create policy "anyone can suggest a template" on public.templates for insert
  with check ((created_by = auth.uid() and status = 'pending' and num is null) or public.is_admin());
drop policy if exists "creators edit pending, admins edit all" on public.templates;
create policy "creators edit pending, admins edit all" on public.templates for update
  using ((created_by = auth.uid() and status = 'pending') or public.is_admin())
  with check ((created_by = auth.uid() and status = 'pending' and num is null) or public.is_admin());
drop policy if exists "creators delete pending, admins delete all" on public.templates;
create policy "creators delete pending, admins delete all" on public.templates for delete
  using ((created_by = auth.uid() and status = 'pending') or public.is_admin());

-- ---------- tier lists (each person's ranking) ----------
create table if not exists public.tierlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  owner_name text,
  name text not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
-- When the list was last posted to Discord (used to stop accidental double posts).
alter table public.tierlists add column if not exists posted_at timestamptz;
-- Which official template this ranking is of (decides the #tierlist-N channel it posts to).
alter table public.tierlists add column if not exists template_id uuid references public.templates(id) on delete set null;

alter table public.tierlists enable row level security;

-- Anyone can view lists (so you can share/compare with friends).
drop policy if exists "lists are viewable" on public.tierlists;
create policy "lists are viewable" on public.tierlists for select using (true);

-- Only the owner can create/edit/delete their own lists.
drop policy if exists "owner inserts" on public.tierlists;
create policy "owner inserts" on public.tierlists for insert with check (auth.uid() = user_id);
drop policy if exists "owner updates" on public.tierlists;
create policy "owner updates" on public.tierlists for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner deletes" on public.tierlists;
create policy "owner deletes" on public.tierlists for delete using (auth.uid() = user_id);

-- ---------- party mode ----------
-- A party is one official list ranked together. The host's row holds the songs and which one is playing;
-- each player has a row with their picks ({ song id: tier }). The host can set anyone's picks;
-- players who joined with the code (or whose account the host linked) can set their own.
create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{5}$'),
  host_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  template_id uuid references public.templates(id) on delete set null,
  state jsonb not null default '{}',   -- { name, kind, num, tiers, songs, cur }
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.parties enable row level security;
drop policy if exists "parties are viewable" on public.parties;
create policy "parties are viewable" on public.parties for select to authenticated using (true);
drop policy if exists "hosts create parties" on public.parties;
create policy "hosts create parties" on public.parties for insert to authenticated with check (host_id = auth.uid());
drop policy if exists "hosts change parties" on public.parties;
create policy "hosts change parties" on public.parties for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
drop policy if exists "hosts end parties" on public.parties;
create policy "hosts end parties" on public.parties for delete to authenticated using (host_id = auth.uid());

create table if not exists public.party_players (
  party_id uuid not null references public.parties(id) on delete cascade,
  key text not null check (length(key) between 1 and 64),
  name text not null check (length(name) between 1 and 40),
  user_id uuid references auth.users(id) on delete set null,   -- linked account: posts use its username
  picks jsonb not null default '{}',
  pos int not null default 0,
  posted_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (party_id, key)
);
alter table public.party_players enable row level security;

create or replace function public.is_party_host(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.parties where id = p and host_id = auth.uid())
$$;
drop policy if exists "players are viewable" on public.party_players;
create policy "players are viewable" on public.party_players for select to authenticated using (true);
drop policy if exists "host adds players, players join" on public.party_players;
create policy "host adds players, players join" on public.party_players for insert to authenticated
  with check (public.is_party_host(party_id) or (key = auth.uid()::text and user_id = auth.uid()));
drop policy if exists "host or the player changes picks" on public.party_players;
create policy "host or the player changes picks" on public.party_players for update to authenticated
  using (public.is_party_host(party_id) or user_id = auth.uid());
drop policy if exists "host removes, players leave" on public.party_players;
create policy "host removes, players leave" on public.party_players for delete to authenticated
  using (public.is_party_host(party_id) or user_id = auth.uid());

-- Players can change only their picks: their name, linked account and place stay as the host set them.
create or replace function public.party_player_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.is_party_host(old.party_id) then
    new.party_id := old.party_id; new.key := old.key; new.name := old.name;
    new.user_id := old.user_id; new.pos := old.pos; new.joined_at := old.joined_at;
  end if;
  return new;
end $$;
drop trigger if exists party_player_guard on public.party_players;
create trigger party_player_guard before update on public.party_players
  for each row execute function public.party_player_guard();

-- Set one pick without overwriting picks someone else made at the same moment.
create or replace function public.party_pick(p uuid, k text, s text, t text) returns void
language sql security invoker set search_path = '' as $$
  update public.party_players
     set picks = case when coalesce(t, '') = '' then picks - s else jsonb_set(picks, array[s], to_jsonb(t)) end
   where party_id = p and key = k
$$;

-- Live updates: everyone in a party sees picks and the current song change as they happen.
alter table public.party_players replica identity full;
do $$ begin alter publication supabase_realtime add table public.parties;
exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.party_players;
exception when duplicate_object then null; end $$;

-- ---------- let the site use these tables ----------
-- (New Supabase projects don't do this automatically. The policies above still decide who sees and changes which rows.)
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.tierlists, public.templates, public.admins to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, update, delete on public.tierlists, public.templates to authenticated;
grant select, insert, update, delete on public.parties, public.party_players to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_party_host(uuid), public.party_pick(uuid, text, text, text) to authenticated;
