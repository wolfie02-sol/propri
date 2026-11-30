-- Propri database. Run once in the Supabase SQL editor (or with the Supabase CLI).
-- Create the project in the Canada (Central) region so client data stays in Canada.
--
-- One table holds every saved item as a JSON document, addressed like the app's
-- storage: a collection path plus an id.
--   data/users/<user id>/...  private to that broker (files, notes, listings, sales, profile)
--   deals, leases, saved      shared numbers, visible to the broker's team only
-- Row-level security enforces this in the database itself, whatever the page sends.

create extension if not exists pgcrypto;

-- ---------- teams (an agency or a group of brokers who share numbers) ----------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  added_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create or replace function public.my_teams() returns setof uuid
  language sql stable security definer set search_path = public as $$
  select team_id from public.team_members where user_id = auth.uid()
$$;

-- ---------- documents ----------
create table if not exists public.docs (
  path text not null,
  id text not null,
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (path, id),
  constraint doc_size check (octet_length(data::text) < 1000000)
);
create index if not exists docs_owner_idx on public.docs (owner);
create index if not exists docs_team_idx on public.docs (team_id);

alter table public.docs enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;

-- private collections: only under your own data/users/<your id>
-- shared collections: readable by your team, writable only by whoever wrote the row
drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated using (
  owner = auth.uid()
  or (path not like 'data/users/%' and team_id is not null and team_id in (select public.my_teams()))
);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated with check (
  owner = auth.uid()
  and (
    (path like 'data/users/%' and (path = 'data/users/' || auth.uid()::text or path like 'data/users/' || auth.uid()::text || '/%') and team_id is null)
    or (path not like 'data/users/%' and (team_id is null or team_id in (select public.my_teams())))
  )
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update to authenticated using (owner = auth.uid()) with check (
  owner = auth.uid()
  and (path not like 'data/users/%' or path = 'data/users/' || auth.uid()::text or path like 'data/users/' || auth.uid()::text || '/%')
);
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete to authenticated using (owner = auth.uid());

drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select to authenticated using (id in (select public.my_teams()));
drop policy if exists members_read on public.team_members;
create policy members_read on public.team_members for select to authenticated using (team_id in (select public.my_teams()));
-- creating teams and adding members goes through the server (service role) for now

-- live updates for the app's lists
alter publication supabase_realtime add table public.docs;

-- ---------- AI usage counts (numbers only, never content) ----------
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  input_tokens integer,
  output_tokens integer,
  ok boolean not null default true
);
create index if not exists ai_usage_user_day on public.ai_usage (user_id, created_at);
alter table public.ai_usage enable row level security;
-- no policies: only the server (service role) reads and writes it

-- ---------- privacy incident register (Law 25 requires one) ----------
create table if not exists public.privacy_incidents (
  id bigint generated always as identity primary key,
  noticed_at timestamptz not null default now(),
  description text not null,
  people_affected text,
  risk_of_serious_injury boolean,
  reported_to_cai boolean not null default false,
  people_notified boolean not null default false,
  measures_taken text
);
alter table public.privacy_incidents enable row level security;
-- no policies: kept by the person in charge of personal information, from the Supabase dashboard
