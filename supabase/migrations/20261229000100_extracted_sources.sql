-- Derived text uses the private owner-scoped bucket and the same backup/delete paths.
update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'text/plain')
where id = 'attachments' and public = false
  and not ('text/plain' = any(allowed_mime_types));

-- NULL prevents vision calls until an administrator verifies the model's per-image
-- input token ceiling and confirms that image tokens use the ordinary input rate.
alter table public.prices add column vision_max_tokens integer
  check (vision_max_tokens between 1 and 1000000);

-- Intermediate OCR and long-document digests are private job data. Drop them
-- when processing is revoked or the underlying note is permanently deleted.
create function public.discard_source_progress() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'documents' then
    update jobs set payload=null,status='cancelled'
    where owner=old.owner and status in ('ready','running','failed')
      and ((kind in ('extract','notice') and payload->>'id'=old.id::text)
        or (kind='ai' and payload->'ids' ? old.id::text));
  else
    update jobs set payload=null,status='cancelled'
    where owner=new.owner and status in ('ready','running')
      and kind in ('extract','notice');
    update jobs set payload=payload-'pages'
    where owner=new.owner and status='failed' and kind='extract' and payload ? 'pages';
  end if;
  return null;
end $$;
revoke all on function public.discard_source_progress() from public, anon, authenticated;
create trigger discard_deleted_source after delete on public.documents
for each row execute function public.discard_source_progress();
create trigger discard_revoked_sources after update of body on public.vault
for each row when ((old.body->'epoch') is distinct from (new.body->'epoch'))
execute function public.discard_source_progress();
create trigger discard_excluded_source after update of permitted on public.documents
for each row when (old.permitted and not new.permitted)
execute function public.discard_source_progress();
