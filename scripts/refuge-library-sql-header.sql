-- =============================================================================
-- Refuge starter Scripture library: 95 WEB passages tagged by struggle.
--
-- Generated from supabase/seed/refuge_passages.json by
-- scripts/build-refuge-passages.py (verse text verbatim from the World English
-- Bible, public domain). Reviewed and approved by Jake 2026-12-18, so passages
-- are active and marked vetted.
--
-- Embeddings are not stored here. The `refuge` Edge Function fills in any
-- active passage without one (it holds the OpenRouter key); POST
-- {"warm": true} to it to do that right away.
--
-- Safe to re-run: passages match on book/chapter/verses and are updated.
-- To retire one: update scripture_passages set is_active = false where reference = '...';
-- =============================================================================

with src (book_order, chapter, verse_start, verse_end, reference, content) as (values
{ROWS}
)
insert into public.scripture_passages
  (book_order, chapter, verse_start, verse_end, reference, content, is_active, vetted_by, vetted_at)
select s.book_order, s.chapter, s.verse_start, s.verse_end, s.reference, s.content, true,
       (select id from public.profiles where role = 'admin' order by created_at limit 1), now()
from src s
on conflict (book_order, chapter, verse_start, verse_end) do update
  set reference = excluded.reference,
      -- new text needs a new embedding
      embedding = case when public.scripture_passages.content = excluded.content
                       then public.scripture_passages.embedding end,
      content = excluded.content,
      is_active = true,
      vetted_by = coalesce(public.scripture_passages.vetted_by, excluded.vetted_by),
      vetted_at = coalesce(public.scripture_passages.vetted_at, excluded.vetted_at);

with tags (reference, struggle_slug) as (values
{TAGS}
)
insert into public.passage_struggles (passage_id, struggle_slug)
select p.id, t.struggle_slug from tags t join public.scripture_passages p on p.reference = t.reference
on conflict do nothing;
