begin;
set local lock_timeout='4s';
set local statement_timeout='45s';
set local search_path=pg_catalog;
do $pre$
declare x record; begin
 if current_user <> 'postgres' then raise exception 'Use the postgres owner'; end if;
 if to_regnamespace('nv_content_restore_26') is not null then raise exception 'Already applied or backup schema exists'; end if;
 for x in select * from (values
 ('get_public_creator_gallery_item_layout','68b19a80ffa3c03f27b7f0c803a98286'),
 ('nv_can_access_creator_as','81b73469e2c94acc515e6872d538017c'),
 ('nv_content_allowed_for_viewer_as','4ac0209188085d224c2a549e48b124d7'),
 ('nv_creator_connections','662af62484ba4e64881ee4831cb1a3a1'),
 ('nv_creator_directory','6be55c8d9b07b8a6fad07929a470eb8b'),
 ('nv_discover_creators','9bacc098c13068b2adb479d995514229'),
 ('nv_following_activity','f3350fb2723052f0de40ee18b29d0a7f'),
 ('nv_gallery_feed','5c0edb532895cfb0fd0ad4f8a8ef6674'),
 ('nv_home_feed','68a63ef68a32098274e259b0b421b830'),
 ('nv_profile_shell','d30f610a5e8862bc0af62a4ab7419b7d')
 ) v(fn,expected) loop
 if (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname=x.fn)<>1 or
 not exists(select from pg_proc where pronamespace='public'::regnamespace and proname=x.fn and prosecdef and
 md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')))=x.expected)
 then raise exception 'Definition differs from audited copy: %. Stop and review.',x.fn; end if;
 end loop;
 if exists(select from pg_class where relnamespace='public'::regnamespace and relname in
 ('worlds','creator_gallery_folders','creator_gallery_item_layouts','creator_proof_gallery','literature_chapters','comic_chapters','comic_pages','world_sections','nv_content_activity') and not relrowsecurity)
 then raise exception 'Missing required RLS'; end if;
 if (select count(*) from pg_policies where schemaname='public' and permissive='RESTRICTIVE' and policyname in ('aegis12_world_section_read_guard','aegis12_comic_chapter_read_guard','aegis12_comic_page_read_guard'))<>3 then raise exception 'Expected AEGIS chapter and section policies missing'; end if;
 if exists(select from public.worlds where lower(coalesce(content_rating,'')) not in ('general','teen','all_ages','mature','adult','18+','18_plus'))
 or exists(select from public.creator_proof_gallery where lower(coalesce(age_rating,'')) not in ('general','teen','all_ages','mature','adult','18+','18_plus'))
 then raise exception 'Unmapped or missing ratings. Review before applying.';end if;
end $pre$;

create schema nv_content_restore_26;
revoke all on schema nv_content_restore_26 from public,anon,authenticated;
create table nv_content_restore_26.saved(def text);
revoke all on nv_content_restore_26.saved from public,anon,authenticated;
insert into nv_content_restore_26.saved select pg_get_functiondef(oid) from pg_proc
where pronamespace='public'::regnamespace and proname in ('get_public_creator_gallery_item_layout','nv_can_access_creator_as','nv_content_allowed_for_viewer_as','nv_creator_connections','nv_creator_directory','nv_discover_creators','nv_following_activity','nv_gallery_feed','nv_home_feed','nv_profile_shell');
insert into nv_content_restore_26.saved select format('create or replace view public.%I as %s',relname,pg_get_viewdef(oid))
 from pg_class where relnamespace='public'::regnamespace and relname in ('public_creator_gallery_items','public_creator_gallery_item_layouts') and relkind='v';
create schema nv_access_26;
revoke all on schema nv_access_26 from public,anon,authenticated;
grant usage on schema nv_access_26 to anon,authenticated;
create function nv_access_26.staff() returns boolean language sql stable security definer set search_path='' as $$
select coalesce(public.is_nullverse_staff_aal2(auth.uid()),false) $$;
create function nv_access_26.creator(who uuid) returns boolean language sql stable security definer set search_path='' as $$
select exists(select from public.nv_creator_cards c where c.id=who and c.account_status='active') $$;
create function nv_access_26.rating(r text,w jsonb,c text) returns boolean language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); a text; mode text;
begin
 if r is null or lower(r) not in ('general','teen','all_ages','mature','adult','18+','18_plus') then return false; end if;
 if u is not null then
 select age_role,lower(content_experience) into a,mode from public.profiles where id=u and account_status='active';
 if not found then return false; end if;
 end if;
 if lower(r) in ('mature','adult','18+','18_plus') and a is distinct from 'adult' then return false; end if;
 if mode in ('safe','strict') and coalesce(c,'none')<>'none' then return false; end if;
 return public.nv_content_allowed_for_viewer_as(u,r,coalesce(w,'[]'),coalesce(c,'none')) is true;
