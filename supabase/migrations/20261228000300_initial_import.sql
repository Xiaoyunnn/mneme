-- Only the local administrator's deployment script needs this RPC.
-- A receipt survives edits, trash, restores and the loss of an HTTP response.
create table public.initial_imports (
  owner uuid primary key references public.vault(owner),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  notes integer not null,
  cards integer not null
);
alter table public.initial_imports enable row level security;
revoke all on public.initial_imports from public, anon, authenticated, service_role;

-- Null payload is a preflight. Never bind an account during import.
create function public.initial_import(
  o uuid, fingerprint text, snapshot jsonb, projection jsonb
) returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.vault%rowtype;
  receipt public.initial_imports%rowtype;
  note_count integer;
  card_count integer;
begin
  if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid fingerprint';
  end if;

  select * into target from public.vault where owner=o for update;
  if not found or not exists (
    select 1 from auth.users where id=o and email_confirmed_at is not null
    and raw_app_meta_data->>'provider'='google' and deleted_at is null
  ) then return 'owner_mismatch'; end if;

  select * into receipt from public.initial_imports where owner=o;
  if found then
    if receipt.fingerprint=fingerprint then return 'already_imported'; end if;
    return 'different_backup';
  end if;
  if target.rev<>0 or target.body is not null then return 'occupied'; end if;
  if snapshot is null then return 'ready'; end if;

  note_count := jsonb_array_length(snapshot->'notes');
  card_count := jsonb_array_length(snapshot->'cards');
  if note_count is null or note_count=0 or card_count is null
     or jsonb_array_length(projection) is distinct from note_count
     or not coalesce(snapshot @> '{"prefs":{"ai":false,"telegram":false,"delivery":false}}',false)
     or snapshot ? 'prompt' then
    raise exception 'Invalid initial import';
  end if;

  if not public.commit_vault(o,0,snapshot,projection,'[]'::jsonb) then
    raise exception 'Concurrent modification';
  end if;

  if not exists (select 1 from public.vault where owner=o and rev=1 and body=snapshot)
     or (select count(*) from public.documents where owner=o)<>note_count
     or (select count(*) from public.schedule_cards where owner=o)<>card_count
     or exists (
       select 1 from jsonb_to_recordset(snapshot->'notes') n(id uuid,v int)
       left join public.documents d on d.owner=o and d.id=n.id and d.v=n.v
       where d.id is null
     )
     or exists (
       select 1 from jsonb_to_recordset(snapshot->'cards') c(id uuid,v int)
       left join public.schedule_cards d on d.owner=o and d.id=c.id and d.revision=c.v
       where d.id is null
     ) then raise exception 'Import verification failed'; end if;
  insert into public.initial_imports(owner,fingerprint,notes,cards)
  values(o,fingerprint,note_count,card_count);
  return 'imported';
end $$;
revoke all on function public.initial_import from public,anon,authenticated;
grant execute on function public.initial_import to service_role;
