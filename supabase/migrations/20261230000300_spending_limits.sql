-- Keep the old argument order for running workers. New workers omit attempts.
-- A missing expected revision cannot match the owner's vault.
create or replace function public.reserve(
  o uuid, k text, f text, ver text, attempt_no int, bound bigint,
  monthly bigint, daily bigint, attempts int default null, expected bigint default null
) returns text language plpgsql set search_path = public as $$
declare
  local_date date := (now() at time zone 'Asia/Singapore')::date;
  month_start timestamptz := date_trunc('month',local_date::timestamp) at time zone 'Asia/Singapore';
  month_cost bigint;
  day_cost bigint;
  result text := 'pending';
  p jsonb;
begin
  -- Serialize concurrent workers before checking either spending limit.
  select body->'prefs' into p from vault where owner=o and rev=expected for update;
  if not found or (p->>'ai')::bool is not true or (p->>f)::bool is not true
     or bound<=0 or attempt_no not between 0 and 2
     or not exists(select from prices where verified and version=ver and effective<=now())
  then return 'disabled'; end if;

  if exists(select from ledger where owner=o and key=k) then return 'duplicate'; end if;
  select coalesce(sum(held+spent),0),
         coalesce(sum(held+spent) filter(where at >= local_date::timestamp at time zone 'Asia/Singapore'),0)
    into month_cost,day_cost from ledger
    where owner=o and at>=month_start;

  if bound+month_cost>least(10000000000,monthly,((p->>'monthly')::numeric*1e9)::bigint)
    then result:='block monthly';
  elsif bound+day_cost>least(daily,((p->>'daily')::numeric*1e9)::bigint)
    then result:='block daily';
  end if;
  insert into ledger(owner,key,feature,version,attempt,held,status)
    values(o,k,f,ver,attempt_no,case when result='pending' then bound else 0 end,result);
  return result;
end $$;

-- Preserve historical blocks for reporting while freeing their request keys
-- for explicit retries. Never touch a charge or an outstanding reservation.
update public.ledger set key='retired:' || key
where status='block attempts' and held=0 and spent=0 and key not like 'retired:%';
