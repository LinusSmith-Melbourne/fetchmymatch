-- Dog Club: owners on profiles, dog energy, new "looking for" options, admins,
-- weekly hangouts with RSVPs, and clubs. Existing members, pets, matches and chats are kept.
-- Safe to run more than once.

-- ════════════════════════════ Admins ════════════════════════════
alter table public.profiles add column if not exists is_admin boolean not null default false;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ════════════════════════════ Owners: photo and age ════════════════════════════
alter table public.profiles add column if not exists age smallint check (age between 18 and 120);
alter table public.profiles add column if not exists avatar_path text check (char_length(avatar_path) <= 200);

-- Owners may only point their avatar at their own photo folder.
create or replace function public.profiles_check_avatar()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.avatar_path is not null and new.avatar_path not like new.id::text || '/%' then
    raise exception 'Profile photos must be in your own folder.';
  end if;
  return new;
end;
$$;
revoke all on function public.profiles_check_avatar() from public, anon, authenticated;
drop trigger if exists profiles_avatar on public.profiles;
create trigger profiles_avatar before insert or update of avatar_path on public.profiles
  for each row execute function public.profiles_check_avatar();

revoke update on public.profiles from authenticated;
grant update (display_name, age, avatar_path) on public.profiles to authenticated;

-- Your own profile row, including whether you're an admin.
create or replace function public.my_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('display_name', p.display_name, 'age', p.age, 'avatar_path', p.avatar_path, 'is_admin', p.is_admin)
  from public.profiles p where p.id = auth.uid();
$$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- ════════════════════════════ Dogs: energy and what they're after ════════════════════════════
alter table public.pets add column if not exists energy text check (energy in ('Chill', 'Playful', 'Zoomies'));

alter table public.pets drop constraint if exists pets_looking_check;
update public.pets p
   set looking = (
     select array_agg(distinct m order by m)
       from unnest(p.looking) as x,
            lateral (select case x when 'Playmates' then 'One-on-one meetups'
                                   when 'Lovers' then 'One-on-one meetups'
                                   else x end as m) y)
 where p.looking && array['Playmates', 'Lovers']::text[];
alter table public.pets add constraint pets_looking_check check (
  cardinality(looking) between 1 and 4
  and looking <@ array['One-on-one meetups', 'Walk buddies', 'Weekly hangouts', 'New friends for me too']::text[]
);

grant insert (name, species, breed, age, tag, bio, looking, area, postcode, energy) on public.pets to authenticated;
grant update (name, species, breed, age, tag, bio, looking, area, postcode, energy) on public.pets to authenticated;

-- Cards carry the owner's first name, age and photo (never an email).
create or replace function public.pet_json(p public.pets, p_lat double precision, p_lng double precision)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'owner_id', p.owner_id, 'name', p.name, 'species', p.species, 'breed', p.breed,
    'age', p.age, 'tag', p.tag, 'bio', p.bio, 'looking', p.looking, 'area', p.area, 'energy', p.energy,
    'postcode', p.postcode, 'hidden', p.hidden, 'created_at', p.created_at,
    'distance_km', case when p_lat is null or p.lat is null then null
                        else greatest(1, round(public.km_between(p_lat, p_lng, p.lat, p.lng))) end,
    'owner', (select jsonb_build_object('name', pr.display_name, 'age', pr.age, 'avatar', pr.avatar_path)
                from public.profiles pr where pr.id = p.owner_id),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'thumb_path', ph.thumb_path)
                                         order by ph.position, ph.created_at)
                        from public.pet_photos ph where ph.pet_id = p.id), '[]'::jsonb));
$$;
revoke all on function public.pet_json(public.pets, double precision, double precision) from public, anon, authenticated;

