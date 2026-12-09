-- Read-only. Inspect before enabling any global PostgREST hook.
select jsonb_build_object(
 'existing_pre_request_settings',coalesce((select jsonb_agg(jsonb_build_object('database',s.setdatabase,'setting',v)) from pg_db_role_setting s cross join lateral unnest(s.setconfig) v where (s.setrole=0 or s.setrole='authenticator'::regrole) and v like 'pgrst.db_pre_request=%'),'[]'::jsonb),
 'graphql_functions',coalesce((select jsonb_agg(jsonb_build_object('function',p.oid::regprocedure::text,'anon_execute',has_function_privilege('anon',p.oid,'EXECUTE'),'authenticated_execute',has_function_privilege('authenticated',p.oid,'EXECUTE'))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='graphql_public'),'[]'::jsonb),
 'header_reading_functions',coalesce((select jsonb_agg(p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')) and p.prosrc ilike '%request.headers%'),'[]'::jsonb)
) as api_preflight;
