-- All amounts in nano-USD. Reference prices require administrator verification.
create table public.prices(version text primary key,model text not null,effective timestamptz not null default now(),input int not null,cached int not null,output int not null,reasoning int not null,image int,verified boolean default false,check(input>0 and cached between 0 and input and reasoning=output and output>=0));
insert into public.prices(version,model,input,cached,output,reasoning) values
('luna1','gpt-6-luna',100,10,500,500),('terra1','gpt-6.1-terra',1000,50,5000,5000),
('sol1','gpt-6.2-sol',2000,100,10000,10000),('embed1','text-embedding-3-small',20,20,0,0);
create table public.ledger(owner uuid references public.vault,key text,at timestamptz not null default now(),
 feature text not null,version text not null references public.prices,attempt int not null,
 held bigint not null,spent bigint default 0,status text not null,input int default 0,cached int default 0,output int default 0,reasoning int default 0,
 primary key(owner,key),check(held>=0 and spent>=0));
create index budget_period on ledger(owner,at);
alter table prices enable row level security;
alter table ledger enable row level security;
revoke all on prices,ledger from public,authenticated,anon;
grant select on prices,ledger to service_role;
grant insert,update on ledger to service_role;
grant select on ledger to authenticated;
create policy own_costs on ledger for select to authenticated using(owner=(select auth.uid()));
create function reserve(o uuid,k text,f text,ver text,attempt_no int,bound bigint,monthly bigint,daily bigint,attempts int,expected bigint)
returns text language plpgsql set search_path=public as $$
declare local_date date:=(now() at time zone 'Asia/Singapore')::date;
month_cost bigint;day_cost bigint;n int; result text:='pending';p jsonb;
begin
-- One owner lock serializes both periods, even on first use.
select body->'prefs' into p from vault where owner=o and rev=expected for update;
if not found or (p->>'ai')::bool is not true or (p->>f)::bool is not true or bound<=0 or attempt_no not between 0 and 2 or not exists(select from prices where verified and version=ver and effective<=now()) then return 'disabled'; end if;
if exists(select from ledger where owner=o and key=k) then return 'duplicate';end if;
select coalesce(sum(held+spent),0),coalesce(sum(held+spent) filter(where (at at time zone 'Asia/Singapore')::date=local_date),0),
count(*) filter(where (at at time zone 'Asia/Singapore')::date=local_date and status not like 'block%')
into month_cost,day_cost,n from ledger where owner=o and date_trunc('month',at at time zone 'Asia/Singapore')=date_trunc('month',local_date::timestamp);
if bound+month_cost>least(10000000000,monthly,((p->>'monthly')::numeric*1e9)::bigint) then result:='block monthly';
elsif bound+day_cost>least(daily,((p->>'daily')::numeric*1e9)::bigint) then result:='block daily';
elsif n>=least(attempts,(p->>'attempts')::int) then result:='block attempts';end if;
insert into ledger(owner,key,feature,version,attempt,held,status) values(o,k,f,ver,attempt_no,case when result='pending' then bound else 0 end,result);
return result;end $$;
create function settle(o uuid,k text,i int,c int,u int,r int,failed boolean) returns boolean language plpgsql set search_path=public as $$
begin
if least(i,c,u,r)<0 or c>i or r>u then raise exception 'invalid usage';end if;
update ledger l set status=case when failed then 'failed' else 'settled' end,input=i,cached=c,output=u,reasoning=r,
spent=(i-c)::bigint*p.input+c::bigint*p.cached+u::bigint*p.output,held=0 from prices p
where l.owner=o and l.key=k and l.status='pending' and l.version=p.version;
return found;end $$;
revoke all on function reserve,settle from public,anon,authenticated;
grant execute on function reserve,settle to service_role;
