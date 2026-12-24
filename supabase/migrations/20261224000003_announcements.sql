-- =============================================================================
-- DS Builder v2 — Live announcements (broadcast messages shown to every user)
-- Only accounts listed in public.app_admins can post, end or delete them.
-- Announcements are readable without signing in: never put patient details here.
-- =============================================================================

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null default '' check (char_length(body) <= 1000),
  level text not null default 'info' check (level in ('info', 'important', 'urgent')),
  is_active boolean not null default true,
  expires_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_announcements_created
  on public.announcements (created_at desc);

alter table public.app_admins enable row level security;
alter table public.announcements enable row level security;

-- Admin membership is managed only from the Supabase dashboard
revoke all on public.app_admins from anon, authenticated;
grant select on public.app_admins to authenticated;

revoke all on public.announcements from anon, authenticated;
grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;

drop policy if exists "Users can check own admin status" on public.app_admins;
create policy "Users can check own admin status"
  on public.app_admins for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Anyone can read live announcements" on public.announcements;
create policy "Anyone can read live announcements"
  on public.announcements for select
  to anon, authenticated
  using (is_active and (expires_at is null or expires_at > now()));

drop policy if exists "Admins can read all announcements" on public.announcements;
create policy "Admins can read all announcements"
  on public.announcements for select
  to authenticated
  using (exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));

drop policy if exists "Admins can post announcements" on public.announcements;
create policy "Admins can post announcements"
  on public.announcements for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()))
  );

drop policy if exists "Admins can update announcements" on public.announcements;
create policy "Admins can update announcements"
  on public.announcements for update
  to authenticated
  using (exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));

drop policy if exists "Admins can delete announcements" on public.announcements;
create policy "Admins can delete announcements"
  on public.announcements for delete
  to authenticated
  using (exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));

-- Deliver new announcements instantly to open pages
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'announcements'
     ) then
    alter publication supabase_realtime add table public.announcements;
  end if;
end;
$$;
