-- Immediate containment for the shared database. Compatible with prior temporary policies.
-- Existing clients may temporarily lose creator listings and cross-account staff reads.
begin;
set local lock_timeout='5s';
alter table public.profiles enable row level security;
drop policy if exists nv_profiles_own_only on public.profiles;
create policy nv_profiles_own_only on public.profiles as restrictive for select
 to anon,authenticated using (id=(select auth.uid()) and current_user='authenticated');
revoke all on public.account_deletion_queue from public,anon,authenticated;
grant select on public.account_deletion_queue to service_role;
commit;