end $$;
create function nv_access_26.folder(fid uuid,who uuid) returns boolean language plpgsql stable security definer set search_path='' as $$
declare seen uuid[]:='{}'; f record;
begin
 while fid is not null loop
 if fid=any(seen) or cardinality(seen)>=64 then return false; end if;
 seen:=array_append(seen,fid);
 select * into f from public.creator_gallery_folders where id=fid and owner_id=who;
 if not found or f.visibility is distinct from 'public' or not nv_access_26.rating(f.age_rating,to_jsonb(f.content_warnings),f.censor_mode) then return false; end if;
 fid:=f.parent_id;
 end loop; return true;
end $$;
create function nv_access_26.art(gid uuid,layout_only boolean default false) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.creator_proof_gallery g where g.id=gid
 and g.visibility='public' and g.moderation_status in ('visible','approved')
 and (not layout_only or g.showcase_locked is false)
 and (g.aegis_account_only is false or auth.uid() is not null)
 and nv_access_26.creator(g.owner_id) and nv_access_26.folder(g.folder_id,g.owner_id)
 and nv_access_26.rating(g.age_rating,to_jsonb(g.content_warnings),g.censor_mode)) $$;
create function nv_access_26.work(wid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.worlds w where w.id=wid and w.visibility='published'
 and w.moderation_status in ('visible','approved') and nv_access_26.creator(w.owner_id)
 and nv_access_26.rating(w.content_rating,to_jsonb(w.content_warnings),'none')) $$;
revoke all on all functions in schema nv_access_26 from public,anon,authenticated;
grant execute on all functions in schema nv_access_26 to anon,authenticated;
-- Public cards expose an explicit allowlist. Preserve view column types and order.
create or replace view public.public_creator_gallery_item_layouts with(security_invoker=true) as
select l.gallery_item_id,l.owner_id,l.published_layout_json,l.published_at,l.updated_at
from public.creator_gallery_item_layouts l join public.creator_proof_gallery g on g.id=l.gallery_item_id and g.owner_id=l.owner_id
where l.is_public is true and l.published_at is not null and l.published_layout_json is not null and nv_access_26.art(g.id,true);
-- Separate read-only projections. Raw gallery data is owner/MFA only.
create view public.nv_safe_gallery_cards with(security_barrier=true) as
select g.id,g.owner_id,g.image_url,g.title,g.description,g.proof_type,g.related_world_id,g.related_image_credit_id,g.visibility,g.created_at,g.updated_at,g.image_placement,g.moderation_status,g.folder_id,g.age_rating,g.censor_mode,g.content_warnings,g.sort_order,g.showcase_locked,g.aegis_account_only,
 to_jsonb(g)->>'image_credit_type' as image_credit_type,to_jsonb(g)->>'image_credit_name' as image_credit_name,
 to_jsonb(g)->>'image_credit_url' as image_credit_url,to_jsonb(g)->>'image_credit_note' as image_credit_note,
 to_jsonb(g)->>'image_credit_nullverse_username' as image_credit_nullverse_username
from public.creator_proof_gallery g where nv_access_26.art(g.id);
revoke all on public.nv_safe_gallery_cards from public,anon,authenticated;
grant select on public.nv_safe_gallery_cards to anon,authenticated;

