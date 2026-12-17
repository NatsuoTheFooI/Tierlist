-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.
create table if not exists public.tierlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  owner_name text,
  name text not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.tierlists enable row level security;

-- Anyone can view lists (so you can share/compare with friends).
create policy "lists are viewable" on public.tierlists
  for select using (true);

-- Only the owner can create/edit/delete their own lists.
create policy "owner inserts" on public.tierlists
  for insert with check (auth.uid() = user_id);
create policy "owner updates" on public.tierlists
  for update using (auth.uid() = user_id);
create policy "owner deletes" on public.tierlists
  for delete using (auth.uid() = user_id);
