-- Additive transactional email outbox. No existing policies or RPCs replaced.
begin;
create table public.nullverse_email_outbox (
 id uuid primary key default gen_random_uuid(),
 event_key text unique not null default gen_random_uuid()::text,
 kind text not null,
 recipient text,
 details jsonb not null default '{}'::jsonb,
 state text not null default 'queued' check (state in ('held','queued','processing','accepted','failed')),
 created_at timestamptz not null default now(),
 next_attempt_at timestamptz not null default now(),
 first_attempt_at timestamptz,
 lease_until timestamptz,
 lease_token uuid,
 attempts integer not null default 0,
 provider_id text,
 last_error text,
 finished_at timestamptz
);
create index nv_email_pending_idx on public.nullverse_email_outbox(next_attempt_at,created_at) where state in ('queued','processing');
alter table public.nullverse_email_outbox enable row level security;
revoke all on public.nullverse_email_outbox from public, anon, authenticated;
grant select, update, delete on public.nullverse_email_outbox to service_role;

create function public.nv_email_enqueue(p_kind text,p_user uuid,p_details jsonb,p_address text default null,p_key text default null,p_state text default 'queued')
returns void language plpgsql security definer set search_path='' as $$
declare v_email text := p_address;
begin
 if p_user is not null then
   select email into v_email from auth.users where id=p_user and email_confirmed_at is not null;
 end if;
 if v_email is null or length(v_email)>320 or v_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$' then return; end if;
 insert into public.nullverse_email_outbox(kind,recipient,details,event_key,state)
 values(p_kind,v_email,coalesce(p_details,'{}'::jsonb),coalesce(p_key,gen_random_uuid()::text),p_state)
 on conflict(event_key) do nothing;
end $$;
revoke all on function public.nv_email_enqueue(text,uuid,jsonb,text,text,text) from public,anon,authenticated,service_role;

create function public.nv_email_profile_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (old.account_status,old.moderation_reason,old.moderation_expires_at) is distinct from (new.account_status,new.moderation_reason,new.moderation_expires_at)
 and new.account_status in ('restricted','suspended','banned','active') then
   perform public.nv_email_enqueue('account_'||new.account_status,new.id,jsonb_build_object('reason',case when new.account_status='active' then null else left(new.moderation_reason,2000) end,'expires',new.moderation_expires_at));
 end if;
 if old.account_deletion_scheduled_for is distinct from new.account_deletion_scheduled_for then
   perform public.nv_email_enqueue(case when new.account_deletion_scheduled_for is null then 'deletion_cancelled' else 'deletion_scheduled' end,new.id,jsonb_build_object('expires',new.account_deletion_scheduled_for));
 end if;
 return new;
exception when others then raise warning 'Nullverse email profile enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_profile_event() from public,anon,authenticated,service_role;
create trigger nv_email_profile_event after update of account_status,moderation_reason,moderation_expires_at,account_deletion_scheduled_for on public.profiles for each row execute function public.nv_email_profile_event();

create function public.nv_email_support_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='INSERT' then
   -- Guest submissions use the existing rate-limited support endpoint; no user text is echoed.
   perform public.nv_email_enqueue('support_received',new.user_id,jsonb_build_object('reference',new.reference_number),new.email,'support-received/'||new.id::text);
 elsif old.status is distinct from new.status and new.status in ('under_review','waiting_on_user','resolved','closed') then
   perform public.nv_email_enqueue('support_'||new.status,new.user_id,jsonb_build_object('reference',new.reference_number),new.email);
 end if;
 return new;
exception when others then raise warning 'Nullverse email support enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_support_event() from public,anon,authenticated,service_role;
create trigger nv_email_support_event after insert or update of status on public.support_tickets for each row execute function public.nv_email_support_event();

create function public.nv_email_appeal_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.status is distinct from new.status and new.status in ('under_review','resolved','rejected') then
   perform public.nv_email_enqueue('appeal_'||new.status,new.owner_id,jsonb_build_object('reference',new.id::text));
 end if;
 return new;