-- Conversations also show the other owner's photo.
drop function if exists public.my_conversations();
create function public.my_conversations()
returns table (
  match_id uuid, my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text, their_area text,
  their_photo_path text, their_owner_name text, their_owner_avatar text, matched_at timestamptz,
  last_body text, last_at timestamptz, last_mine boolean, unread integer
)
language sql stable security definer set search_path = '' as $$
  select m.id, mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed, theirs.area,
         (select ph.path from public.pet_photos ph where ph.pet_id = theirs.id order by ph.position, ph.created_at limit 1),
         pr.display_name, pr.avatar_path, m.created_at,
         last.body, last.created_at, last.sender_id = auth.uid(),
         (select count(*)::int from public.messages x
           where x.match_id = m.id and x.sender_id <> auth.uid()
             and x.id > coalesce((select r.last_read_id from public.match_reads r
                                   where r.match_id = m.id and r.user_id = auth.uid()), 0))
  from public.matches m
  join public.pets mine   on mine.id in (m.pet_a, m.pet_b) and mine.owner_id = auth.uid()
  join public.pets theirs on theirs.id in (m.pet_a, m.pet_b) and theirs.id <> mine.id
  left join public.profiles pr on pr.id = theirs.owner_id
  left join lateral (
    select msg.body, msg.created_at, msg.sender_id from public.messages msg
    where msg.match_id = m.id order by msg.id desc limit 1
  ) last on true
  where not theirs.hidden and not public.is_blocked(auth.uid(), theirs.owner_id)
  order by coalesce(last.created_at, m.created_at) desc;
$$;
revoke all on function public.my_conversations() from public, anon;
grant execute on function public.my_conversations() to authenticated;

