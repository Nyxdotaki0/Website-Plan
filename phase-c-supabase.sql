-- Nullverse Phase C — Security hardening
-- Generated for the September 2026 closed-beta build.
-- Run after phase-b-supabase.sql.

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Security/audit tables
-- ---------------------------------------------------------------------------
create table if not exists public.security_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  event_type text not null,
  target_user_id uuid,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists security_audit_log_created_idx on public.security_audit_log(created_at desc);
create index if not exists security_audit_log_actor_idx on public.security_audit_log(actor_user_id, created_at desc);
alter table public.security_audit_log enable row level security;

create table if not exists public.client_error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  page text,
  message text not null,
  stack text,
  source text,
  line integer,
  column_number integer,
  viewport text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists client_error_logs_created_idx on public.client_error_logs(created_at desc);
alter table public.client_error_logs enable row level security;

create table if not exists public.security_rate_limits (
  scope text not null,
  subject text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key(scope, subject, window_start)
);
alter table public.security_rate_limits enable row level security;

create table if not exists public.data_export_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null default 'completed' check (status in ('requested','processing','completed','failed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists data_export_requests_user_idx on public.data_export_requests(user_id, created_at desc);
alter table public.data_export_requests enable row level security;

create table if not exists public.account_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique,
  scheduled_for timestamptz not null,
  status text not null default 'queued' check (status in ('queued','processing','retry','completed','failed')),
  attempt_count integer not null default 0,
  processing_started_at timestamptz,
  next_attempt_at timestamptz,
  storage_manifest jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists account_deletion_jobs_due_idx on public.account_deletion_jobs(status, scheduled_for, next_attempt_at);
alter table public.account_deletion_jobs enable row level security;

-- Edge Functions use the service-role key; browser roles do not receive these grants.
grant select, insert, update, delete on public.security_audit_log to service_role;
grant select, insert, update, delete on public.client_error_logs to service_role;
grant select, insert, update, delete on public.security_rate_limits to service_role;
grant select, insert, update, delete on public.data_export_requests to service_role;
grant select, insert, update, delete on public.account_deletion_jobs to service_role;

-- ---------------------------------------------------------------------------
-- Request helpers
-- ---------------------------------------------------------------------------
create or replace function public.nullverse_request_aal()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt()->>'aal', 'aal1');
$$;

create or replace function public.is_nullverse_staff_aal2(check_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.nullverse_request_aal() = 'aal2'
     and exists (
       select 1 from public.profiles p
       where p.id = check_user
         and lower(coalesce(p.account_status,'active')) = 'active'
         and lower(coalesce(p.role_name,p.role,'creator')) in ('moderator','void_architect')
     );
$$;
revoke all on function public.is_nullverse_staff_aal2(uuid) from public;
grant execute on function public.is_nullverse_staff_aal2(uuid) to authenticated;

create or replace function public.is_nullverse_void_architect_aal2(check_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.nullverse_request_aal() = 'aal2'
     and exists (
       select 1 from public.profiles p
       where p.id = check_user
         and lower(coalesce(p.account_status,'active')) = 'active'
         and lower(coalesce(p.role_name,p.role,'creator')) = 'void_architect'
     );
$$;
revoke all on function public.is_nullverse_void_architect_aal2(uuid) from public;
grant execute on function public.is_nullverse_void_architect_aal2(uuid) to authenticated;

-- Browser clients cannot write audit/error tables directly.
revoke insert, update, delete on public.security_audit_log from anon, authenticated;
revoke insert, update, delete on public.client_error_logs from anon, authenticated;
revoke all on public.security_rate_limits from anon, authenticated;
revoke insert, update, delete on public.data_export_requests from anon, authenticated;
revoke all on public.account_deletion_jobs from anon, authenticated;

drop policy if exists "security audit staff aal2 read" on public.security_audit_log;
create policy "security audit staff aal2 read"
on public.security_audit_log for select to authenticated
using (public.is_nullverse_staff_aal2());

drop policy if exists "client errors staff aal2 read" on public.client_error_logs;
create policy "client errors staff aal2 read"
on public.client_error_logs for select to authenticated
using (public.is_nullverse_staff_aal2());

drop policy if exists "export request read own" on public.data_export_requests;
create policy "export request read own"
on public.data_export_requests for select to authenticated
using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Atomic rate limiting, callable only by trusted functions/triggers.
-- ---------------------------------------------------------------------------
create or replace function public.consume_security_rate_limit(
  p_scope text,
  p_subject text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_limit < 1 or p_window_seconds < 1 then return false; end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.security_rate_limits(scope,subject,window_start,hits,updated_at)
  values (left(p_scope,100), left(p_subject,300), v_window, 1, now())
  on conflict(scope,subject,window_start) do update
     set hits = public.security_rate_limits.hits + 1, updated_at = now()
   where public.security_rate_limits.hits < p_limit
  returning hits into v_hits;
  return v_hits is not null and v_hits <= p_limit;
end;
$$;
revoke all on function public.consume_security_rate_limit(text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.consume_security_rate_limit(text,text,integer,integer) to service_role;

create or replace function public.nullverse_rate_limit_insert_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := coalesce(nullif(TG_ARGV[1], '')::integer, 30);
  v_window integer := coalesce(nullif(TG_ARGV[2], '')::integer, 60);
begin
  if v_uid is null then return new; end if;
  if not public.consume_security_rate_limit(TG_ARGV[0], v_uid::text, v_limit, v_window) then
    raise exception 'Rate limit exceeded. Please try again shortly.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.nullverse_rate_limit_insert_trigger() from public, anon, authenticated;

-- Add anti-spam triggers only where the legacy table exists.
do $$
declare r record;
begin
  for r in select * from (values
    ('reports','reports_submit',8,3600),
    ('messages','messages_send',60,60),
    ('world_comments','world_comments_submit',20,300),
    ('world_questions','world_questions_submit',12,300),
    ('world_addition_comments','addition_comments_submit',20,300),
    ('moderation_appeals','appeals_submit',5,3600)
  ) as x(table_name,scope,lim,win)
  loop
    if to_regclass('public.'||r.table_name) is not null then
      execute format('drop trigger if exists nv_phasec_rate_limit on public.%I', r.table_name);
      execute format('create trigger nv_phasec_rate_limit before insert on public.%I for each row execute function public.nullverse_rate_limit_insert_trigger(%L,%L,%L)',
                     r.table_name,r.scope,r.lim,r.win);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Protect sensitive profile fields from forged browser updates/deletes.
-- Trusted RPCs opt in with a transaction-local GUC.
-- ---------------------------------------------------------------------------
create or replace function public.guard_protected_profile_fields()
returns trigger
language plpgsql
set search_path = public
as $$
declare oldj jsonb; newj jsonb;
begin
  if coalesce(auth.jwt()->>'role','') = 'service_role'
     or current_user = 'service_role'
     or current_user = 'supabase_auth_admin'
     or current_setting('nullverse.allow_protected_profile_update', true) = '1' then
    if TG_OP = 'DELETE' then return old; else return new; end if;
  end if;
  -- Foreign-key cascades initiated by Auth are nested trigger work, not a
  -- browser request directly deleting public.profiles.
  if TG_OP = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  if TG_OP = 'DELETE' then
    raise exception 'Direct profile deletion is disabled. Use the account deletion workflow.';
  end if;
  if TG_OP = 'INSERT' then
    if new.id is distinct from auth.uid() then raise exception 'Invalid profile owner'; end if;
    return new;
  end if;
  oldj := to_jsonb(old); newj := to_jsonb(new);
  if (oldj->'role') is distinct from (newj->'role')
     or (oldj->'role_name') is distinct from (newj->'role_name')
     or (oldj->'account_status') is distinct from (newj->'account_status')
     or (oldj->'moderation_reason') is distinct from (newj->'moderation_reason')
     or (oldj->'moderation_expires_at') is distinct from (newj->'moderation_expires_at')
     or (oldj->'age_role') is distinct from (newj->'age_role')
     or (oldj->'age_verified') is distinct from (newj->'age_verified')
     or (oldj->'age_assurance_method') is distinct from (newj->'age_assurance_method')
     or (oldj->'account_deletion_requested_at') is distinct from (newj->'account_deletion_requested_at')
     or (oldj->'account_deletion_scheduled_for') is distinct from (newj->'account_deletion_scheduled_for') then
    raise exception 'Protected account fields cannot be changed directly.';
  end if;
  return new;
end;
$$;

drop trigger if exists nv_guard_profile_sensitive_update on public.profiles;
create trigger nv_guard_profile_sensitive_update
before insert or update or delete on public.profiles
for each row execute function public.guard_protected_profile_fields();

-- ---------------------------------------------------------------------------
-- Profile setup/access RPCs
-- ---------------------------------------------------------------------------
create or replace function public.nullverse_age_role(p_birth_date date)
returns text language sql immutable as $$
  select case
    when extract(year from age(current_date,p_birth_date)) < 13 then 'blocked'
    when extract(year from age(current_date,p_birth_date)) < 18 then 'minor'
    else 'adult' end;
$$;

create or replace function public.complete_profile_setup(
  p_username text,
  p_display_name text,
  p_creator_type text,
  p_bio text,
  p_birth_date date
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid(); v_age_role text;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_birth_date is null or p_birth_date > current_date then raise exception 'Invalid birth date'; end if;
  v_age_role := public.nullverse_age_role(p_birth_date);
  if v_age_role = 'blocked' then raise exception 'You must be at least 13 to use Nullverse.'; end if;
  if length(trim(coalesce(p_username,''))) < 2 then raise exception 'Username is required'; end if;
  if length(trim(coalesce(p_display_name,''))) < 1 then raise exception 'Display name is required'; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  insert into public.profiles(id,username,display_name,creator_type,bio,role,role_name,account_status,profile_completed,age_verified,birth_date,age_role,age_assurance_method)
  values(v_uid,trim(p_username),trim(p_display_name),nullif(trim(p_creator_type),''),nullif(trim(p_bio),''),'creator','creator','active',true,true,p_birth_date,v_age_role,'self_declared')
  on conflict(id) do update set
    username=excluded.username,
    display_name=excluded.display_name,
    creator_type=excluded.creator_type,
    bio=excluded.bio,
    profile_completed=true,
    age_verified=true,
    birth_date=excluded.birth_date,
    age_role=excluded.age_role,
    age_assurance_method='self_declared';
  return true;
end;
$$;
revoke all on function public.complete_profile_setup(text,text,text,text,date) from public;
grant execute on function public.complete_profile_setup(text,text,text,text,date) to authenticated;

create or replace function public.get_my_beta_role()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare v_email text; v_role text;
begin
  if auth.uid() is null then return null; end if;
  v_email := lower(coalesce(auth.jwt()->>'email',''));
  select role into v_role from public.beta_access where lower(email)=v_email limit 1;
  return v_role;
end;
$$;
revoke all on function public.get_my_beta_role() from public;
grant execute on function public.get_my_beta_role() to authenticated;

-- Close direct beta roster reads; the frontend uses get_my_beta_role().
do $$ begin
  if to_regclass('public.beta_access') is not null then
    execute 'alter table public.beta_access enable row level security';
    execute 'revoke select on public.beta_access from anon, authenticated';
  end if;
end $$;

create or replace function public.refresh_own_account_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare p public.profiles%rowtype; v_age text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into p from public.profiles where id=auth.uid();
  if not found then return null; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  if p.birth_date is not null then
    v_age := public.nullverse_age_role(p.birth_date);
    if v_age is distinct from p.age_role then
      update public.profiles set age_role=v_age where id=auth.uid();
      p.age_role := v_age;
    end if;
  end if;
  if lower(coalesce(p.account_status,'active')) <> 'active'
     and p.moderation_expires_at is not null and p.moderation_expires_at <= now() then
    update public.profiles set account_status='active', moderation_expires_at=null, moderation_reason=null where id=auth.uid();
    p.account_status := 'active'; p.moderation_expires_at := null; p.moderation_reason := null;
  end if;
  return jsonb_build_object('account_status',p.account_status,'moderation_expires_at',p.moderation_expires_at,'moderation_reason',p.moderation_reason,'age_role',p.age_role);
end;
$$;
revoke all on function public.refresh_own_account_state() from public;
grant execute on function public.refresh_own_account_state() to authenticated;

-- Recreate deletion RPCs with database-enforced grace/cancel cutoff.
create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare scheduled timestamptz := now()+interval '30 days';
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  update public.profiles set account_deletion_requested_at=now(), account_deletion_scheduled_for=scheduled where id=auth.uid();
  if not found then raise exception 'Profile not found'; end if;
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
  values(auth.uid(),'account_deletion_requested',auth.uid(),jsonb_build_object('scheduled_for',scheduled));
  return scheduled;
end;
$$;
revoke all on function public.request_account_deletion() from public;
grant execute on function public.request_account_deletion() to authenticated;

create or replace function public.cancel_account_deletion()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare scheduled timestamptz;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select account_deletion_scheduled_for into scheduled from public.profiles where id=auth.uid() for update;
  if scheduled is null then return false; end if;
  if scheduled <= now() then raise exception 'The deletion grace period has ended and can no longer be cancelled.'; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  update public.profiles set account_deletion_requested_at=null, account_deletion_scheduled_for=null where id=auth.uid();
  delete from public.account_deletion_jobs where user_id=auth.uid() and status in ('queued','retry');
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id) values(auth.uid(),'account_deletion_cancelled',auth.uid());
  return true;
end;
$$;
revoke all on function public.cancel_account_deletion() from public;
grant execute on function public.cancel_account_deletion() to authenticated;

-- ---------------------------------------------------------------------------
-- Staff-only RPCs. Role/account mutations are no longer trusted to browser UI.
-- ---------------------------------------------------------------------------
create or replace function public.staff_change_user_role(p_target_user_id uuid, p_new_role text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_old text;
begin
  if not public.is_nullverse_void_architect_aal2() then raise exception 'Void Architect MFA authorization required'; end if;
  if p_target_user_id = auth.uid() then raise exception 'You cannot change your own role here'; end if;
  if lower(p_new_role) not in ('creator','moderator','void_architect') then raise exception 'Invalid role'; end if;
  select lower(coalesce(role_name,role,'creator')) into v_old from public.profiles where id=p_target_user_id for update;
  if v_old is null then raise exception 'Target account not found'; end if;
  if v_old='void_architect' then raise exception 'Void Architect roles cannot be changed from this console'; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  update public.profiles set role=lower(p_new_role), role_name=lower(p_new_role) where id=p_target_user_id;
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
  values(auth.uid(),'staff_role_changed',p_target_user_id,jsonb_build_object('from',v_old,'to',lower(p_new_role)));
  insert into public.moderation_logs(target_user_id,moderator_id,action,reason)
  values(p_target_user_id,auth.uid(),'role_changed','Role changed to '||lower(p_new_role));
  return true;
end;
$$;
revoke all on function public.staff_change_user_role(uuid,text) from public;
grant execute on function public.staff_change_user_role(uuid,text) to authenticated;

create or replace function public.staff_moderate_user(p_target_user_id uuid, p_status text, p_reason text, p_expires_at timestamptz default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare actor_role text; target_role text; new_status text := lower(p_status);
begin
  if not public.is_nullverse_staff_aal2() then raise exception 'Staff MFA authorization required'; end if;
  if p_target_user_id=auth.uid() then raise exception 'You cannot moderate your own account'; end if;
  if new_status not in ('active','restricted','suspended','banned') then raise exception 'Invalid account status'; end if;
  select lower(coalesce(role_name,role,'creator')) into actor_role from public.profiles where id=auth.uid();
  select lower(coalesce(role_name,role,'creator')) into target_role from public.profiles where id=p_target_user_id for update;
  if target_role is null then raise exception 'Target account not found'; end if;
  if target_role='void_architect' then raise exception 'Void Architects cannot be moderated from this console'; end if;
  if actor_role='moderator' and target_role<>'creator' then raise exception 'Moderators can only moderate creator accounts'; end if;
  if new_status<>'active' and length(trim(coalesce(p_reason,'')))<1 then raise exception 'A moderation reason is required'; end if;
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  update public.profiles set
    account_status=new_status,
    moderation_reason=case when new_status='active' then null else left(trim(p_reason),2000) end,
    moderation_expires_at=case when new_status='active' then null else p_expires_at end
  where id=p_target_user_id;
  insert into public.moderation_logs(target_user_id,moderator_id,action,reason,expires_at)
  values(p_target_user_id,auth.uid(),new_status,coalesce(nullif(trim(p_reason),''),'Account restored by moderation.'),case when new_status='active' then null else p_expires_at end);
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
  values(auth.uid(),'staff_account_moderation',p_target_user_id,jsonb_build_object('status',new_status,'expires_at',p_expires_at));
  return true;
end;
$$;
revoke all on function public.staff_moderate_user(uuid,text,text,timestamptz) from public;
grant execute on function public.staff_moderate_user(uuid,text,text,timestamptz) to authenticated;

-- Generic guard: moderation-specific field updates require staff + AAL2.
create or replace function public.guard_moderation_fields_aal2()
returns trigger language plpgsql set search_path=public as $$
declare oldj jsonb := to_jsonb(old); newj jsonb := to_jsonb(new);
begin
  if coalesce(auth.jwt()->>'role','')='service_role' then return new; end if;
  if (oldj->'moderation_status') is distinct from (newj->'moderation_status')
     or (oldj->'moderation_reason') is distinct from (newj->'moderation_reason')
     or (oldj->'moderated_by') is distinct from (newj->'moderated_by')
     or (oldj->'moderated_at') is distinct from (newj->'moderated_at') then
    if not public.is_nullverse_staff_aal2() then raise exception 'Staff MFA authorization required for moderation fields'; end if;
  end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['worlds','world_additions','creator_proof_gallery','messages'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop trigger if exists nv_phasec_moderation_aal2 on public.%I',t);
      execute format('create trigger nv_phasec_moderation_aal2 before update on public.%I for each row execute function public.guard_moderation_fields_aal2()',t);
    end if;
  end loop;
end $$;

-- Support ticket updates are staff-only and require MFA.
create or replace function public.guard_staff_aal2_write()
returns trigger language plpgsql set search_path=public as $$
begin
  if coalesce(auth.jwt()->>'role','')='service_role' then
    if TG_OP='DELETE' then return old; else return new; end if;
  end if;
  if not public.is_nullverse_staff_aal2() then raise exception 'Staff MFA authorization required'; end if;
  if TG_OP='DELETE' then return old; else return new; end if;
end $$;

do $$ begin
  if to_regclass('public.support_tickets') is not null then
    drop trigger if exists nv_phasec_support_staff_aal2 on public.support_tickets;
    create trigger nv_phasec_support_staff_aal2 before update or delete on public.support_tickets for each row execute function public.guard_staff_aal2_write();
    drop policy if exists "support ticket submit" on public.support_tickets;
    revoke insert on public.support_tickets from anon,authenticated;
  end if;
end $$;

-- Support evidence can only be written by the Edge Function now.
drop policy if exists "support evidence upload signed in" on storage.objects;
drop policy if exists "support evidence upload guest" on storage.objects;

-- Sensitive support/report reads retain owner access but staff access requires AAL2.
do $$ begin
  if to_regclass('public.support_tickets') is not null then
    drop policy if exists "support ticket read own or staff" on public.support_tickets;
    create policy "support ticket read own or staff" on public.support_tickets for select to authenticated
      using (auth.uid()=user_id or public.is_nullverse_staff_aal2());
    drop policy if exists "support ticket staff update" on public.support_tickets;
    create policy "support ticket staff update" on public.support_tickets for update to authenticated
      using (public.is_nullverse_staff_aal2()) with check (public.is_nullverse_staff_aal2());
  end if;
  if to_regclass('public.report_evidence') is not null then
    drop policy if exists "report evidence read own or staff" on public.report_evidence;
    create policy "report evidence read own or staff" on public.report_evidence for select to authenticated
      using (auth.uid()=reporter_id or public.is_nullverse_staff_aal2());
  end if;
end $$;

drop policy if exists "report evidence staff read" on storage.objects;
create policy "report evidence staff read" on storage.objects for select to authenticated
using (bucket_id='report-evidence' and (public.is_nullverse_staff_aal2() or (storage.foldername(name))[1]=auth.uid()::text));

drop policy if exists "support evidence staff read" on storage.objects;
create policy "support evidence staff read" on storage.objects for select to authenticated
using (bucket_id='support-evidence' and (public.is_nullverse_staff_aal2() or (storage.foldername(name))[1]=auth.uid()::text));

-- Require MFA for writes to staff review/audit queues.
do $$ declare t text; begin
  foreach t in array array['moderation_logs'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop trigger if exists nv_phasec_staff_aal2_all on public.%I',t);
      execute format('create trigger nv_phasec_staff_aal2_all before insert or update or delete on public.%I for each row execute function public.guard_staff_aal2_write()',t);
    end if;
  end loop;
  foreach t in array array['reports','moderation_appeals'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop trigger if exists nv_phasec_staff_aal2_update on public.%I',t);
      execute format('create trigger nv_phasec_staff_aal2_update before update or delete on public.%I for each row execute function public.guard_staff_aal2_write()',t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Account deletion worker RPCs (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_account_deletion()
returns table(job_id uuid,user_id uuid,scheduled_for timestamptz,storage_manifest jsonb)
language plpgsql
security definer
set search_path=public
as $$
declare j public.account_deletion_jobs%rowtype;
begin
  insert into public.account_deletion_jobs(user_id,scheduled_for,status)
  select p.id,p.account_deletion_scheduled_for,'queued'
  from public.profiles p
  where p.account_deletion_scheduled_for is not null and p.account_deletion_scheduled_for<=now()
  on conflict(user_id) do update set scheduled_for=excluded.scheduled_for, updated_at=now()
  where public.account_deletion_jobs.status not in ('completed');

  select * into j from public.account_deletion_jobs
  where scheduled_for<=now()
    and (
      status in ('queued','retry') and coalesce(next_attempt_at,now())<=now()
      or status='processing' and processing_started_at < now()-interval '30 minutes'
    )
  order by scheduled_for
  for update skip locked
  limit 1;
  if not found then return; end if;
  update public.account_deletion_jobs set status='processing',processing_started_at=now(),attempt_count=attempt_count+1,updated_at=now()
  where id=j.id;
  return query select j.id,j.user_id,j.scheduled_for,j.storage_manifest;
end $$;
revoke all on function public.claim_due_account_deletion() from public,anon,authenticated;
grant execute on function public.claim_due_account_deletion() to service_role;

create or replace function public.set_account_deletion_manifest(p_job_id uuid,p_manifest jsonb)
returns boolean language plpgsql security definer set search_path=public as $$
begin
 update public.account_deletion_jobs set storage_manifest=p_manifest,updated_at=now() where id=p_job_id; return found;
end $$;
revoke all on function public.set_account_deletion_manifest(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_account_deletion_manifest(uuid,jsonb) to service_role;

create or replace function public.complete_account_deletion_job(p_job_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare uid uuid;
begin
 select user_id into uid from public.account_deletion_jobs where id=p_job_id;
 update public.account_deletion_jobs set status='completed',completed_at=now(),processing_started_at=null,last_error=null,updated_at=now() where id=p_job_id;
 insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata) values(null,'account_deletion_completed',uid,jsonb_build_object('job_id',p_job_id));
 return found;
end $$;
revoke all on function public.complete_account_deletion_job(uuid) from public,anon,authenticated;
grant execute on function public.complete_account_deletion_job(uuid) to service_role;

create or replace function public.fail_account_deletion_job(p_job_id uuid,p_error text,p_retry boolean default true)
returns boolean language plpgsql security definer set search_path=public as $$
begin
 update public.account_deletion_jobs set status=case when p_retry then 'retry' else 'failed' end,
   next_attempt_at=case when p_retry then now()+least(interval '24 hours', interval '15 minutes' * greatest(1,attempt_count)) else null end,
   processing_started_at=null,last_error=left(coalesce(p_error,'Unknown error'),4000),updated_at=now()
 where id=p_job_id; return found;
end $$;
revoke all on function public.fail_account_deletion_job(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.fail_account_deletion_job(uuid,text,boolean) to service_role;

create or replace function public.get_user_storage_manifest(p_user_id uuid)
returns jsonb language sql security definer set search_path=public,storage as $$
 select coalesce(jsonb_agg(jsonb_build_object('bucket_id',bucket_id,'name',name)),'[]'::jsonb)
 from storage.objects
 where owner_id::text=p_user_id::text or name like p_user_id::text||'/%';
$$;
revoke all on function public.get_user_storage_manifest(uuid) from public,anon,authenticated;
grant execute on function public.get_user_storage_manifest(uuid) to service_role;

commit;