exception when others then raise warning 'Nullverse email appeal enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_appeal_event() from public,anon,authenticated,service_role;
create trigger nv_email_appeal_event after update of status on public.moderation_appeals for each row execute function public.nv_email_appeal_event();

create function public.nv_email_report_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.status is distinct from new.status and new.status in ('resolved','dismissed') then
   perform public.nv_email_enqueue('report_reviewed',new.reporter_id,jsonb_build_object('reference',new.id::text));
 end if;
 return new;
exception when others then raise warning 'Nullverse email report enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_report_event() from public,anon,authenticated,service_role;
create trigger nv_email_report_event after update of status on public.reports for each row execute function public.nv_email_report_event();

-- Existing authorized staff content-action logs (not general report/role logs).
create function public.nv_email_content_event() returns trigger language plpgsql security definer set search_path='' as $$
declare v_kind text;
begin
 if new.action in ('world_hidden','literature_hidden','comic_hidden','addition_hidden','gallery_item_hidden') then v_kind:='content_hidden';
 elsif new.action in ('world_visible','literature_visible','comic_visible','addition_visible','gallery_item_restored') then v_kind:='content_restored';
 elsif new.action in ('gallery_item_deleted','world_deleted_permanently','literature_deleted_permanently','comic_deleted_permanently','world_comment_removed','literature_comment_removed','addition_comment_removed','qa_question_removed','literature_question_removed','qa_answer_removed','literature_answer_removed','message_removed') then v_kind:='content_removed';
 end if;
 if v_kind is not null and new.target_user_id is not null then
   perform public.nv_email_enqueue(v_kind,new.target_user_id,'{}'::jsonb);
 end if;
 return new;
exception when others then raise warning 'Nullverse email content enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_content_event() from public,anon,authenticated,service_role;
create trigger nv_email_content_event after insert on public.moderation_logs for each row execute function public.nv_email_content_event();

-- Capture the address before Auth deletes it; release only after cleanup completes.
create function public.nv_email_deletion_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='processing' then
   perform public.nv_email_enqueue('deletion_completed',new.user_id,'{}'::jsonb,null,'deletion-completed/'||new.id::text,'held');
 elsif new.status='completed' and old.status is distinct from new.status then
   update public.nullverse_email_outbox set state='queued',next_attempt_at=now(),created_at=now() where event_key='deletion-completed/'||new.id::text and state='held';
 end if;
 return new;
exception when others then raise warning 'Nullverse email deletion enqueue failed (SQLSTATE %)', SQLSTATE; return new;
end $$;
revoke all on function public.nv_email_deletion_event() from public,anon,authenticated,service_role;
create trigger nv_email_deletion_event after update of status on public.account_deletion_jobs for each row execute function public.nv_email_deletion_event();

-- Service-only atomic lease; retries stop before Resend's 24-hour idempotency window.
create function public.nv_email_claim() returns setof public.nullverse_email_outbox
language plpgsql security definer set search_path='' as $$
begin
 update public.nullverse_email_outbox set state='failed',last_error='Retry window exhausted; inspect Resend before re-sending',finished_at=now(),lease_token=null,lease_until=null
 where (state='queued' or (state='processing' and lease_until<=now())) and (attempts>=8 or first_attempt_at < now()-interval '22 hours');
 return query
 with candidate as (
   select id from public.nullverse_email_outbox where (state='queued' and next_attempt_at<=now()) or (state='processing' and lease_until<=now())
   order by created_at,id for update skip locked limit 1
 ) update public.nullverse_email_outbox q set state='processing',attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,now()),lease_until=now()+interval '5 minutes',lease_token=gen_random_uuid()
 from candidate c where q.id=c.id returning q.*;
end $$;
revoke all on function public.nv_email_claim() from public,anon,authenticated;
grant execute on function public.nv_email_claim() to service_role;
commit;