-- ════════════════════════════ Hangouts ════════════════════════════
create table if not exists public.hangouts (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (char_length(btrim(title)) between 3 and 60),
  details         text check (char_length(details) <= 300),
  place           text not null check (char_length(btrim(place)) between 2 and 80),
  postcode        text check (postcode ~ '^[0-9]{4}$'),
  area            text check (char_length(area) <= 60),
  lat             double precision,
  lng             double precision,
  audience        text check (char_length(audience) <= 40),
  starts_at       timestamptz not null,
  duration_mins   integer not null default 90 check (duration_mins between 15 and 600),
  repeats_weekly  boolean not null default false,
  cancelled       boolean not null default false,
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists hangouts_starts_idx on public.hangouts (starts_at);
alter table public.hangouts enable row level security;

drop policy if exists "Anyone can see hangouts" on public.hangouts;
create policy "Anyone can see hangouts" on public.hangouts for select to anon, authenticated
  using (not cancelled or public.is_admin());
drop policy if exists "Admins add hangouts" on public.hangouts;
create policy "Admins add hangouts" on public.hangouts for insert to authenticated with check (public.is_admin());
drop policy if exists "Admins edit hangouts" on public.hangouts;
create policy "Admins edit hangouts" on public.hangouts for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete hangouts" on public.hangouts;
create policy "Admins delete hangouts" on public.hangouts for delete to authenticated using (public.is_admin());

revoke all on public.hangouts from anon, authenticated;
grant select on public.hangouts to anon, authenticated;
grant insert (title, details, place, postcode, area, audience, starts_at, duration_mins, repeats_weekly) on public.hangouts to authenticated;
grant update (title, details, place, postcode, area, audience, starts_at, duration_mins, repeats_weekly, cancelled) on public.hangouts to authenticated;
grant delete on public.hangouts to authenticated;

-- Coordinates come from the postcode (suburb if it matches), never from users.
create or replace function public.hangouts_set_location()
returns trigger language plpgsql security definer set search_path = '' as $$
declare hit record;
begin
  if new.postcode is null then new.lat := null; new.lng := null; return new; end if;
  select l.locality, l.state, l.lat, l.lng into hit from public.au_localities l
   where l.postcode = new.postcode and lower(l.locality) = lower(split_part(coalesce(new.area, ''), ',', 1)) limit 1;
  if hit is null then
    select min(l.locality) as locality, min(l.state) as state, avg(l.lat) as lat, avg(l.lng) as lng into hit
      from public.au_localities l where l.postcode = new.postcode;
    if hit.lat is null then raise exception 'That postcode isn''t in our Australian postcode list.'; end if;
  else
    new.area := hit.locality || ', ' || hit.state;
  end if;
  new.lat := hit.lat; new.lng := hit.lng;
  return new;
end;
$$;
revoke all on function public.hangouts_set_location() from public, anon, authenticated;
drop trigger if exists hangouts_location on public.hangouts;
create trigger hangouts_location before insert or update of postcode, area on public.hangouts
  for each row execute function public.hangouts_set_location();

-- The next time a hangout happens (weekly ones roll forward a week at a time).
create or replace function public.hangout_next_at(h public.hangouts)
returns timestamptz language sql stable set search_path = '' as $$
  select case
    when h.repeats_weekly and h.starts_at + make_interval(mins => h.duration_mins) < now()
      then h.starts_at + ceil(extract(epoch from (now() - h.starts_at - make_interval(mins => h.duration_mins))) / 604800.0)
                         * interval '7 days'
    else h.starts_at end;
$$;
revoke all on function public.hangout_next_at(public.hangouts) from public, anon, authenticated;

create table if not exists public.hangout_rsvps (
  hangout_id  uuid not null references public.hangouts (id) on delete cascade,
  occurs_on   date not null,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pet_id      uuid references public.pets (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (hangout_id, occurs_on, user_id)
);
alter table public.hangout_rsvps enable row level security;  -- only through the functions below
revoke all on public.hangout_rsvps from anon, authenticated;

-- Upcoming hangouts: soonest first, with how many are going, whether you are,
-- and (for signed-in members) the first few people going.
create or replace function public.upcoming_hangouts(p_postcode text default null, p_max_km integer default null, p_days integer default 21)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare o record;
begin
  select * into o from public.postcode_point(p_postcode);
  return query
    with occ as (
      select h.*, public.hangout_next_at(h) as next_at from public.hangouts h where not h.cancelled
    ), dated as (
      select occ.*, (occ.next_at at time zone 'Australia/Melbourne')::date as occurs_on from occ
    )
    select jsonb_build_object(
      'id', d.id, 'title', d.title, 'details', d.details, 'place', d.place, 'area', d.area, 'postcode', d.postcode,
      'audience', d.audience, 'repeats_weekly', d.repeats_weekly, 'starts_at', d.starts_at, 'next_at', d.next_at,
      'duration_mins', d.duration_mins, 'occurs_on', d.occurs_on,
      'distance_km', case when o.lat is null or d.lat is null then null
                          else greatest(1, round(public.km_between(o.lat, o.lng, d.lat, d.lng))) end,
      'going', (select count(*) from public.hangout_rsvps r where r.hangout_id = d.id and r.occurs_on = d.occurs_on),
      'i_am_going', auth.uid() is not null and exists (
                      select 1 from public.hangout_rsvps r where r.hangout_id = d.id and r.occurs_on = d.occurs_on and r.user_id = auth.uid()),
      'attendees', case when auth.uid() is null then '[]'::jsonb else coalesce((
                      select jsonb_agg(jsonb_build_object('name', a.display_name, 'avatar', a.avatar_path))
                        from (select pr.display_name, pr.avatar_path
                                from public.hangout_rsvps r join public.profiles pr on pr.id = r.user_id
                               where r.hangout_id = d.id and r.occurs_on = d.occurs_on
                                 and not public.is_blocked(auth.uid(), r.user_id)
                               order by r.created_at limit 6) a), '[]'::jsonb) end)
    from dated d
    where d.next_at + make_interval(mins => d.duration_mins) >= now()
      and d.next_at <= now() + make_interval(days => greatest(1, least(coalesce(p_days, 21), 60)))
      and (p_max_km is null or o.lat is null or d.lat is null
           or public.km_between(o.lat, o.lng, d.lat, d.lng) <= p_max_km)
    order by d.next_at, public.km_between(o.lat, o.lng, d.lat, d.lng) nulls last
    limit 50;
end;
$$;

-- Say you're going (or not) to the next time a hangout happens. Returns the new head count.
create or replace function public.set_rsvp(p_hangout uuid, p_going boolean, p_pet uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare h public.hangouts; d date;
begin
  if auth.uid() is null then raise exception 'Log in to say you''re going.'; end if;
  select * into h from public.hangouts where id = p_hangout and not cancelled;
  if h.id is null then raise exception 'That hangout isn''t on any more.'; end if;
  d := (public.hangout_next_at(h) at time zone 'Australia/Melbourne')::date;
  if p_pet is not null and not exists (select 1 from public.pets where id = p_pet and owner_id = auth.uid()) then
    p_pet := null;
  end if;
  if p_going then
    insert into public.hangout_rsvps (hangout_id, occurs_on, user_id, pet_id) values (h.id, d, auth.uid(), p_pet)
    on conflict (hangout_id, occurs_on, user_id) do update set pet_id = excluded.pet_id;
  else
    delete from public.hangout_rsvps where hangout_id = h.id and occurs_on = d and user_id = auth.uid();
  end if;
  return (select count(*)::int from public.hangout_rsvps where hangout_id = h.id and occurs_on = d);
end;
$$;

revoke all on function public.upcoming_hangouts(text, integer, integer) from public;
revoke all on function public.set_rsvp(uuid, boolean, uuid) from public, anon;
grant execute on function public.upcoming_hangouts(text, integer, integer) to anon, authenticated;
grant execute on function public.set_rsvp(uuid, boolean, uuid) to authenticated;

-- ════════════════════════════ Clubs ════════════════════════════
create table if not exists public.clubs (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 3 and 40),
  description  text check (char_length(description) <= 200),
  area         text check (char_length(area) <= 60),
  color        text not null default 'ball' check (color in ('ball', 'pink', 'sky', 'lilac')),
  created_by   uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);
alter table public.clubs enable row level security;
drop policy if exists "Anyone can see clubs" on public.clubs;
create policy "Anyone can see clubs" on public.clubs for select to anon, authenticated using (true);
drop policy if exists "Admins add clubs" on public.clubs;
create policy "Admins add clubs" on public.clubs for insert to authenticated with check (public.is_admin());
drop policy if exists "Admins edit clubs" on public.clubs;
create policy "Admins edit clubs" on public.clubs for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete clubs" on public.clubs;
create policy "Admins delete clubs" on public.clubs for delete to authenticated using (public.is_admin());
revoke all on public.clubs from anon, authenticated;
grant select on public.clubs to anon, authenticated;
grant insert (name, description, area, color) on public.clubs to authenticated;
grant update (name, description, area, color) on public.clubs to authenticated;
grant delete on public.clubs to authenticated;

create table if not exists public.club_members (
  club_id    uuid not null references public.clubs (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (club_id, user_id)
);
alter table public.club_members enable row level security;
drop policy if exists "See your own memberships" on public.club_members;
create policy "See your own memberships" on public.club_members for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Join clubs" on public.club_members;
create policy "Join clubs" on public.club_members for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "Leave clubs" on public.club_members;
create policy "Leave clubs" on public.club_members for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.club_members from anon, authenticated;
grant select, delete on public.club_members to authenticated;
grant insert (club_id) on public.club_members to authenticated;

create or replace function public.list_clubs()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'area', c.area, 'color', c.color,
    'members', (select count(*) from public.club_members m where m.club_id = c.id),
    'joined', auth.uid() is not null and exists (select 1 from public.club_members m where m.club_id = c.id and m.user_id = auth.uid()))
  from public.clubs c order by c.created_at;
$$;
revoke all on function public.list_clubs() from public;
grant execute on function public.list_clubs() to anon, authenticated;

-- ════════════════════════════ Analytics: new steps ════════════════════════════
alter table public.events drop constraint if exists events_name_check;
alter table public.events add constraint events_name_check check (name in (
  'visit', 'swipe_open', 'signup_start', 'signup_done', 'login', 'pet_added', 'like', 'match',
  'message_sent', 'app_open', 'rsvp', 'club_join', 'profile_photo'));

-- ════════════════════════════ Owner's views ════════════════════════════
create or replace view public.hangout_rsvp_review with (security_invoker = true) as
  select h.title, r.occurs_on, count(*) as going
    from public.hangout_rsvps r join public.hangouts h on h.id = r.hangout_id
   group by h.title, r.occurs_on order by r.occurs_on desc;
revoke all on public.hangout_rsvp_review from anon, authenticated;
