-- Classification creates a note version without changing any indexed text.
-- Keep the current embeddings searchable without a second paid indexing run.
create function public.retain_note_embeddings() returns trigger
language plpgsql set search_path = public as $$
begin
  update chunks set v=new.v where owner=new.owner and id=new.id and v=old.v;
  return null;
end $$;
revoke all on function public.retain_note_embeddings from public, anon, authenticated;
create trigger retain_note_embeddings after update of v on public.documents
for each row when (old.v <> new.v and old.permitted and new.permitted and old.content = new.content)
execute function public.retain_note_embeddings();
