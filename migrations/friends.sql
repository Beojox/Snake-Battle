create table public.sb_friends (
 sender text not null references public.sb_players(handle) on delete cascade,
 recipient text not null references public.sb_players(handle) on delete cascade,
 accepted boolean not null default false,
 check(sender <> recipient),
 primary key(sender,recipient)
);
create unique index sb_friends_pair on public.sb_friends(least(sender,recipient), greatest(sender,recipient));
create index sb_friends_incoming on public.sb_friends(recipient);
alter table public.sb_friends enable row level security;
revoke all on public.sb_friends from public,anon,authenticated;
create function public.sb_social(task text,who text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me text := public.sb_session('session_get',who,'{}'::jsonb)->>'handle';
 peer text := payload->>'peer';
 result jsonb;
begin
 if me is null then raise insufficient_privilege; end if;
 if task <> 'list' then
   if peer is null or peer=me then return '{"error":"Wähle einen anderen Spieler."}'; end if;
   if task='request' then
     if not exists(select 1 from public.sb_players where handle=peer) then return '{"error":"Spieler nicht gefunden."}'; end if;
     if (select count(*) from public.sb_friends where sender=me and not accepted)>=25 then return '{"error":"Zu viele offene Anfragen."}'; end if;
     insert into public.sb_friends(sender,recipient) values(me,peer) on conflict do nothing;
     if not found then return '{"error":"Es gibt bereits eine Anfrage oder Freundschaft."}'; end if;
   elsif task='accept' then
     update public.sb_friends set accepted=true where sender=peer and recipient=me and not accepted;
     if not found then return '{"error":"Anfrage nicht mehr offen."}'; end if;
   elsif task='remove' then
     delete from public.sb_friends where (sender=me and recipient=peer) or (sender=peer and recipient=me);
   else raise invalid_parameter_value;
   end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('name',p.nickname,'status',
 case when f.accepted then 'friend' when f.sender=me then 'outgoing' else 'incoming' end)
 order by p.nickname),'[]'::jsonb) into result
 from public.sb_friends f join public.sb_players p on p.handle=case when f.sender=me then f.recipient else f.sender end
 where f.sender=me or f.recipient=me;
 return jsonb_build_object('rows',result);
end $$;
revoke all on function public.sb_social(text,text,jsonb) from public;
grant execute on function public.sb_social(text,text,jsonb) to anon;
