-- Administrator SQL editor only. Check the displayed account first.
do $$
declare expected uuid := 'REPLACE_WITH_VERIFIED_UUID';
begin
if not exists(select 1 from auth.users where id=expected and email_confirmed_at is not null
and raw_app_meta_data->>'provider'='google') then raise exception 'Verify Google sign-in first';end if;
insert into public.vault(owner) values(expected) on conflict(owner) do nothing;
end $$;
select owner,rev from public.vault;
