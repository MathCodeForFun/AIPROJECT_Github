-- Handoff's tables and privacy rules. Paste all of this into Supabase's SQL Editor and click Run.
-- It is all or nothing, and only needs to run once.
-- The rules live here, in the database, because anything the web page hides could be got around.

begin;

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);
create index projects_owner on public.projects (owner);

create table public.files (
  project_id uuid not null references public.projects (id) on delete cascade,
  path text not null check (char_length(path) between 1 and 500),
  content text not null check (octet_length(content) <= 2000000),
  -- Goes up with every save, so two open windows can't overwrite each other.
  version integer not null default 1,
  primary key (project_id, path)
);

-- Without a policy that allows it, nobody can see or change a row.
alter table public.projects enable row level security;
alter table public.files enable row level security;

-- People who aren't logged in (anon) get nothing. Nobody can choose or change a project's owner.
revoke all on public.projects, public.files from anon, authenticated;
grant select, delete, insert (name), update (name) on public.projects to authenticated;
grant select, delete, insert (project_id, path, content), update (path, content, version) on public.files to authenticated;

create policy "See your own projects" on public.projects for select to authenticated
  using ((select auth.uid()) = owner);
create policy "Create projects for yourself" on public.projects for insert to authenticated
  with check ((select auth.uid()) = owner);
create policy "Rename your own projects" on public.projects for update to authenticated
  using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
create policy "Delete your own projects" on public.projects for delete to authenticated
  using ((select auth.uid()) = owner);

create policy "See files in your own projects" on public.files for select to authenticated
  using (project_id in (select id from public.projects where owner = (select auth.uid())));
create policy "Add files to your own projects" on public.files for insert to authenticated
  with check (project_id in (select id from public.projects where owner = (select auth.uid())));
create policy "Change files in your own projects" on public.files for update to authenticated
  using (project_id in (select id from public.projects where owner = (select auth.uid())))
  with check (project_id in (select id from public.projects where owner = (select auth.uid())));
create policy "Delete files in your own projects" on public.files for delete to authenticated
  using (project_id in (select id from public.projects where owner = (select auth.uid())));

commit;
