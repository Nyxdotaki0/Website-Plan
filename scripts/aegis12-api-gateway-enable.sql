-- Run ONLY after both hosts use the new REST client and live smoke tests pass.
-- __API_SECRET_SHA256__ is replaced locally with SHA-256 of the Worker secret.
begin;
do $$begin
 if exists(select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) v where (s.setrole=0 or s.setrole='authenticator'::regrole) and v like 'pgrst.db_pre_request=%') then
  raise exception 'Existing PostgREST hook: do not overwrite';
 end if;
 if '__API_SECRET_SHA256__' !~ '^[a-f0-9]{64}$' then raise exception 'Missing secret hash'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')) and p.prosrc ilike '%request.headers%') then raise exception 'Review existing header-reading RPCs before enabling'; end if;
end$$;
create schema aegis_api_private;
revoke all on schema aegis_api_private from public,anon,authenticated;
create table aegis_api_private.gateway_config (singleton boolean primary key check(singleton), secret_hash text not null check(secret_hash ~ '^[a-f0-9]{64}$'));
revoke all on table aegis_api_private.gateway_config from public,anon,authenticated;
insert into aegis_api_private.gateway_config values (true,'__API_SECRET_SHA256__');
create function aegis_api_private.require_gateway() returns void language plpgsql stable security definer set search_path='' as $$
declare
 caller text := current_setting('role',true);
 headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
 supplied text := headers->>'x-aegis-api-secret';
 expected text;
begin
 -- Trusted server maintenance and service-role Edge Functions keep direct REST access.
 if caller='service_role' then return; end if;
 -- Existing artwork Edge Function uses the actual viewer JWT for these two narrow checks.
 if caller='authenticated' and current_setting('request.method',true)='POST'
   and current_setting('request.path',true) in ('/rpc/get_my_beta_role','/rpc/aegis_artwork_review_access')
   and coalesce(headers->>'content-profile','public')='public' then return; end if;
 select secret_hash into expected from aegis_api_private.gateway_config where singleton;
 if caller in ('anon','authenticated') and supplied ~ '^[a-f0-9]{64}$' and encode(sha256(convert_to(supplied,'UTF8')),'hex')=expected then return; end if;
 raise sqlstate 'PT403' using message='Nullverse Data API requires Aegis gateway';
end$$;
revoke all on function aegis_api_private.require_gateway() from public,anon,authenticated;
grant usage on schema aegis_api_private to anon,authenticated,service_role;
grant execute on function aegis_api_private.require_gateway() to anon,authenticated,service_role;
alter role authenticator set pgrst.db_pre_request='aegis_api_private.require_gateway';
notify pgrst,'reload config';
commit;
