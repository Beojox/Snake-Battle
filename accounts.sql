create table public.sb_players(
 handle text primary key,
 nickname text not null,
 verifier text not null,
 failed int not null default 0,
 locked_until timestamptz
);
create table public.sb_scores(
 handle text references public.sb_players(handle),
 pace smallint check(pace in (85,145,230)),
 solo int not null default 0,
 wins int not null default 0,
 primary key(handle,pace)
);
alter table public.sb_players enable row level security;
alter table public.sb_scores enable row level security;
revoke all on public.sb_players,public.sb_scores from public,anon,authenticated;
grant select,insert,update on public.sb_players,public.sb_scores to service_role;
create function public.sb_record(who text, speed int, points int, victory int)
returns void language sql set search_path='' as $$
 insert into public.sb_scores as s(handle,pace,solo,wins)
 values(who,speed,points,victory)
 on conflict (handle,pace) do update set solo=greatest(s.solo,excluded.solo), wins=s.wins+excluded.wins;
$$;
revoke all on function public.sb_record(text,int,int,int) from public,anon,authenticated;
grant execute on function public.sb_record(text,int,int,int) to service_role;
