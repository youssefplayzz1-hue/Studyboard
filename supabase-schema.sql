-- STUDYBOARD V7 DATABASE SETUP
-- Run this entire file in Supabase Dashboard > SQL Editor using a trusted adult/project owner account.
-- Do not expose a Supabase service-role key in the website.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('student','parent','teacher')),
  display_name text not null default '',
  preferred_language text not null default 'English',
  created_at timestamptz not null default now()
);

create table if not exists public.student_parent_links (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(student_id,parent_id),
  check(student_id <> parent_id)
);

create table if not exists public.parent_invites (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles(id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz
);

create table if not exists public.learning_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null check(event_type in ('session_started','ai_help_requested','work_submitted')),
  subject text,
  mode text check(mode in ('playful','professional')),
  created_at timestamptz not null default now()
);

create index if not exists learning_events_user_created_idx
  on public.learning_events(user_id,created_at desc);
create index if not exists student_parent_links_parent_idx
  on public.student_parent_links(parent_id);

-- Create a profile automatically after email signup. Role comes from the signup form
-- but is constrained to the three supported values.
create or replace function public.handle_new_studyboard_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare requested_role text;
begin
  requested_role := coalesce(new.raw_user_meta_data->>'role','student');
  if requested_role not in ('student','parent','teacher') then requested_role := 'student'; end if;
  insert into public.profiles(id,role,display_name,preferred_language)
  values(
    new.id,
    requested_role,
    left(coalesce(new.raw_user_meta_data->>'display_name',''),60),
    case when new.raw_user_meta_data->>'preferred_language' in ('English','Arabic','French','Spanish','German','Turkish','Hindi','Portuguese')
      then new.raw_user_meta_data->>'preferred_language' else 'English' end
  )
  on conflict(id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_studyboard on auth.users;
create trigger on_auth_user_created_studyboard
after insert on auth.users
for each row execute procedure public.handle_new_studyboard_user();

alter table public.profiles enable row level security;
alter table public.student_parent_links enable row level security;
alter table public.parent_invites enable row level security;
alter table public.learning_events enable row level security;

-- Profiles: users can see their own profile; linked parents can see the student's
-- display name only through the normal profile read policy.
drop policy if exists "profile_read_self_or_linked_parent" on public.profiles;
create policy "profile_read_self_or_linked_parent" on public.profiles
for select to authenticated
using (
  id = auth.uid()
  or exists (
    select 1 from public.student_parent_links l
    where (l.student_id = profiles.id and l.parent_id = auth.uid())
       or (l.parent_id = profiles.id and l.student_id = auth.uid())
  )
);

drop policy if exists "profile_update_self" on public.profiles;
create policy "profile_update_self" on public.profiles
for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

-- Restrict columns available for profile edits. Role and id cannot be changed by users.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update(display_name,preferred_language) on public.profiles to authenticated;

-- Link records are visible only to the two people involved. Linking is done by RPC.
drop policy if exists "link_read_participants" on public.student_parent_links;
create policy "link_read_participants" on public.student_parent_links
for select to authenticated
using (student_id = auth.uid() or parent_id = auth.uid());

drop policy if exists "link_delete_participants" on public.student_parent_links;
create policy "link_delete_participants" on public.student_parent_links
for delete to authenticated
using (student_id = auth.uid() or parent_id = auth.uid());

revoke all on public.student_parent_links from anon, authenticated;
grant select,delete on public.student_parent_links to authenticated;

-- Invites are deliberately not directly readable by browser clients.
revoke all on public.parent_invites from anon, authenticated;

-- Students can insert/read their own events. A parent can read events only after
-- the student has approved the parent link. Prompts, chat text, and PDF contents
-- are never stored in this table.
drop policy if exists "events_read_owner_or_linked_parent" on public.learning_events;
create policy "events_read_owner_or_linked_parent" on public.learning_events
for select to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.student_parent_links l
    where l.student_id = learning_events.user_id and l.parent_id = auth.uid()
  )
);

drop policy if exists "events_insert_owner" on public.learning_events;
create policy "events_insert_owner" on public.learning_events
for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists "events_delete_owner" on public.learning_events;
create policy "events_delete_owner" on public.learning_events
for delete to authenticated
using (user_id = auth.uid());

revoke all on public.learning_events from anon;
grant select,insert,delete on public.learning_events to authenticated;

-- Parent generates a random one-time invite. The plain code is returned once;
-- only its SHA-256 hash is stored in the database.
create or replace function public.create_parent_invite()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare new_code text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and role='parent') then
    raise exception 'Only a parent account can create an invite';
  end if;
  delete from public.parent_invites where expires_at < now() or accepted_at is not null;
  new_code := upper(encode(extensions.gen_random_bytes(8),'hex'));
  insert into public.parent_invites(parent_id,code_hash,expires_at)
  values(auth.uid(),encode(extensions.digest(new_code,'sha256'),'hex'),now()+interval '24 hours');
  return new_code;
end;
$$;

-- Student accepts a code. This is the student's explicit approval of parent access.
create or replace function public.accept_parent_invite(invite_code text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare invite_row public.parent_invites%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and role='student') then
    raise exception 'Only a student account can accept a parent link';
  end if;
  if invite_code is null or length(trim(invite_code)) <> 16 then
    raise exception 'Invalid invite code';
  end if;
  select * into invite_row
  from public.parent_invites
  where code_hash=encode(extensions.digest(upper(trim(invite_code)),'sha256'),'hex')
    and expires_at > now() and accepted_at is null
  for update;
  if invite_row.id is null then raise exception 'Code is invalid, expired, or already used'; end if;
  if invite_row.parent_id=auth.uid() then raise exception 'You cannot link an account to itself'; end if;
  insert into public.student_parent_links(student_id,parent_id)
  values(auth.uid(),invite_row.parent_id)
  on conflict(student_id,parent_id) do nothing;
  update public.parent_invites set accepted_by=auth.uid(),accepted_at=now() where id=invite_row.id;
end;
$$;

revoke all on function public.create_parent_invite() from public;
revoke all on function public.accept_parent_invite(text) from public;
grant execute on function public.create_parent_invite() to authenticated;
grant execute on function public.accept_parent_invite(text) to authenticated;

-- Important launch notes:
-- 1) Enable email confirmation in Supabase Auth.
-- 2) Configure allowed redirect URLs for your deployed StudyBoard domain.
-- 3) Keep the service-role key private; only the publishable/anon key goes in supabase-config.js.
-- 4) Review local child privacy, consent, retention, and education requirements before public launch.


-- AI request limiter: records counts only, never prompts or generated text.
create table if not exists public.ai_request_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket_start timestamptz not null,
  request_count integer not null default 0,
  primary key(user_id,bucket_start)
);
alter table public.ai_request_limits enable row level security;
revoke all on public.ai_request_limits from anon, authenticated;

create or replace function public.check_ai_request_limit()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare current_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  delete from public.ai_request_limits where bucket_start < now() - interval '7 days';
  insert into public.ai_request_limits(user_id,bucket_start,request_count)
  values(auth.uid(),date_trunc('hour',now()),1)
  on conflict(user_id,bucket_start)
  do update set request_count=public.ai_request_limits.request_count+1
  returning request_count into current_count;
  return current_count <= 30;
end;
$$;
revoke all on function public.check_ai_request_limit() from public;
grant execute on function public.check_ai_request_limit() to authenticated;
