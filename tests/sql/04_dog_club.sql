do $t$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uadmin uuid := gen_random_uuid();
  a1 uuid; h1 uuid; h2 uuid; c1 uuid; n int; res text := ''; j jsonb; txt text; ok boolean;
begin
  insert into auth.users (id, email, aud, role) values
    (ua,'a@test.invalid','authenticated','authenticated'),(ub,'b@test.invalid','authenticated','authenticated'),
    (uadmin,'admin@test.invalid','authenticated','authenticated');
  update public.profiles set is_admin = true where id = uadmin;
  update public.profiles set display_name = 'Omar', age = 29, instagram = 'omar.and.noodle' where id = ub;
  insert into public.pets (owner_id, name, species, looking, postcode, energy) values (ub, 'Noodle', 'Dog', '{One-on-one meetups}', '3056', 'Playful');

  -- owners: age, photo folder, admin flag
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  begin update public.profiles set age = 17 where id = ua; res := res || 'FAIL under-18 allowed; ';
  exception when others then res := res || 'under-18 rejected; '; end;
  update public.profiles set display_name = 'Sam', age = 26, avatar_path = ua::text || '/me/a.jpg' where id = ua;
  begin update public.profiles set avatar_path = ub::text || '/me/x.jpg' where id = ua; res := res || 'FAIL avatar in other folder; ';
  exception when others then res := res || 'avatar in other folder rejected; '; end;
  begin update public.profiles set is_admin = true where id = ua; res := res || 'FAIL user made self admin; ';
  exception when others then res := res || 'users cannot make themselves admin; '; end;
  select (public.my_profile())->>'age' into txt; res := res || 'my_profile age ' || txt || '; ';
  update public.profiles set instagram = 'sam.walks_' where id = ua;
  begin update public.profiles set instagram = 'not a handle!' where id = ua; res := res || 'FAIL bad instagram allowed; ';
  exception when others then res := res || 'bad instagram rejected; '; end;
  begin insert into public.pets (name, species, looking) values ('X','Dog','{Playmates}'); res := res || 'FAIL old looking value; ';
  exception when others then res := res || 'old looking values rejected; '; end;
  insert into public.pets (name, species, looking, postcode, energy) values ('Biscuit','Dog','{One-on-one meetups,Weekly hangouts}','3065','Zoomies') returning id into a1;

  -- cards show the owner, never an email
  select j2 into j from public.swipe_deck(a1, null, 5) j2 limit 1;
  res := res || format('deck card owner: %s (age %s); ', j->'owner'->>'name', j->'owner'->>'age');
  res := res || format('card has no email: %s; ', position('@' in j::text) = 0);
  res := res || 'deck card instagram: ' || coalesce(j->'owner'->>'instagram', 'none') || '; ';

  -- hangouts and clubs: any member can add; only the host or an admin can change them
  insert into public.hangouts (title, place, starts_at) values ('Member walk', 'Park', now() + interval '1 day') returning id into h2;
  res := res || 'members can host hangouts; ';
  insert into public.clubs (name) values ('Member club') returning id into c1;
  res := res || 'members can start clubs; ';
  for n in 1..4 loop insert into public.hangouts (title, place, starts_at) values ('Walk ' || n, 'Park', now() + interval '2 days'); end loop;
  begin insert into public.hangouts (title, place, starts_at) values ('Walk 6', 'Park', now() + interval '2 days'); res := res || 'FAIL 6th hangout allowed; ';
  exception when others then res := res || 'hangout limit enforced; '; end;
  begin insert into public.hangouts (title, place, starts_at, created_by) values ('Spoof', 'Park', now() + interval '1 day', ub); res := res || 'FAIL hosted as someone else; ';
  exception when others then res := res || 'cannot host as someone else; '; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  update public.hangouts set title = 'Hijacked' where id = h2;
  update public.clubs set name = 'Hijacked' where id = c1;
  delete from public.clubs where id = c1;
  select count(*) into n from public.upcoming_hangouts(null, null, 21) j2 where j2->>'id' = h2::text and j2->>'mine' = 'false' and j2->'host'->>'name' = 'Sam';
  res := res || format('others see host Sam: %s; ', n);
  reset role;
  select title into txt from public.hangouts where id = h2; res := res || 'others cannot edit hangout (' || txt || '); ';
  select name into txt from public.clubs where id = c1; res := res || 'others cannot edit or delete club (' || coalesce(txt, 'DELETED') || '); ';
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  update public.hangouts set cancelled = true where id = h2;
  delete from public.clubs where id = c1;
  reset role;
  select cancelled::text into txt from public.hangouts where id = h2; res := res || 'host cancelled own hangout: ' || txt || '; ';
  select count(*) into n from public.clubs where id = c1; res := res || format('creator deleted own club: %s left; ', n);

  perform set_config('request.jwt.claims', json_build_object('sub',uadmin,'role','authenticated')::text, true);
  set local role authenticated;
  insert into public.hangouts (title, place, postcode, area, starts_at, repeats_weekly, audience)
    values ('Saturday Zoomies', 'Edinburgh Gardens', '3054', 'North Carlton', now() + interval '2 days', false, 'All sizes') returning id into h1;
  insert into public.hangouts (title, place, postcode, starts_at, duration_mins, repeats_weekly)
    values ('Weekly Walk', 'Merri Creek', '3070', now() - interval '20 days', 60, true) returning id into h2;
  insert into public.clubs (name, description, color) values ('Small dogs, big energy', 'Under 10 kg', 'ball') returning id into c1;
  reset role;
  select area || ' | located ' || (lat is not null)::text into txt from public.hangouts where id = h1; res := res || 'hangout place: ' || txt || '; ';
  select (public.hangout_next_at(h) > now())::text into txt from public.hangouts h where id = h2; res := res || 'weekly hangout rolled forward: ' || txt || '; ';

  -- RSVPs
  set local role anon;
  select (j2->>'going')::int, jsonb_array_length(j2->'attendees') into n, ok from public.upcoming_hangouts('3065', null, 21) j2 where j2->>'id' = h1::text;
  res := res || format('guest sees %s going; ', n);
  begin perform public.set_rsvp(h1, true, null); res := res || 'FAIL guest RSVP; ';
  exception when others then res := res || 'guests cannot RSVP; '; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  select public.set_rsvp(h1, true, a1) into n; res := res || format('after RSVP: %s going; ', n);
  select public.set_rsvp(h1, true, a1) into n; res := res || format('RSVP twice still %s; ', n);
  select j2 into j from public.upcoming_hangouts('3065', null, 21) j2 where j2->>'id' = h1::text;
  res := res || format('member sees i_am_going=%s, attendee %s, %s km; ', j->>'i_am_going', j->'attendees'->0->>'name', j->>'distance_km');
  select count(*) into n from public.upcoming_hangouts('3065', null, 21) j2 where j2->>'id' = h2::text; res := res || format('weekly hangout listed: %s; ', n);
  begin select count(*) into n from public.hangout_rsvps; res := res || 'FAIL rsvps table readable; ';
  exception when others then res := res || 'RSVP table private; '; end;
  -- clubs
  insert into public.club_members (club_id) values (c1);
  select (j2->>'members')::int into n from public.list_clubs() j2 where j2->>'id' = c1::text; res := res || format('club members: %s; ', n);
  select (j2->>'joined') into txt from public.list_clubs() j2 where j2->>'id' = c1::text; res := res || 'joined: ' || txt || '; ';
  begin insert into public.club_members (club_id, user_id) values (c1, ub); res := res || 'FAIL joined club as someone else; ';
  exception when others then res := res || 'cannot join for someone else; '; end;
  delete from public.club_members where club_id = c1;
  select (j2->>'members')::int into n from public.list_clubs() j2 where j2->>'id' = c1::text; res := res || format('after leaving: %s; ', n);
  select public.set_rsvp(h1, false, null) into n; res := res || format('after cancelling RSVP: %s going; ', n);
  reset role;
  set local role anon;
  insert into public.events (name, session_id) values ('rsvp', 'test-session-dogclub');
  res := res || 'new analytics steps accepted';
  reset role;
  raise exception 'TEST RESULTS (rolled back): %', res;
end
$t$;
