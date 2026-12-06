do $t$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid(); ud uuid := gen_random_uuid();
  a1 uuid; b1 uuid; c1 uuid; n int; ok boolean; res text := ''; m boolean;
begin
  insert into auth.users (id, email, aud, role) values
    (ua,'a@test.invalid','authenticated','authenticated'),(ub,'b@test.invalid','authenticated','authenticated'),
    (uc,'c@test.invalid','authenticated','authenticated'),(ud,'d@test.invalid','authenticated','authenticated');
  select count(*) into n from public.profiles where id in (ua,ub,uc,ud);
  res := res || format('profiles auto-created: %s/4; ', n);

  -- anon cannot add pets
  set local role anon;
  begin insert into public.pets (name,species,looking) values ('X','Dog','{One-on-one meetups}'); res := res || 'FAIL anon insert allowed; ';
  exception when others then res := res || 'anon insert blocked; '; end;
  reset role;

  -- A and B add pets
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  insert into public.pets (name,species,looking,area) values ('Biscuit','Dog','{One-on-one meetups,Walk buddies}','Silver Lake') returning id into a1;
  begin update public.pets set hidden = false where id = a1; res := res || 'FAIL owner can set hidden; ';
  exception when others then res := res || 'owner cannot touch hidden; '; end;
  begin insert into public.pet_photos (pet_id, path) values (a1, ub::text || '/x.jpg'); res := res || 'FAIL photo in other folder; ';
  exception when others then res := res || 'photo in other folder blocked; '; end;
  for i in 0..5 loop insert into public.pet_photos (pet_id, path, position) values (a1, ua::text || '/p' || i || '.jpg', i); end loop;
  begin insert into public.pet_photos (pet_id, path) values (a1, ua::text || '/p7.jpg'); res := res || 'FAIL 7th photo; ';
  exception when others then res := res || '7th photo blocked; '; end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  insert into public.pets (name,species,looking) values ('Noodle','Dog','{Walk buddies}') returning id into b1;
  update public.pets set name = 'Hacked' where id = a1;
  get diagnostics n = row_count; res := res || format('B edits A''s pet: %s rows; ', n);
  delete from public.pet_photos where pet_id = a1;
  get diagnostics n = row_count; res := res || format('B deletes A''s photos: %s rows; ', n);
  select public.swipe(b1, a1, true) into m; res := res || format('B likes A -> match=%s; ', m);
  begin perform public.swipe(a1, b1, true); res := res || 'FAIL B swiped as A''s pet; ';
  exception when others then res := res || 'swipe as others'' pet blocked; '; end;
  select count(*) into n from public.swipes; res := res || format('B sees %s swipes; ', n);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.swipes; res := res || format('A sees %s swipes (B''s hidden); ', n);
  select public.swipe(a1, b1, true) into m; res := res || format('A likes B -> match=%s; ', m);
  select count(*) into n from public.my_matches(); res := res || format('A has %s match; ', n);
  begin execute 'select their_email from public.my_matches()'; res := res || 'FAIL my_matches returns emails; ';
  exception when others then res := res || 'my_matches returns no emails; '; end;
  begin select count(*) into n from public.matches; res := res || 'FAIL matches table readable; ';
  exception when others then res := res || 'matches table not directly readable; '; end;
  begin select count(*) into n from public.signups; res := res || 'FAIL signups view readable; ';
  exception when others then res := res || 'signups view private; '; end;
  begin select count(*) into n from public.reports; res := res || 'FAIL reports readable; ';
  exception when others then res := res || 'reports private; '; end;
  begin select email into res from auth.users limit 1; res := res || 'FAIL auth.users readable; ';
  exception when others then res := res || 'auth.users private; '; end;
  perform public.set_photo_order(a1, array(select id from public.pet_photos where pet_id = a1 order by position desc));
  select position into n from public.pet_photos where path = ua::text || '/p5.jpg'; res := res || format('reorder: last photo now position %s; ', n);
  reset role;

  -- anon browsing
  set local role anon;
  select count(*) into n from public.pets; res := res || format('anon sees %s pets; ', n);
  select count(*) into n from public.pet_photos; res := res || format('anon sees %s photos; ', n);
  begin perform public.my_matches(); res := res || 'FAIL anon my_matches; ';
  exception when others then res := res || 'anon cannot call my_matches; '; end;
  reset role;

  -- three reports hide Noodle
  insert into public.pets (owner_id,name,species,looking) values (uc,'Olive','Cat','{One-on-one meetups}') returning id into c1;
  foreach ua in array array[ua, uc, ud] loop
    perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
    set local role authenticated;
    insert into public.reports (pet_id, reason) values (b1, 'Fake or spam');
    reset role;
  end loop;
  ua := (select owner_id from public.pets where id = a1);
  select hidden into ok from public.pets where id = b1; res := res || format('Noodle hidden after 3 reports: %s; ', ok);
  set local role anon;
  select count(*) into n from public.pets; res := res || format('anon now sees %s pets; ', n);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.pets where id = b1; res := res || format('owner still sees hidden Noodle: %s; ', n);
  reset role;

  -- block and delete account
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  perform public.block_pet_owner(c1);
  select count(*) into n from public.blocks; res := res || format('A has %s block; ', n);
  perform public.delete_my_account();
  reset role;
  select count(*) into n from public.pets where owner_id = ua; res := res || format('after delete_my_account A has %s pets; ', n);
  select count(*) into n from auth.users where id = ua; res := res || format('A account rows: %s', n);

  raise exception 'TEST RESULTS (rolled back): %', res;
end
$t$;
