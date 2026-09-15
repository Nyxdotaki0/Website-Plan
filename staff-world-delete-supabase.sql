-- Nullverse: permanent staff deletion for world-backed creations.
-- Requires Phase C staff MFA helpers. The RPC is security-definer so the browser
-- never receives blanket DELETE privileges on other creators' worlds.

begin;

create or replace function public.staff_delete_world_permanently(
  p_world_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_owner_role text;
  v_owner_id uuid;
  v_title text;
  v_content_type text;
  v_reason text := trim(coalesce(p_reason, ''));
  v_action text;
  v_label text;
begin
  if v_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_nullverse_staff_aal2() then
    raise exception 'Staff MFA authorization required';
  end if;

  if p_world_id is null then
    raise exception 'Creation ID is required';
  end if;

  if length(v_reason) < 8 then
    raise exception 'A clear moderation reason of at least 8 characters is required';
  end if;

  select lower(coalesce(role_name, role, 'creator'))
    into v_actor_role
  from public.profiles
  where id = v_actor_id;

  select w.owner_id,
         coalesce(nullif(trim(w.title), ''), 'Untitled'),
         lower(coalesce(nullif(trim(w.content_type), ''), 'world'))
    into v_owner_id, v_title, v_content_type
  from public.worlds w
  where w.id = p_world_id
  for update;

  if not found then
    raise exception 'Creation not found';
  end if;

  if v_owner_id = v_actor_id then
    raise exception 'Use the creator deletion workflow for your own creation';
  end if;

  select lower(coalesce(role_name, role, 'creator'))
    into v_owner_role
  from public.profiles
  where id = v_owner_id;

  v_owner_role := coalesce(v_owner_role, 'creator');

  -- Match the existing Nullverse moderation hierarchy.
  if v_owner_role = 'void_architect' then
    raise exception 'Void Architect creations cannot be permanently deleted by another staff account';
  end if;

  if v_actor_role = 'moderator' and v_owner_role <> 'creator' then
    raise exception 'Moderators can only permanently delete creator-owned creations';
  end if;

  if v_actor_role not in ('moderator', 'void_architect') then
    raise exception 'Moderator or Void Architect role required';
  end if;

  v_label := case
    when v_content_type = 'literature' then 'literature'
    when v_content_type in ('comic', 'manga') then 'comic'
    else 'world'
  end;
  v_action := v_label || '_deleted_permanently';

  -- Preserve the staff decision before the content record disappears.
  insert into public.moderation_logs(target_user_id, moderator_id, action, reason, expires_at)
  values (v_owner_id, v_actor_id, v_action, left(v_reason, 2000), null);

  insert into public.security_audit_log(actor_user_id, event_type, target_user_id, metadata)
  values (
    v_actor_id,
    'staff_world_permanent_delete',
    v_owner_id,
    jsonb_build_object(
      'world_id', p_world_id,
      'title', v_title,
      'content_type', v_content_type,
      'owner_role', v_owner_role,
      'reason', left(v_reason, 2000)
    )
  );

  -- Remove known child content first. Every statement is conditional so this
  -- migration remains compatible with projects where an optional editor table
  -- has not been created yet.
  if to_regclass('public.world_addition_comments') is not null
     and to_regclass('public.world_additions') is not null then
    execute 'delete from public.world_addition_comments where addition_id in (select id from public.world_additions where world_id = $1)'
      using p_world_id;
  end if;

  if to_regclass('public.world_addition_likes') is not null
     and to_regclass('public.world_additions') is not null then
    execute 'delete from public.world_addition_likes where addition_id in (select id from public.world_additions where world_id = $1)'
      using p_world_id;
  end if;

  if to_regclass('public.comic_pages') is not null then
    execute 'delete from public.comic_pages where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.comic_chapters') is not null then
    execute 'delete from public.comic_chapters where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.literature_chapters') is not null then
    execute 'delete from public.literature_chapters where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.world_sections') is not null then
    execute 'delete from public.world_sections where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.world_comments') is not null then
    execute 'delete from public.world_comments where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.world_questions') is not null then
    execute 'delete from public.world_questions where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.world_likes') is not null then
    execute 'delete from public.world_likes where world_id = $1' using p_world_id;
  end if;

  if to_regclass('public.world_additions') is not null then
    execute 'delete from public.world_additions where world_id = $1' using p_world_id;
  end if;

  -- Keep case history and old notifications readable without retaining a live FK
  -- to a record that is about to be removed.
  if to_regclass('public.reports') is not null then
    begin
      execute 'update public.reports set world_id = null where world_id = $1' using p_world_id;
    exception when undefined_column or not_null_violation then
      null;
    end;
  end if;

  if to_regclass('public.notifications') is not null then
    begin
      execute 'update public.notifications set world_id = null where world_id = $1' using p_world_id;
    exception when undefined_column or not_null_violation then
      null;
    end;
  end if;

  delete from public.worlds where id = p_world_id;
  if not found then
    raise exception 'Creation could not be deleted';
  end if;

  -- Notify the creator without linking to a now-deleted world record.
  if to_regclass('public.notifications') is not null then
    begin
      insert into public.notifications(recipient_id, actor_id, type, message, link)
      values (
        v_owner_id,
        v_actor_id,
        'world_deleted',
        'Your ' || v_label || ' "' || v_title || '" was permanently removed by moderation. Reason: ' || left(v_reason, 1200),
        'dashboard.html'
      );
    exception when others then
      -- The deletion itself and its audit record are authoritative. A notification
      -- schema mismatch should not resurrect prohibited content.
      null;
    end;
  end if;

  return jsonb_build_object(
    'deleted', true,
    'world_id', p_world_id,
    'owner_id', v_owner_id,
    'title', v_title,
    'content_type', v_content_type,
    'action', v_action
  );
end;
$$;

revoke all on function public.staff_delete_world_permanently(uuid, text) from public, anon;
grant execute on function public.staff_delete_world_permanently(uuid, text) to authenticated;

commit;