do $v$ declare cols text; begin
 select string_agg(case when attname in ('moderation_reason','moderated_by','moderated_at')
 then format('null::%s as %I',format_type(atttypid,atttypmod),attname)
 when attname in ('id','owner_id','image_url','title','description','proof_type','related_world_id','related_image_credit_id','visibility','created_at','updated_at','image_placement','moderation_status','folder_id','age_rating','censor_mode','content_warnings','sort_order','showcase_locked')
 then format('g.%I',attname) else null end,', ' order by attnum)
 into cols from pg_attribute where attrelid='public.public_creator_gallery_items'::regclass and attnum>0 and not attisdropped;
 execute format('create or replace view public.public_creator_gallery_items with(security_invoker=true) as select %s from public.nv_safe_gallery_cards g',cols);
end $v$;
create policy nv_guard26_creator_proof_gallery on public.creator_proof_gallery as restrictive for select to anon,authenticated using (owner_id=auth.uid() or nv_access_26.staff());
create policy nv_guard26_creator_gallery_item_layouts on public.creator_gallery_item_layouts as restrictive for select to anon,authenticated using (owner_id=auth.uid() or nv_access_26.staff());
create policy nv_guard26_creator_gallery_folders on public.creator_gallery_folders as restrictive for select to anon,authenticated using (owner_id=auth.uid() or nv_access_26.staff() or (nv_access_26.creator(owner_id) and nv_access_26.folder(id,owner_id)));
create policy nv_guard26_worlds on public.worlds as restrictive for select to anon,authenticated using (owner_id=auth.uid() or nv_access_26.staff() or nv_access_26.work(id));
create policy nv_guard26_literature_chapters on public.literature_chapters as restrictive for select to anon,authenticated using (nv_access_26.staff() or exists(select from public.worlds w where w.id=literature_id and (w.owner_id=auth.uid() or (literature_chapters.visibility='published' and nv_access_26.work(w.id)))));
create policy nv_guard26_nv_content_activity on public.nv_content_activity as restrictive for select to anon,authenticated using (nv_access_26.staff() or (actor_id=auth.uid() and owner_id=auth.uid()));
CREATE OR REPLACE FUNCTION public.get_public_creator_gallery_item_layout(target_gallery_item_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    select layouts.published_layout_json::jsonb
    from public.creator_gallery_item_layouts as layouts
    inner join public.creator_proof_gallery as gallery_item
        on gallery_item.id = layouts.gallery_item_id
    inner join public.profiles as creator
        on creator.id = gallery_item.owner_id
    where layouts.gallery_item_id = target_gallery_item_id
      and layouts.owner_id=gallery_item.owner_id and nv_access_26.art(gallery_item.id,true) and layouts.is_public is true
      and layouts.published_at is not null
      and layouts.published_layout_json is not null
      and lower(coalesce(gallery_item.visibility, 'private')) = 'public'
      and lower(coalesce(gallery_item.moderation_status, 'approved')) = 'approved'
      and coalesce(gallery_item.showcase_locked, false) is false
      and lower(coalesce(creator.account_status, 'active')) not in ('banned', 'suspended')
    limit 1;
$function$;
CREATE OR REPLACE FUNCTION public.nv_can_access_creator_as(p_viewer_id uuid, p_target_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_visibility text;
    v_status text;
begin
 if coalesce(auth.jwt()->>'role','') <> 'service_role' and p_viewer_id is distinct from auth.uid() then return false; end if;
    if p_target_id is null then return false; end if;
    if p_viewer_id = p_target_id then return true; end if;

    select lower(coalesce(profile_visibility, 'public')),
           lower(coalesce(account_status, 'active'))
      into v_visibility, v_status
      from public.profiles
     where id = p_target_id;

    if not found then return false; end if;
    if public.nv_is_staff(p_viewer_id) then return true; end if;
    if public.nv_users_blocked(p_viewer_id, p_target_id) then return false; end if;
    if v_status <> 'active' then return false; end if;
    if v_visibility = 'public' then return true; end if;
    if p_viewer_id is null then return false; end if;

    return exists (
        select 1
        from public.follows f
        where f.follower_id = p_viewer_id
          and f.following_id = p_target_id
    );
end;
$function$;
CREATE OR REPLACE FUNCTION public.nv_content_allowed_for_viewer_as(p_viewer_id uuid, p_rating text, p_warnings jsonb, p_censor_mode text DEFAULT 'none'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_experience text := 'balanced';
    v_age_role text := 'unknown';
    v_blocked jsonb := '[]'::jsonb;
    v_rating text := lower(coalesce(p_rating, 'general'));
    v_censor text := lower(coalesce(p_censor_mode, 'none'));
    v_has_warnings boolean := false;
    v_has_blocked_warning boolean := false;
begin
 if coalesce(auth.jwt()->>'role','') <> 'service_role' and p_viewer_id is distinct from auth.uid() then return false; end if;
    if p_viewer_id is not null then
        select lower(coalesce(content_experience, 'balanced')),
               lower(coalesce(age_role, 'unknown')),
               coalesce(to_jsonb(blocked_content_warnings), '[]'::jsonb)
          into v_experience, v_age_role, v_blocked
          from public.profiles
         where id = p_viewer_id;
    end if;

    select exists(select 1 from public.nv_jsonb_tokens(coalesce(p_warnings, '[]'::jsonb)))
      into v_has_warnings;

    select exists (
        select 1
        from public.nv_jsonb_tokens(coalesce(p_warnings, '[]'::jsonb)) w
        join public.nv_jsonb_tokens(coalesce(v_blocked, '[]'::jsonb)) b on b.token = w.token
    ) into v_has_blocked_warning;

    if v_has_blocked_warning then return false; end if;
    if v_rating in ('mature', 'adult', '18+', '18_plus') and v_age_role is distinct from 'adult' then return false; end if;

    if v_experience in ('safe', 'strict')
       and (v_has_warnings or v_rating in ('mature', 'adult', '18+', '18_plus') or v_censor in ('blur', 'hide')) then
        return false;
    end if;

    return true;
end;
$function$;
CREATE OR REPLACE FUNCTION public.nv_creator_connections(p_profile_id uuid, p_kind text DEFAULT 'followers'::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text, bio text, creator_type text, profile_visibility text, relationship_state text, follows_you boolean, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
    if not nv_access_26.creator(p_profile_id) or not public.nv_can_access_creator_as(auth.uid(), p_profile_id) then
        return;
    end if;

    return query
    with connection_profiles as (
        select p.*
        from public.follows f
        join public.profiles p
          on p.id = case
              when lower(coalesce(p_kind, 'followers')) = 'following' then f.following_id
              else f.follower_id
          end
        where nv_access_26.creator(p.id) and case
            when lower(coalesce(p_kind, 'followers')) = 'following' then f.follower_id = p_profile_id
            else f.following_id = p_profile_id
        end
          and lower(coalesce(p.account_status, 'active')) = 'active'
          and not public.nv_users_blocked(auth.uid(), p.id)
          and (
              nullif(trim(coalesce(p_search, '')), '') is null
              or p.username ilike '%' || trim(p_search) || '%'
              or p.display_name ilike '%' || trim(p_search) || '%'
          )
    )
    select
        cp.id,
        cp.username,
        cp.display_name,
        cp.avatar_url,
        cp.bio,
        cp.creator_type,
        coalesce(cp.profile_visibility, 'public'),
        case
            when auth.uid() is null then 'signed_out'
            when auth.uid() = cp.id then 'self'
            when exists (select 1 from public.follows x where x.follower_id = auth.uid() and x.following_id = cp.id) then 'following'
            when exists (select 1 from public.follow_requests r where r.requester_id = auth.uid() and r.target_id = cp.id) then 'requested'
            else 'none'
        end,
        case when auth.uid() is null then false else exists (
            select 1 from public.follows x where x.follower_id = cp.id and x.following_id = auth.uid()
        ) end,
        count(*) over()
    from connection_profiles cp
    order by lower(coalesce(cp.display_name, cp.username, ''))
    limit greatest(1, least(coalesce(p_limit, 30), 100))
    offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
CREATE OR REPLACE FUNCTION public.nv_creator_directory(p_search text DEFAULT NULL::text, p_creator_type text DEFAULT NULL::text, p_mode text DEFAULT 'for_you'::text, p_privacy text DEFAULT 'all'::text, p_require_gallery boolean DEFAULT false, p_require_content boolean DEFAULT false, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text, banner_url text, bio text, creator_type text, profile_status text, profile_visibility text, relationship_state text, follows_you boolean, follower_count bigint, content_count bigint, gallery_count bigint, created_at timestamp with time zone, discovery_score numeric)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
    with candidates as (
        select
            p.*,
            (select count(*) from public.follows f where f.following_id = p.id) as followers_n,
            case when public.nv_can_access_creator_as(auth.uid(), p.id) then
                (select count(*) from public.worlds w
                  where nv_access_26.work(w.id) and w.owner_id = p.id
                    and w.visibility = 'published'
                    and lower(coalesce(w.moderation_status, 'visible')) in ('visible', 'approved')
                    and public.nv_content_allowed_for_viewer_as(auth.uid(), coalesce(w.content_rating, 'general'), to_jsonb(w.content_warnings), 'none'))
            else 0 end as content_n,
            case when public.nv_can_access_creator_as(auth.uid(), p.id) then
                (select count(*) from public.creator_proof_gallery g
                  where nv_access_26.art(g.id) and g.owner_id = p.id
                    and g.visibility = 'public'
                    and lower(coalesce(g.moderation_status, 'visible')) in ('visible', 'approved')
                    and public.nv_content_allowed_for_viewer_as(auth.uid(), coalesce(g.age_rating, 'all_ages'), to_jsonb(g.content_warnings), coalesce(g.censor_mode, 'none'))) 
            else 0 end as gallery_n,
            exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.following_id = p.id) as viewer_follows,
            exists (select 1 from public.follows f where f.follower_id = p.id and f.following_id = auth.uid()) as follows_viewer
        from public.profiles p
        where nv_access_26.creator(p.id) and p.discoverable is true and p.discoverable is not false
          and p.username is not null
          and lower(coalesce(p.account_status, 'active')) = 'active'
          and (auth.uid() is null or p.id <> auth.uid())
          and not public.nv_users_blocked(auth.uid(), p.id)
          and (
              nullif(trim(coalesce(p_search, '')), '') is null
              or p.username ilike '%' || trim(p_search) || '%'
              or p.display_name ilike '%' || trim(p_search) || '%'
              or p.bio ilike '%' || trim(p_search) || '%'
              or p.creator_type ilike '%' || trim(p_search) || '%'
              or p.profile_status ilike '%' || trim(p_search) || '%'
          )
          and (
              nullif(trim(coalesce(p_creator_type, '')), '') is null
              or lower(p.creator_type) = lower(trim(p_creator_type))
          )
          and (
              lower(coalesce(p_privacy, 'all')) = 'all'
              or lower(coalesce(p.profile_visibility, 'public')) = lower(p_privacy)
          )
          and (
              lower(coalesce(p_mode, 'for_you')) <> 'following'
              or exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.following_id = p.id)
          )
    ), scored as (
        select c.*,
            (
                c.followers_n * 2
                + c.content_n * 4
                + c.gallery_n * 3
                + case when c.follows_viewer then 8 else 0 end
                + extract(epoch from (now() - c.created_at)) / -86400.0
                + random() * 4
            )::numeric as score
        from candidates c
        where (not coalesce(p_require_gallery, false) or c.gallery_n > 0)
          and (not coalesce(p_require_content, false) or c.content_n > 0)
    )
    select
        s.id,
        s.username,
        s.display_name,
        s.avatar_url,
        s.banner_url,
        s.bio,
        s.creator_type,
        s.profile_status,
        coalesce(s.profile_visibility, 'public'),
        case
            when auth.uid() is null then 'signed_out'
            when s.viewer_follows then 'following'
            when exists (select 1 from public.follow_requests r where r.requester_id = auth.uid() and r.target_id = s.id) then 'requested'
            else 'none'
        end,
        s.follows_viewer,
        s.followers_n,
        s.content_n,
        s.gallery_n,
        s.created_at,
        s.score
    from scored s
    order by
        case when lower(coalesce(p_mode, 'for_you')) = 'newest' then s.created_at end desc nulls last,
        case when lower(coalesce(p_mode, 'for_you')) in ('trending', 'for_you', 'following') then s.score end desc nulls last,
        lower(coalesce(s.display_name, s.username, ''))
    limit greatest(1, least(coalesce(p_limit, 24), 100))
    offset greatest(coalesce(p_offset, 0), 0);
$function$;
CREATE OR REPLACE FUNCTION public.nv_discover_creators(p_limit integer DEFAULT 10)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text, banner_url text, bio text, role text, content_count bigint, gallery_count bigint, follower_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.banner_url,
    p.bio,
    p.role,
    (
        select count(*) from public.worlds w
        where nv_access_26.work(w.id) and w.owner_id = p.id
          and w.visibility = 'published'
          and coalesce(w.moderation_status, 'visible') = 'visible'
    )::bigint as content_count,
    (
        select count(*) from public.creator_proof_gallery g
        where nv_access_26.art(g.id) and g.owner_id = p.id
          and g.visibility = 'public'
          and lower(coalesce(g.moderation_status, 'approved')) in ('approved', 'visible')
    )::bigint as gallery_count,
    (
        select count(*) from public.follows f where f.following_id = p.id
    )::bigint as follower_count
from public.profiles p
where nv_access_26.creator(p.id) and p.discoverable is true and p.id <> auth.uid()
  and p.username is not null
  and coalesce(p.account_status, 'active') = 'active'
  and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid())
  )
