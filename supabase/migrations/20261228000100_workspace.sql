create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;
set search_path=public,extensions;
-- A single small vault is a versioned aggregate. All mutations compare and swap
-- under the owner row lock. Relational projections are updated in that commit.
create table public.vault(
 owner uuid primary key references auth.users(id), singleton boolean unique default true check(singleton) not null,
 rev bigint not null default 0, body jsonb, updated timestamptz default now());
create table public.documents(
 owner uuid references vault(owner), id uuid, v int not null, content text not null, permitted boolean not null,
 primary key(owner,id));
create index doc_literal on documents using gin(content gin_trgm_ops);
create index doc_fts on documents using gin(to_tsvector('simple',content));
create table public.chunks(
 owner uuid,id uuid,v int not null,part int,model text,hash text,embedding vector(1536) not null,
 primary key(owner,id,part,model), foreign key(owner,id) references documents on delete cascade);
create index chunk_reuse on chunks(owner,model,hash);
create table public.schedule_cards(owner uuid references vault,id uuid, revision int,due timestamptz, primary key(owner,id));
create index due_cards on schedule_cards(owner,due);
create table public.changes(owner uuid references vault,rev bigint,id uuid,deleted boolean,at timestamptz default now(),primary key(owner,rev,id));
create table public.jobs(owner uuid references vault, key text, kind text, payload jsonb, status text default 'ready', lease timestamptz default now(), tries int default 0, error text, primary key(owner,key));
create index pending_work on jobs(status,lease);
create table public.mirror_keys(owner uuid primary key references vault, digest text unique);
create table public.responses(owner uuid references vault, key text, rev bigint, value jsonb,primary key(owner,key));
create table public.throttles(owner uuid primary key references vault, tick bigint, hits int);
create function throttle(o uuid) returns boolean language sql as $$
insert into public.throttles values(o,floor(extract(epoch from now())/60),1)
on conflict(owner) do update set tick=excluded.tick,hits=case when throttles.tick=excluded.tick then throttles.hits+1 else 1 end returning hits<=90
$$;
create function commit_vault(o uuid,base bigint,doc jsonb,projection jsonb,work jsonb)
returns boolean language plpgsql set search_path=public,extensions as $$
declare x jsonb; old_epoch int;
begin
select (body->>'epoch')::int into old_epoch from vault where owner=o and rev=base for update;
if exists(select 1 from jsonb_array_elements(work) w join jobs j on j.owner=o and j.key=w->>'key' where w->>'kind'='telegram') then return true; end if;
if not found then return false;end if;
update vault set rev=base+1,body=doc,updated=now() where owner=o;
if old_epoch is distinct from (doc->>'epoch')::int then
update jobs set status='cancelled',payload=null where owner=o and kind='ai' and status not in ('done','cancelled');
end if;
delete from responses where owner=o;
insert into changes(owner,rev,id,deleted)
select o,base+1,coalesce(d.id,p.id),p.id is null from (select * from documents where owner=o)d
full join jsonb_to_recordset(projection) p(id uuid,v int,content text,permitted bool) on d.id=p.id
where d.v is distinct from p.v or d.content is distinct from p.content or d.permitted is distinct from p.permitted;
delete from documents where owner=o and id in(select id from changes where owner=o and rev=base+1 and deleted);
insert into documents select o,p.* from jsonb_to_recordset(projection) p(id uuid,v int,content text,permitted bool)
on conflict(owner,id) do update set v=excluded.v,content=excluded.content,permitted=excluded.permitted;
delete from chunks c using documents d where c.owner=o and d.owner=o and c.id=d.id and not d.permitted;
delete from schedule_cards where owner=o;
insert into schedule_cards select o,(x1->>'id')::uuid,(x1->>'v')::int,(x1#>>'{memory,due}')::timestamptz from jsonb_array_elements(doc->'cards') x1;
for x in select value from jsonb_array_elements(work) loop
insert into jobs(owner,key,kind,payload) values(o,x->>'key',x->>'kind',x->'payload') on conflict do nothing;
end loop;
return true;
end $$;
create function claim(o uuid) returns setof jobs language sql as $$
update public.jobs set status='failed',error='Lease expired' where owner=o and status='running' and tries>=3 and lease<=now();
update public.jobs set status='running',tries=tries+1,lease=now()+interval '90 seconds'
where owner=o and key=(select key from public.jobs where owner=o and status in ('ready','running') and lease<=now() and tries<3 order by lease for update skip locked limit 1)
returning *
$$;
create function find_notes(o uuid,q text,vec vector,which text,permitted_only boolean)
returns table(id uuid,part int,score float8) language sql stable set search_path=public,extensions as $$
with r as (select d.id, strpos(lower(content),lower(q))>0 as literal,
ts_rank(to_tsvector('simple',content),plainto_tsquery('simple',q)) as lexical,
c.part,c.distance from documents d left join lateral (
select part, embedding <=> vec as distance from chunks k where k.owner=o and k.id=d.id and k.v=d.v and model=which and d.permitted and vec is not null order by distance limit 1)c on true
where d.owner=o and (not permitted_only or d.permitted))
select id,part, (case when literal then 3 else 0 end+lexical+coalesce(1-distance,0))::float8 as score
from r where literal or lexical>0 or distance<0.7 order by score desc limit 50
$$;
do $$ declare t text;begin
foreach t in array array['vault','documents','chunks','schedule_cards','changes','jobs','mirror_keys','responses','throttles'] loop
execute format('alter table public.%I enable row level security',t);
execute format('revoke all on public.%I from public, anon, authenticated',t);
execute format('grant all on public.%I to service_role',t);
end loop;end $$;
grant select on vault to authenticated;
create policy owner_read on vault for select to authenticated using(owner=(select auth.uid()));
revoke all on function commit_vault,claim,find_notes,throttle from public,anon,authenticated;
grant execute on function commit_vault,claim,find_notes,throttle to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('attachments','attachments',false,4000000,array['image/png','image/jpeg','image/webp','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy read_private on storage.objects for select to authenticated using(
bucket_id='attachments' and exists(select 1 from public.vault where owner=auth.uid() and split_part(name,'/',1)=owner::text));
create policy write_private on storage.objects for insert to authenticated with check(
bucket_id='attachments' and exists(select 1 from public.vault where owner=auth.uid() and split_part(name,'/',1)=owner::text));
create function save_chunk(o uuid,doc uuid,version int,idx int,which text,digest text,vec vector)
returns void language plpgsql set search_path=public,extensions as $$
begin
perform from vault where owner=o and (body#>>'{prefs,ai}')::bool and (body#>>'{prefs,index}')::bool for update;
if not found or not exists(select from documents where owner=o and id=doc and v=version and permitted) then raise exception 'restricted';end if;
insert into chunks values(o,doc,version,idx,which,digest,vec) on conflict(owner,id,part,model) do update set embedding=excluded.embedding,v=excluded.v,hash=excluded.hash;
end $$;
revoke all on function save_chunk from public,anon,authenticated;
grant execute on function save_chunk to service_role;

-- A permissions change and a response insertion serialize on the same owner.
create function current_response() returns trigger language plpgsql set search_path=public as $$
begin
perform from vault where owner=new.owner and rev=new.rev for update;
if not found then return null; end if;
return new;
end $$;
revoke all on function current_response from public,anon,authenticated;
create trigger validate_response before insert or update on responses
for each row execute function current_response();
