create function public.sb_game(task text, who text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare answer jsonb;
begin
 if extensions.digest(coalesce(current_setting('request.headers',true)::jsonb->>'x-snake-server',''),'sha256') is distinct from decode('efbf58d08be00be7e9729c97b442e583c37ce3ffd0aad8b5fc3755baf79b9150','hex') then
   raise insufficient_privilege;
 end if;
 case task
 when 'lookup' then
 select jsonb_agg(jsonb_build_object('nickname',nickname,'verifier',verifier,'failed',failed,'locked_until',locked_until)) into answer from public.sb_players where handle=who;
 when 'register' then
 insert into public.sb_players(handle,nickname,verifier) values(who,payload->>'nickname',payload->>'verifier');
 when 'attempt' then
 update public.sb_players set failed=(payload->>'failed')::int,locked_until=(payload->>'locked_until')::timestamptz where handle=who;
 when 'scores' then
 select jsonb_agg(jsonb_build_object('pace',pace,'wins',wins,'solo',solo)) into answer from public.sb_scores where handle=who;
 when 'record' then
 perform public.sb_record(who,(payload->>'speed')::int,(payload->>'points')::int,(payload->>'victory')::int);
 else raise invalid_parameter_value;
 end case;
 return coalesce(answer,'[]'::jsonb);
end;$$;
revoke all on function public.sb_game(text,text,jsonb) from public,authenticated;
grant execute on function public.sb_game(text,text,jsonb) to anon;