order by
    ((select count(*) from public.follows f where f.following_id = p.id) * 2
     + (select count(*) from public.worlds w where nv_access_26.work(w.id) and w.owner_id = p.id and w.visibility = 'published')
     + (select count(*) from public.creator_proof_gallery g where nv_access_26.art(g.id) and g.owner_id = p.id and g.visibility = 'public')) desc,
    p.created_at desc
limit greatest(1, least(coalesce(p_limit, 10), 30));
$function$;
CREATE OR REPLACE FUNCTION public.nv_following_activity(p_limit integer DEFAULT 8)
 RETURNS TABLE(id bigint, actor_id uuid, owner_id uuid, content_type text, content_id uuid, parent_content_id uuid, activity_type text, title text, image_url text, link text, message text, created_at timestamp with time zone, username text, display_name text, avatar_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select
    a.id,
    a.actor_id,
    a.owner_id,
    a.content_type,
    a.content_id,
    a.parent_content_id,
    a.activity_type,
    a.title,
    a.image_url,
    a.link,
    a.message,
    a.created_at,
    p.username,
    p.display_name,
    p.avatar_url
from public.nv_content_activity a
join public.profiles p on p.id = a.actor_id
where nv_access_26.creator(a.actor_id) and (
 (a.content_type in ('world','literature','comic') and exists(select from public.worlds w where w.id=a.content_id and w.owner_id=a.owner_id and nv_access_26.work(w.id)))
 or (a.content_type in ('gallery','gallery_item') and exists(select from public.creator_proof_gallery g where g.id=a.content_id and g.owner_id=a.owner_id and nv_access_26.art(g.id,true))))
 and a.visibility = 'published'
  and a.moderation_status = 'visible'
  and exists (
      select 1 from public.follows f
      where f.follower_id = auth.uid()
        and f.following_id = a.actor_id
  )
  and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = a.actor_id)
         or (b.blocker_id = a.actor_id and b.blocked_id = auth.uid())
  )
