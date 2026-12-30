-- A fresh token fences off late workers, even after manual retry resets tries.
alter table public.jobs
  add column claim_id uuid,
  add column started_at timestamptz,
  add column elapsed_ms bigint,
  add column last_step text;

create or replace function public.claim(o uuid) returns setof public.jobs
language sql set search_path = public as $$
  update jobs set status='failed', error='Lease expired', claim_id=null
  where owner=o and status='running' and tries>=3 and lease<=now();

  update jobs set status='running', tries=tries+1, lease=now()+interval '90 seconds',
    claim_id=gen_random_uuid(), started_at=now(), elapsed_ms=0, error=null
  where owner=o and key=(
    select key from jobs where owner=o and status in ('ready','running')
      and lease<=now() and tries<3 order by lease for update skip locked limit 1
  )
  returning *
$$;

-- Heartbeats carry an empty patch. A checkpoint writes the cursor and its
-- description together. Only the current, unexpired claim can finish a job.
create function public.update_job(o uuid, job_key text, token uuid, patch jsonb)
returns boolean language plpgsql set search_path = public as $$
declare
  next_status text := coalesce(patch->>'status','running');
begin
  if next_status not in ('running','done','ready','failed') then
    raise exception 'Invalid job status';
  end if;
  update jobs set
    elapsed_ms=greatest(0, floor(extract(epoch from (clock_timestamp()-started_at))*1000)::bigint),
    last_step=coalesce(patch->>'step',last_step),
    payload=case when patch ? 'payload' then nullif(patch->'payload','null'::jsonb) else payload end,
    status=next_status,
    error=patch->>'error',
    tries=case when next_status='ready' and patch->>'error' is null then 0 else tries end,
    claim_id=case when next_status='running' then token end,
    lease=clock_timestamp()+case
      when next_status='running' then interval '90 seconds'
      when patch->>'error' is not null then interval '60 seconds'
      when patch->>'waiting'='true' then interval '5 seconds'
      else interval '0 seconds' end
  where owner=o and key=job_key and claim_id=token and status='running' and lease>clock_timestamp();
  return found;
end $$;
revoke all on function public.update_job from public, anon, authenticated;
grant execute on function public.update_job to service_role;
