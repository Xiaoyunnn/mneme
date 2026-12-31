-- Keep old signatures for in-flight workers. Return the digest so readers
-- can distinguish legacy paragraph boundaries during a rebuild.
create function public.find_notes(
  o uuid, q text, vec extensions.vector, which text, permitted_only boolean, per_note int
) returns table(id uuid, part int, score float8, digest text)
language sql stable set search_path=public,extensions as $$
  with ranked as (
    select d.id, strpos(lower(d.content),lower(q)) > 0 as literal,
      ts_rank(to_tsvector('simple', d.content), plainto_tsquery('simple', q)) as lexical,
      c.part, c.distance, c.hash
    from documents d
    left join lateral (
      select k.part, k.embedding <=> vec as distance, k.hash
      from chunks k
      where k.owner=o and k.id=d.id and k.v=d.v and k.model=which
        and d.permitted and vec is not null and (k.embedding <=> vec) < 0.7
      order by distance, k.part limit greatest(1, least(per_note, 5))
    ) c on true
    where d.owner=o and (not permitted_only or d.permitted)
  )
  select r.id, r.part,
    (case when literal then 3 else 0 end + lexical + coalesce(1-distance,0))::float8 as score,
    r.hash
  from ranked r where literal or lexical > 0 or distance is not null
  order by score desc, r.id, r.part limit 50
$$;

-- The new layout can have fewer passages for the same note revision.
create function public.save_chunk(
  o uuid, doc uuid, version int, idx int, which text, digest text, vec extensions.vector, total int
) returns void language plpgsql set search_path=public,extensions as $$
begin
  if idx < 0 or idx >= total then raise exception 'Invalid passage'; end if;
  perform public.save_chunk(o,doc,version,idx,which,digest,vec);
  if idx = total - 1 then
    delete from chunks where owner=o and id=doc and model=which and part >= total;
  end if;
end $$;
revoke all on function public.find_notes(uuid,text,extensions.vector,text,boolean,int),
  public.save_chunk(uuid,uuid,int,int,text,text,extensions.vector,int) from public,anon,authenticated;
grant execute on function public.find_notes(uuid,text,extensions.vector,text,boolean,int),
  public.save_chunk(uuid,uuid,int,int,text,text,extensions.vector,int) to service_role;
