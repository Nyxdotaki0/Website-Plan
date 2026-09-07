-- Nullverse Phase B — Legal & Trust database migration
-- Policy version: 2026-09-07-beta-1
-- Review in Supabase SQL Editor before running against production.

begin;

-- ---------------------------------------------------------------------------
-- 1) Profile state used by age assurance and the 30-day account deletion flow
-- ---------------------------------------------------------------------------
alter table public.profiles
    add column if not exists account_deletion_requested_at timestamptz,
    add column if not exists account_deletion_scheduled_for timestamptz,
    add column if not exists age_assurance_method text not null default 'self_declared';

comment on column public.profiles.age_assurance_method is
    'How age status was established. self_declared is the closed-beta default; reserve verified methods for future third-party age assurance.';

-- ---------------------------------------------------------------------------
-- 2) Small staff helper used by private Legal & Trust tables and storage
-- ---------------------------------------------------------------------------
create or replace function public.is_nullverse_staff(check_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.profiles p
        where p.id = check_user
          and lower(coalesce(p.account_status, 'active')) = 'active'
          and lower(coalesce(p.role_name, p.role, 'creator')) in ('moderator', 'void_architect')
    );
$$;

revoke all on function public.is_nullverse_staff(uuid) from public;
grant execute on function public.is_nullverse_staff(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Versioned Terms / Privacy acceptance records
-- ---------------------------------------------------------------------------
create table if not exists public.legal_acceptances (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    policy_version text not null,
    terms_version text not null,
    privacy_version text not null,
    accepted_at timestamptz not null default now(),
    acceptance_source text not null default 'policy_gate',
    device_info text,
    created_at timestamptz not null default now(),
    unique (user_id, policy_version)
);

alter table public.legal_acceptances enable row level security;
drop policy if exists "legal acceptance read own" on public.legal_acceptances;
create policy "legal acceptance read own"
on public.legal_acceptances for select
to authenticated
using (auth.uid() = user_id or public.is_nullverse_staff());

drop policy if exists "legal acceptance insert own" on public.legal_acceptances;
create policy "legal acceptance insert own"
on public.legal_acceptances for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "legal acceptance update own" on public.legal_acceptances;
create policy "legal acceptance update own"
on public.legal_acceptances for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4) Contact / Safety Center support tickets
-- ---------------------------------------------------------------------------
create table if not exists public.support_tickets (
    id uuid primary key default gen_random_uuid(),
    reference_number text not null unique,
    user_id uuid references auth.users(id) on delete set null,
    username text,
    email text not null,
    category text not null default 'general',
    subject text not null,
    message text not null,
    evidence_paths text[] not null default '{}',
    status text not null default 'open' check (status in ('open','under_review','waiting_on_user','resolved','closed')),
    assigned_to uuid references auth.users(id) on delete set null,
    resolution text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    resolved_at timestamptz
);

create index if not exists support_tickets_status_created_idx
    on public.support_tickets(status, created_at desc);
create index if not exists support_tickets_user_idx
    on public.support_tickets(user_id, created_at desc);

alter table public.support_tickets enable row level security;
drop policy if exists "support ticket submit" on public.support_tickets;
create policy "support ticket submit"
on public.support_tickets for insert
to anon, authenticated
with check (user_id is null or auth.uid() = user_id);

drop policy if exists "support ticket read own or staff" on public.support_tickets;
create policy "support ticket read own or staff"
on public.support_tickets for select
to authenticated
using (auth.uid() = user_id or public.is_nullverse_staff());

drop policy if exists "support ticket staff update" on public.support_tickets;
create policy "support ticket staff update"
on public.support_tickets for update
to authenticated
using (public.is_nullverse_staff())
with check (public.is_nullverse_staff());