order by a.created_at desc
limit greatest(1, least(coalesce(p_limit, 8), 30));
$function$;
CREATE OR REPLACE FUNCTION public.nv_gallery_feed(p_mode text DEFAULT 'trending'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text, p_age_rating text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, owner_id uuid, image_url text, title text, description text, proof_type text, visibility text, moderation_status text, age_rating text, censor_mode text, content_warnings text[], showcase_locked boolean, created_at timestamp with time zone, updated_at timestamp with time zone, username text, display_name text, avatar_url text, banner_url text, like_count bigint, trend_score numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with like_totals as (
    select
        gl.gallery_item_id,
        count(*)::bigint as total_likes,
        count(*) filter (where gl.created_at >= now() - interval '30 days')::bigint as recent_likes
    from public.creator_gallery_likes gl
    group by gl.gallery_item_id
), candidates as (
    select
        g.*,
        p.username,
        p.display_name,
        p.avatar_url,
        p.banner_url,
        coalesce(lt.total_likes, 0)::bigint as like_count,
        (
            coalesce(lt.total_likes, 0)
            + coalesce(lt.recent_likes, 0) * 3
            + greatest(0, 30 - extract(epoch from (now() - coalesce(g.updated_at, g.created_at))) / 86400)
        )::numeric as trend_score
    from public.creator_proof_gallery g
    join public.profiles p on p.id = g.owner_id
    left join like_totals lt on lt.gallery_item_id = g.id
    where nv_access_26.art(g.id) and g.visibility = 'public'
      and lower(coalesce(g.moderation_status, 'approved')) in ('approved', 'visible')
      and coalesce(p.account_status, 'active') = 'active'
      and public.nv_can_access_creator(g.owner_id)
      and (p_age_rating is null or p_age_rating = '' or g.age_rating = p_age_rating)
      and (
          p_search is null or btrim(p_search) = ''
          or g.title ilike '%' || p_search || '%'
          or g.description ilike '%' || p_search || '%'
          or p.username ilike '%' || p_search || '%'
          or p.display_name ilike '%' || p_search || '%'
      )
      and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = auth.uid() and b.blocked_id = g.owner_id)
             or (b.blocker_id = g.owner_id and b.blocked_id = auth.uid())
      )
)
select
    c.id,
    c.owner_id,
    c.image_url,
    c.title,
    c.description,
    c.proof_type,
    c.visibility,
    c.moderation_status,
    c.age_rating,
    c.censor_mode,
    c.content_warnings,
    c.showcase_locked,
    c.created_at,
    c.updated_at,
    c.username,
    c.display_name,
    c.avatar_url,
    c.banner_url,
    c.like_count,
    c.trend_score
