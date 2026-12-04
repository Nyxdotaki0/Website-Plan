-- Additive monitoring only. Does not modify existing RLS, buckets or user content.
begin;
create table if not exists public.aegis_hourly_events (
  hour_start timestamptz not null,
  kind text not null check (kind in ('ai_agent','page_rate','media_rate')),
  hits bigint not null default 0 check (hits >= 0),
  primary key (hour_start,kind)
);
alter table public.aegis_hourly_events enable row level security;
revoke all on public.aegis_hourly_events from public, anon, authenticated;
grant select, insert, update, delete on public.aegis_hourly_events to service_role;
create or replace function public.aegis_record_event(p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind is null or p_kind not in ('ai_agent','page_rate','media_rate') then raise exception 'Invalid event'; end if;
  insert into public.aegis_hourly_events(hour_start,kind,hits)
  values (date_trunc('hour',now()),p_kind,1)
  on conflict(hour_start,kind) do update set hits=public.aegis_hourly_events.hits+1;
end; $$;
revoke all on function public.aegis_record_event(text) from public,anon,authenticated;
grant execute on function public.aegis_record_event(text) to service_role;
create or replace function public.aegis_admin_overview()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_nullverse_void_architect_aal2(auth.uid()),false) then
    raise exception 'Active Void Architect MFA required' using errcode='42501';
  end if;
  select jsonb_build_object(
    'events',coalesce((select jsonb_object_agg(kind,total) from (select kind,sum(hits) total from public.aegis_hourly_events where hour_start >= now()-interval '7 days' group by kind) q),'{}'::jsonb),
    'last_event',(select max(hour_start) from public.aegis_hourly_events),
    'buckets',coalesce((select jsonb_agg(jsonb_build_object('name',id,'public',public) order by id) from storage.buckets),'[]'::jsonb)
  ) into result;
  return result;
end; $$;
revoke all on function public.aegis_admin_overview() from public,anon,authenticated;
grant execute on function public.aegis_admin_overview() to authenticated;
commit;
