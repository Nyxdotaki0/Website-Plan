-- Emergency rollback: leaves configuration private for investigation, removes only our hook.
begin;
do $$begin
 if not exists(select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) v where s.setrole='authenticator'::regrole and s.setdatabase=0 and v='pgrst.db_pre_request=aegis_api_private.require_gateway') then raise exception 'Expected Aegis hook not installed; inspect configuration'; end if;
end$$;
alter role authenticator reset pgrst.db_pre_request;
notify pgrst,'reload config';
commit;
