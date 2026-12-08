begin;

create policy aegis12_world_read_guard
on public.worlds
as restrictive
for select to anon, authenticated
using (
    owner_id = auth.uid()
    or (auth.uid() is not null and public.is_nullverse_staff())
    or (
        visibility = 'published'
        and coalesce(moderation_status, 'visible') <> 'hidden'
    )
);

create policy aegis12_world_section_read_guard
on public.world_sections
as restrictive
for select to anon, authenticated
using (
    exists (
        select 1 from public.worlds w
        where w.id = world_sections.world_id
    )
);

create policy aegis12_comic_chapter_read_guard
on public.comic_chapters
as restrictive
for select to anon, authenticated
using (
    owner_id = auth.uid()
    or (auth.uid() is not null and public.is_nullverse_staff())
    or (
        visibility = 'published'
        and exists (
            select 1 from public.worlds w
            where w.id = comic_chapters.world_id
            and w.visibility = 'published'
            and coalesce(w.moderation_status, 'visible') <> 'hidden'
        )
    )
);

create policy aegis12_comic_page_read_guard
on public.comic_pages
as restrictive
for select to anon, authenticated
using (
    owner_id = auth.uid()
    or (auth.uid() is not null and public.is_nullverse_staff())
    or (
        visibility = 'published'
        and exists (
            select 1
            from public.comic_chapters c
            join public.worlds w on w.id = c.world_id
            where c.id = comic_pages.chapter_id
            and c.world_id = comic_pages.world_id
            and c.visibility = 'published'
            and w.visibility = 'published'
            and coalesce(w.moderation_status, 'visible') <> 'hidden'
        )
    )
);

commit;