-- ---------------------------------------------------------------------------
-- 5) Private report evidence metadata
-- ---------------------------------------------------------------------------
create table if not exists public.report_evidence (
    id uuid primary key default gen_random_uuid(),
    evidence_token text not null unique,
    reporter_id uuid references auth.users(id) on delete set null,
    source_url text,
    reason_snapshot text,
    details_snapshot text,
    file_paths text[] not null default '{}',
    created_at timestamptz not null default now()
);

create index if not exists report_evidence_reporter_idx
    on public.report_evidence(reporter_id, created_at desc);

alter table public.report_evidence enable row level security;
drop policy if exists "report evidence submit own" on public.report_evidence;
create policy "report evidence submit own"
on public.report_evidence for insert
to authenticated
with check (auth.uid() = reporter_id);

drop policy if exists "report evidence read own or staff" on public.report_evidence;
create policy "report evidence read own or staff"
on public.report_evidence for select
to authenticated
using (auth.uid() = reporter_id or public.is_nullverse_staff());

-- ---------------------------------------------------------------------------
-- 6) Private storage buckets for report/support attachments
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('report-evidence', 'report-evidence', false)
on conflict (id) do update set public = false;

insert into storage.buckets (id, name, public)
values ('support-evidence', 'support-evidence', false)
on conflict (id) do update set public = false;

-- Report evidence: signed-in reporter writes only to their own top-level folder.
drop policy if exists "report evidence upload own" on storage.objects;
create policy "report evidence upload own"
on storage.objects for insert
to authenticated
with check (
    bucket_id = 'report-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "report evidence staff read" on storage.objects;
create policy "report evidence staff read"
on storage.objects for select
to authenticated
using (
    bucket_id = 'report-evidence'
    and (public.is_nullverse_staff() or (storage.foldername(name))[1] = auth.uid()::text)
);

-- Support evidence is also private. Signed-in users own their folder. Guests
-- may submit into the guest/ prefix because the Contact page is intentionally
-- available without an account. Add edge/WAF rate limiting before public launch.
drop policy if exists "support evidence upload signed in" on storage.objects;
create policy "support evidence upload signed in"
on storage.objects for insert
to authenticated
with check (
    bucket_id = 'support-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "support evidence upload guest" on storage.objects;
create policy "support evidence upload guest"
on storage.objects for insert
to anon
with check (
    bucket_id = 'support-evidence'
    and (storage.foldername(name))[1] = 'guest'
);

drop policy if exists "support evidence staff read" on storage.objects;
create policy "support evidence staff read"
on storage.objects for select
to authenticated
using (
    bucket_id = 'support-evidence'
    and (
        public.is_nullverse_staff()
        or (storage.foldername(name))[1] = auth.uid()::text
    )
);

-- ---------------------------------------------------------------------------
-- 7) Account deletion request/cancel RPCs
-- ---------------------------------------------------------------------------
create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
    scheduled timestamptz;
begin
    if auth.uid() is null then
        raise exception 'Authentication required';
    end if;

    scheduled := now() + interval '30 days';
    update public.profiles
       set account_deletion_requested_at = now(),
           account_deletion_scheduled_for = scheduled
     where id = auth.uid();

    if not found then
        raise exception 'Profile not found';
    end if;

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
begin
    if auth.uid() is null then
        raise exception 'Authentication required';
    end if;

    update public.profiles
       set account_deletion_requested_at = null,
           account_deletion_scheduled_for = null
     where id = auth.uid();

    return found;
end;
$$;

revoke all on function public.cancel_account_deletion() from public;
grant execute on function public.cancel_account_deletion() to authenticated;

-- Queue view for the privileged deletion worker. It intentionally exposes no
-- extra profile fields.
create or replace view public.account_deletion_queue
with (security_invoker = true)
as
select id as user_id, account_deletion_requested_at, account_deletion_scheduled_for
from public.profiles
where account_deletion_scheduled_for is not null;

comment on view public.account_deletion_queue is
    'Accounts scheduled for hard deletion. Only a trusted server-side worker using the service role should perform the final auth/data purge.';

commit;
