begin;

-- Protect internal activity-writing function.
revoke execute on function public.nv_insert_activity(
    uuid, uuid, text, uuid, uuid,
    text, text, text, text, text, jsonb
) from public, anon, authenticated;

grant execute on function public.nv_insert_activity(
    uuid, uuid, text, uuid, uuid,
    text, text, text, text, text, jsonb
) to service_role;

-- Enforce gallery privacy at the database level.
create policy aegis12_gallery_privacy_guard
on public.creator_proof_gallery
as restrictive
for select to anon, authenticated
using (
    owner_id = auth.uid()
    or (
        auth.uid() is not null
        and public.is_nullverse_staff()
    )
    or (
        visibility = 'public'
        and lower(coalesce(
            moderation_status, 'approved'
        )) in ('approved', 'visible')
        and public.nv_can_access_creator(owner_id)
    )
);

-- Preserve the existing feed while adding privacy enforcement.
do $patch$
declare
    v_definition text;
    v_anchor text :=
        'and coalesce(p.account_status, ''active'') = ''active''';
begin
    select pg_get_functiondef(
        'public.nv_gallery_feed(text,integer,integer,text,text)'::regprocedure
    ) into v_definition;

    if strpos(v_definition, v_anchor) = 0 then
        raise exception 'Gallery feed definition changed. Patch stopped.';
    end if;

    if (
        length(v_definition)
        - length(replace(v_definition, v_anchor, ''))
    ) <> length(v_anchor) then
        raise exception 'Unexpected gallery feed definition.';
    end if;

    execute replace(
        v_definition,
        v_anchor,
        v_anchor || E'\n      and public.nv_can_access_creator(g.owner_id)'
    );
end;
$patch$;

-- Confirm browser roles cannot execute the activity writer.
do $verify$
begin
    if has_function_privilege(
        'anon',
        'public.nv_insert_activity(uuid,uuid,text,uuid,uuid,text,text,text,text,text,jsonb)',
        'EXECUTE'
    ) or has_function_privilege(
        'authenticated',
        'public.nv_insert_activity(uuid,uuid,text,uuid,uuid,text,text,text,text,text,jsonb)',
        'EXECUTE'
    ) then
        raise exception 'Activity writer remains exposed.';
    end if;
end;
$verify$;

commit;
