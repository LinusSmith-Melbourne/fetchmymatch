do $t$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  a1 uuid; b1 uuid; c1 uuid; mid uuid; n int; res text := ''; last bigint; m boolean;
begin
  insert into auth.users (id, email, aud, role) values
    (ua,'a@test.invalid','authenticated','authenticated'),(ub,'b@test.invalid','authenticated','authenticated'),(uc,'c@test.invalid','authenticated','authenticated');
  insert into public.pets (owner_id,name,species,looking) values (ua,'Biscuit','Dog','{One-on-one meetups}') returning id into a1;
  insert into public.pets (owner_id,name,species,looking) values (ub,'Noodle','Dog','{One-on-one meetups}') returning id into b1;
  insert into public.pets (owner_id,name,species,looking) values (uc,'Olive','Cat','{One-on-one meetups}') returning id into c1;

  -- before matching, nobody can message
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  perform public.swipe(a1, b1, true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  select public.swipe(b1, a1, true) into m; res := res || format('match=%s; ', m);
  select match_id into mid from public.my_conversations(); res := res || format('B has conversation: %s; ', mid is not null);
  insert into public.messages (match_id, body) values (mid, 'Hi from Noodle''s owner!');
  insert into public.messages (match_id, body) values (mid, 'Park on Saturday?');
  begin insert into public.messages (match_id, body) values (mid, '   '); res := res || 'FAIL blank message; ';
  exception when others then res := res || 'blank message blocked; '; end;
  begin update public.messages set body = 'edited' where match_id = mid; res := res || 'FAIL edit allowed; ';
  exception when others then res := res || 'editing blocked; '; end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  select unread into n from public.my_conversations() where match_id = mid; res := res || format('A unread=%s; ', n);
  select count(*) into n from public.messages where match_id = mid; res := res || format('A reads %s messages; ', n);
  select max(id) into last from public.messages where match_id = mid;
  perform public.mark_read(mid, last);
  select unread into n from public.my_conversations() where match_id = mid; res := res || format('after mark_read unread=%s; ', n);
  insert into public.messages (match_id, body) values (mid, 'Yes! See you there.');
  begin insert into public.messages (match_id, sender_id, body) values (mid, ub, 'spoof'); res := res || 'FAIL spoofed sender; ';
  exception when others then res := res || 'spoofed sender blocked; '; end;
  reset role;

  -- outsider C cannot read or write
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.messages; res := res || format('outsider reads %s messages; ', n);
  begin insert into public.messages (match_id, body) values (mid, 'let me in'); res := res || 'FAIL outsider wrote; ';
  exception when others then res := res || 'outsider write blocked; '; end;
  begin perform public.report_chat(mid, 'Harassment', null, false); res := res || 'FAIL outsider report; ';
  exception when others then res := res || 'outsider report blocked; '; end;
  reset role;

  set local role anon;
  begin select count(*) into n from public.messages; res := res || 'FAIL anon reads messages; ';
  exception when others then res := res || 'anon blocked; '; end;
  reset role;

  -- rate limit
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  begin
    for i in 1..40 loop insert into public.messages (match_id, body) values (mid, 'spam ' || i); end loop;
    res := res || 'FAIL no rate limit; ';
  exception when others then res := res || 'rate limit hit; '; end;
  -- B reports the chat and blocks A: transcript kept, chat closes
  perform public.report_chat(mid, 'Harassment', 'test', true);
  reset role;
  select jsonb_array_length(transcript) into n from public.chat_reports where match_id = mid; res := res || format('report kept %s messages; ', n);
  select count(*) into n from public.messages where match_id = mid; res := res || format('messages after block: %s; ', n);
  select count(*) into n from public.matches; res := res || format('matches after block: %s; ', n);
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.my_conversations(); res := res || format('A conversations after block: %s; ', n);
  begin insert into public.messages (match_id, body) values (mid, 'hello?'); res := res || 'FAIL wrote to closed chat; ';
  exception when others then res := res || 'closed chat write blocked'; end;
  reset role;
  raise exception 'TEST RESULTS (rolled back): %', res;
end
$t$;
