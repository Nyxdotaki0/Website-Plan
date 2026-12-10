-- Fix claim ambiguity and preserve the existing 30-day grace period.
-- Apply after deploying the updated purge-deleted-accounts function.
-- This migration does not execute a claim or delete any data itself.
begin;
create or replace function public.claim_due_account_deletion()
returns table(job_id uuid,user_id uuid,scheduled_for timestamptz,storage_manifest jsonb)
language plpgsql security definer set search_path='' as $$
#variable_conflict error
declare j public.account_deletion_jobs%rowtype;
begin
  insert into public.account_deletion_jobs(user_id,scheduled_for,status)
  select p.id,p.account_deletion_scheduled_for,'queued'
  from public.profiles p
  where p.account_deletion_scheduled_for is not null and p.account_deletion_scheduled_for<=now()
  on conflict on constraint account_deletion_jobs_user_id_key do nothing;

  select d.* into j from public.account_deletion_jobs d
  where d.scheduled_for<=now()
    and ((d.status in ('queued','retry') and coalesce(d.next_attempt_at,now())<=now())
      or (d.status='processing' and d.processing_started_at<now()-interval '30 minutes'))
    -- Retry after Auth deletion even when the profile has cascaded away.
    and (not exists(select 1 from public.profiles p where p.id=d.user_id)
      or exists(select 1 from public.profiles p where p.id=d.user_id
        and p.account_deletion_scheduled_for=d.scheduled_for and p.account_deletion_scheduled_for<=now()))
  order by d.scheduled_for,d.id
  limit 1 for update of d skip locked;
  if not found then return; end if;
  update public.account_deletion_jobs d set status='processing',processing_started_at=now(),attempt_count=d.attempt_count+1,updated_at=now()
    where d.id=j.id;
  return query select j.id,j.user_id,j.scheduled_for,j.storage_manifest;
end $$;
revoke all on function public.claim_due_account_deletion() from public,anon,authenticated;
grant execute on function public.claim_due_account_deletion() to service_role;

-- Keep repeat requests idempotent; a user must cancel within the grace period
-- before scheduling again. Prevent resetting a due date while a worker claims it.
create or replace function public.request_account_deletion()
returns timestamptz language plpgsql security definer set search_path=public as $$
declare scheduled timestamptz; existing timestamptz;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select p.account_deletion_scheduled_for into existing from public.profiles p where p.id=auth.uid() for update;
  if not found then raise exception 'Profile not found'; end if;
  if existing is not null then return existing; end if;
  scheduled:=now()+interval '30 days';
  perform set_config('nullverse.allow_protected_profile_update','1',true);
  update public.profiles set account_deletion_requested_at=now(),account_deletion_scheduled_for=scheduled where id=auth.uid();
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
    values(auth.uid(),'account_deletion_requested',auth.uid(),jsonb_build_object('scheduled_for',scheduled));
  return scheduled;
end $$;
revoke all on function public.request_account_deletion() from public,anon;
grant execute on function public.request_account_deletion() to authenticated;

-- Only a processing job whose Auth record AND owned/path-scoped Storage objects
-- are gone may release the existing completion-email trigger.
create or replace function public.complete_account_deletion_job(p_job_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid; current_status text;
begin
  select d.user_id,d.status into uid,current_status from public.account_deletion_jobs d where d.id=p_job_id for update;
  if not found then return false; end if;
  if current_status='completed' then return true; end if;
  if current_status<>'processing' then return false; end if;
  if exists(select 1 from auth.users u where u.id=uid) then return false; end if;
  if exists(select 1 from public.profiles p where p.id=uid) then return false; end if;
  if exists(select 1 from storage.objects o where o.owner_id::text=uid::text or o.name like uid::text||'/%') then return false; end if;
  update public.account_deletion_jobs d set status='completed',completed_at=now(),processing_started_at=null,last_error=null,updated_at=now() where d.id=p_job_id;
  insert into public.security_audit_log(actor_user_id,event_type,target_user_id,metadata)
    values(null,'account_deletion_completed',uid,jsonb_build_object('job_id',p_job_id));
  return true;
end $$;
revoke all on function public.complete_account_deletion_job(uuid) from public,anon,authenticated;
grant execute on function public.complete_account_deletion_job(uuid) to service_role;

create or replace function public.fail_account_deletion_job(p_job_id uuid,p_error text,p_retry boolean default true)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.account_deletion_jobs d set status=case when p_retry then 'retry' else 'failed' end,
    next_attempt_at=case when p_retry then now()+least(interval '24 hours', interval '15 minutes' * greatest(1,d.attempt_count)) else null end,
    processing_started_at=null,last_error=left(coalesce(p_error,'Unknown error'),4000),updated_at=now()
  where d.id=p_job_id and d.status='processing';
  return found;
end $$;
revoke all on function public.fail_account_deletion_job(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.fail_account_deletion_job(uuid,text,boolean) to service_role;
commit;
