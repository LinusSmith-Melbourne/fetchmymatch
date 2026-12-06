do $t$
declare ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  a1 uuid; b1 uuid; c1 uuid; n int; res text := ''; r jsonb; txt text;
begin
  insert into auth.users (id, email, aud, role) values (ua,'a@t.invalid','authenticated','authenticated'),(ub,'b@t.invalid','authenticated','authenticated'),(uc,'c@t.invalid','authenticated','authenticated');
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  insert into public.pets (name,species,looking,postcode,area) values ('Fitz','Dog','{One-on-one meetups}','3065','fitzroy') returning id into a1;
  select area || ' | ' || round(lat::numeric,3) into txt from public.pets where id=a1; res := res || 'Fitzroy pet -> ' || txt || '; ';
  begin update public.pets set lat = 0 where id = a1; res := res || 'FAIL user set lat; ';
  exception when others then res := res || 'users cannot set coordinates; '; end;
  begin insert into public.pets (name,species,looking,postcode) values ('X','Dog','{One-on-one meetups}','0000'); res := res || 'FAIL bad postcode; ';
  exception when others then res := res || 'unknown postcode rejected (' || sqlerrm || '); '; end;
  reset role;
  insert into public.pets (owner_id,name,species,looking,postcode) values (ub,'Bondi','Dog','{One-on-one meetups}','2026') returning id into b1;
  insert into public.pets (owner_id,name,species,looking,postcode) values (uc,'Brunswick','Dog','{One-on-one meetups,Walk buddies}','3056') returning id into c1;
  select area into txt from public.pets where id=b1; res := res || 'postcode-only pet area: ' || txt || '; ';
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  select string_agg((j->>'name') || ' ' || coalesce(j->>'distance_km','?') || 'km', ', ') into txt from public.swipe_deck(a1, null, 20) j; res := res || 'deck nearest first: ' || txt || '; ';
  select string_agg(j->>'name', ', ') into txt from public.swipe_deck(a1, 50, 20) j; res := res || 'deck within 50km: ' || coalesce(txt,'none') || '; ';
  perform public.swipe(a1, c1, false);
  select string_agg(j->>'name', ', ') into txt from public.swipe_deck(a1, null, 20) j; res := res || 'deck after passing Brunswick: ' || coalesce(txt,'none') || '; ';
  reset role;
  set local role anon;
  select string_agg((j->>'name') || ' ' || coalesce(j->>'distance_km','?') || 'km', ', ') into txt from public.browse_pets('2000', null, null, '{}', 24, 0) j; res := res || 'guest browsing from Sydney 2000: ' || txt || '; ';
  select count(*) into n from public.browse_pets(null, null, 'Walk buddies', '{}', 24, 0); res := res || 'guest filter Walk buddies: ' || n || '; ';
  begin perform public.swipe_deck(a1, null, 20); res := res || 'FAIL anon deck; ';
  exception when others then res := res || 'guests cannot use swipe_deck; '; end;
  insert into public.events (name, session_id) values ('visit', 'test-session-123');
  begin select count(*) into n from public.events; res := res || 'FAIL events readable; ';
  exception when others then res := res || 'events private; '; end;
  begin insert into public.events (name, session_id) values ('hack', 'test-session-123'); res := res || 'FAIL bad event; ';
  exception when others then res := res || 'unknown event rejected'; end;
  reset role;
  raise exception 'TEST RESULTS (rolled back): %', res;
end
$t$;