from candidates c
order by
    case when lower(coalesce(p_mode, 'trending')) = 'newest' then extract(epoch from c.created_at) end desc nulls last,
    case when lower(coalesce(p_mode, 'trending')) = 'popular' then c.like_count end desc nulls last,
    case when lower(coalesce(p_mode, 'trending')) = 'trending' then c.trend_score end desc nulls last,
    c.updated_at desc
limit greatest(1, least(coalesce(p_limit, 20), 60))
offset greatest(coalesce(p_offset, 0), 0);
$function$;
CREATE OR REPLACE FUNCTION public.nv_home_feed(p_mode text DEFAULT 'for_you'::text, p_limit integer DEFAULT 12, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, owner_id uuid, title text, summary text, genres text, themes text, visibility text, featured boolean, created_at timestamp with time zone, updated_at timestamp with time zone, cover_image_url text, theme_overview_card_image_url text, content_type text, content_rating text, content_warnings text[], moderation_status text, overview_card_credit_type text, overview_card_credit_name text, overview_card_credit_url text, overview_card_credit_note text, overview_card_credit_nullverse_username text, username text, display_name text, avatar_url text, like_count bigint, trend_score numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with like_totals as (
    select
        wl.world_id,
        count(*)::bigint as total_likes,
        count(*) filter (where wl.created_at >= now() - interval '30 days')::bigint as recent_likes
    from public.world_likes wl
    group by wl.world_id
), candidates as (
    select
        w.*,
        p.username,
        p.display_name,
        p.avatar_url,
        coalesce(lt.total_likes, 0)::bigint as like_count,
        (
            coalesce(lt.total_likes, 0)
            + coalesce(lt.recent_likes, 0) * 3
            + greatest(0, 30 - extract(epoch from (now() - coalesce(w.updated_at, w.created_at))) / 86400)
            + case when w.featured then 20 else 0 end
        )::numeric as trend_score,
        exists (
            select 1 from public.follows f
            where f.follower_id = auth.uid()
              and f.following_id = w.owner_id
        ) as is_following
    from public.worlds w
    join public.profiles p on p.id = w.owner_id
    left join like_totals lt on lt.world_id = w.id
    where nv_access_26.work(w.id) and w.visibility = 'published'
      and coalesce(w.moderation_status, 'visible') = 'visible'
      and coalesce(p.account_status, 'active') = 'active'
      and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = auth.uid() and b.blocked_id = w.owner_id)
             or (b.blocker_id = w.owner_id and b.blocked_id = auth.uid())
      )
      and (lower(coalesce(p_mode, 'for_you')) <> 'following' or exists (
          select 1 from public.follows f
          where f.follower_id = auth.uid()
            and f.following_id = w.owner_id
      ))
)
select
    c.id,
    c.owner_id,
    c.title,
    c.summary,
    c.genres,
    c.themes,
    c.visibility,
    c.featured,
    c.created_at,
    c.updated_at,
    c.cover_image_url,
    c.theme_overview_card_image_url,
    coalesce(c.content_type, 'world'),
    coalesce(c.content_rating, 'general'),
    coalesce(c.content_warnings, '{}'::text[]),
    coalesce(c.moderation_status, 'visible'),
    c.overview_card_credit_type,
    c.overview_card_credit_name,
    c.overview_card_credit_url,
    c.overview_card_credit_note,
    c.overview_card_credit_nullverse_username,
    c.username,
    c.display_name,
    c.avatar_url,
    c.like_count,
    c.trend_score
from candidates c
order by
    case when lower(coalesce(p_mode, 'for_you')) = 'newest' then extract(epoch from c.created_at) end desc nulls last,
    case when lower(coalesce(p_mode, 'for_you')) = 'updated' then extract(epoch from c.updated_at) end desc nulls last,
    case when lower(coalesce(p_mode, 'for_you')) = 'popular' then c.like_count end desc nulls last,
    case when lower(coalesce(p_mode, 'for_you')) = 'following' then extract(epoch from c.updated_at) end desc nulls last,
    case when lower(coalesce(p_mode, 'for_you')) = 'for_you' then (case when c.is_following then 100 else 0 end) + c.trend_score end desc nulls last,
    case when lower(coalesce(p_mode, 'for_you')) = 'trending' then c.trend_score end desc nulls last,
    c.updated_at desc
limit greatest(1, least(coalesce(p_limit, 12), 50))
offset greatest(coalesce(p_offset, 0), 0);
$function$;
CREATE OR REPLACE FUNCTION public.nv_profile_shell(p_username text)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text, banner_url text, bio text, creator_type text, profile_status text, role text, role_name text, account_status text, profile_visibility text, discoverable boolean, can_access boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    select p.id, p.username, p.display_name, p.avatar_url, p.banner_url,
           p.bio, p.creator_type, p.profile_status, p.role, p.role_name,
           p.account_status, coalesce(p.profile_visibility, 'public'),
           coalesce(p.discoverable, true),
           public.nv_can_access_creator_as(auth.uid(), p.id)
    from public.profiles p
    where nv_access_26.creator(p.id) and lower(p.username) = lower(trim(coalesce(p_username, '')))
      and (
          lower(coalesce(p.account_status, 'active')) = 'active'
          or p.id = auth.uid()
          or public.nv_is_staff(auth.uid())
      )
    limit 1;
$function$;
notify pgrst,'reload schema';
commit;
