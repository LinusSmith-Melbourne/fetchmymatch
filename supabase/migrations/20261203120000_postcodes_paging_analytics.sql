-- Fetch my Match: Australian postcodes and distance, server-side paging,
-- photo thumbnails and anonymous funnel analytics.
-- Postcode data: supabase/seed/au_localities.sql (GeoNames, CC BY 4.0).
-- Safe to run more than once.

-- ════════════════════════════ Postcodes ════════════════════════════
create table if not exists public.au_localities (
  postcode  text not null check (postcode ~ '^[0-9]{4}$'),
  locality  text not null,
  state     text not null,
  lat       double precision not null,
  lng       double precision not null,
  primary key (postcode, locality)
);
alter table public.au_localities enable row level security;
drop policy if exists "Anyone can look up postcodes" on public.au_localities;
create policy "Anyone can look up postcodes" on public.au_localities for select to anon, authenticated using (true);
revoke all on public.au_localities from anon, authenticated;
grant select on public.au_localities to anon, authenticated;

-- Centre of a postcode (average of its suburbs).
create or replace function public.postcode_point(p_postcode text, out lat double precision, out lng double precision)
language sql stable set search_path = '' as $$
  select avg(l.lat), avg(l.lng) from public.au_localities l where l.postcode = p_postcode;
$$;

-- Great-circle distance in km.
create or replace function public.km_between(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = '' as $$
  select case when lat1 is null or lat2 is null then null else
    6371 * 2 * asin(sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
    )) end;
$$;

-- Pets get a postcode; coordinates are filled in by the database, never by users.
alter table public.pets add column if not exists postcode text check (postcode ~ '^[0-9]{4}$');
alter table public.pets add column if not exists lat double precision;
alter table public.pets add column if not exists lng double precision;
create index if not exists pets_postcode_idx on public.pets (postcode);

create or replace function public.pets_set_location()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  hit record;
begin
  if new.postcode is null then
    new.lat := null; new.lng := null;
    return new;
  end if;
  -- the suburb the owner picked, else the centre of the postcode
  select l.locality, l.state, l.lat, l.lng into hit
    from public.au_localities l
   where l.postcode = new.postcode
     and lower(l.locality) = lower(split_part(coalesce(new.area, ''), ',', 1))
   limit 1;
  if hit is null then
    select (array_agg(l.locality order by l.locality))[1] as locality, min(l.state) as state,
           avg(l.lat) as lat, avg(l.lng) as lng
      into hit from public.au_localities l where l.postcode = new.postcode;
    if hit.lat is null then
      raise exception 'That postcode isn''t in our Australian postcode list.';
    end if;
    if coalesce(btrim(new.area), '') = '' then new.area := hit.locality || ', ' || hit.state; end if;
  else
    new.area := hit.locality || ', ' || hit.state;
  end if;
  new.lat := hit.lat; new.lng := hit.lng;
  return new;
end;
$$;
revoke all on function public.pets_set_location() from public, anon, authenticated;
drop trigger if exists pets_location on public.pets;
create trigger pets_location before insert or update of postcode, area on public.pets
  for each row execute function public.pets_set_location();

grant insert (name, species, breed, age, tag, bio, looking, area, postcode) on public.pets to authenticated;
grant update (name, species, breed, age, tag, bio, looking, area, postcode) on public.pets to authenticated;

-- ════════════════════════════ Thumbnails ════════════════════════════
alter table public.pet_photos add column if not exists thumb_path text check (char_length(thumb_path) <= 200);
grant insert (pet_id, path, position, thumb_path) on public.pet_photos to authenticated;
drop policy if exists "Add photos to your own pets" on public.pet_photos;
create policy "Add photos to your own pets" on public.pet_photos
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and path like (select auth.uid())::text || '/%'
    and (thumb_path is null or thumb_path like (select auth.uid())::text || '/%')
    and exists (select 1 from public.pets p where p.id = pet_id and p.owner_id = (select auth.uid()))
  );

-- ════════════════════════════ Pages of pets ════════════════════════════
-- One shape for every pet list: card fields, photos (ordered) and distance.
create or replace function public.pet_json(p public.pets, p_lat double precision, p_lng double precision)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'owner_id', p.owner_id, 'name', p.name, 'species', p.species, 'breed', p.breed,
    'age', p.age, 'tag', p.tag, 'bio', p.bio, 'looking', p.looking, 'area', p.area,
    'postcode', p.postcode, 'hidden', p.hidden, 'created_at', p.created_at,
    'distance_km', case when p_lat is null or p.lat is null then null
                        else greatest(1, round(public.km_between(p_lat, p_lng, p.lat, p.lng))) end,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'thumb_path', ph.thumb_path)
                                         order by ph.position, ph.created_at)
                        from public.pet_photos ph where ph.pet_id = p.id), '[]'::jsonb));
$$;

-- Browse: newest first, or nearest first when a postcode is given.
create or replace function public.browse_pets(
  p_postcode text default null, p_max_km integer default null, p_looking text default null,
  p_exclude uuid[] default '{}', p_limit integer default 24, p_offset integer default 0)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o record;
begin
  select * into o from public.postcode_point(p_postcode);
  return query
    select public.pet_json(p, o.lat, o.lng)
      from public.pets p
     where not p.hidden
       and (auth.uid() is null or not public.is_blocked(auth.uid(), p.owner_id))
       and (p_looking is null or p_looking = any (p.looking))
       and not (p.id = any (coalesce(p_exclude, '{}')))
       and (p_max_km is null or o.lat is null or p.lat is null
            or public.km_between(o.lat, o.lng, p.lat, p.lng) <= p_max_km)
     order by case when o.lat is null then null else public.km_between(o.lat, o.lng, p.lat, p.lng) end asc nulls last,
              p.created_at desc
     limit least(greatest(p_limit, 1), 60) offset greatest(p_offset, 0);
end;
$$;

-- The swipe deck for one of the caller's pets: unseen, compatible, nearest first.
create or replace function public.swipe_deck(p_pet uuid, p_max_km integer default null, p_limit integer default 20)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.pets;
begin
  select * into me from public.pets where id = p_pet and owner_id = auth.uid();
  if me.id is null then
    raise exception 'You can only swipe as your own pet.';
  end if;
  return query
    select public.pet_json(p, me.lat, me.lng)
      from public.pets p
     where p.owner_id <> auth.uid()
       and not p.hidden
       and p.looking && me.looking
       and not public.is_blocked(auth.uid(), p.owner_id)
       and not exists (select 1 from public.swipes s where s.from_pet = me.id and s.to_pet = p.id)
       and (p_max_km is null or me.lat is null or p.lat is null
            or public.km_between(me.lat, me.lng, p.lat, p.lng) <= p_max_km)
     order by public.km_between(me.lat, me.lng, p.lat, p.lng) asc nulls last, p.created_at desc
     limit least(greatest(p_limit, 1), 50);
end;
$$;

revoke all on function public.pet_json(public.pets, double precision, double precision) from public, anon, authenticated;
revoke all on function public.browse_pets(text, integer, text, uuid[], integer, integer) from public;
revoke all on function public.swipe_deck(uuid, integer, integer) from public, anon;
grant execute on function public.browse_pets(text, integer, text, uuid[], integer, integer) to anon, authenticated;
grant execute on function public.swipe_deck(uuid, integer, integer) to authenticated;
grant execute on function public.postcode_point(text) to anon, authenticated;
grant execute on function public.km_between(double precision, double precision, double precision, double precision) to anon, authenticated;

-- ════════════════════════════ Anonymous funnel analytics ════════════════════════════
-- No names, emails or IP addresses: a random id per browser and the step reached.
create table if not exists public.events (
  id          bigint generated always as identity primary key,
  name        text not null check (name in ('visit', 'swipe_open', 'signup_start', 'signup_done', 'login',
                                            'pet_added', 'like', 'match', 'message_sent', 'app_open')),
  session_id  text not null check (session_id ~ '^[A-Za-z0-9-]{8,40}$'),
  platform    text not null default 'web' check (platform in ('web', 'pwa', 'ios', 'android')),
  created_at  timestamptz not null default now()
);
create index if not exists events_created_idx on public.events (created_at);
create index if not exists events_session_idx on public.events (session_id, created_at);
alter table public.events enable row level security;
drop policy if exists "Anyone can record a step" on public.events;
create policy "Anyone can record a step" on public.events for insert to anon, authenticated with check (true);
revoke all on public.events from anon, authenticated;
grant insert (name, session_id, platform) on public.events to anon, authenticated;

create or replace function public.limit_events()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.events
       where session_id = new.session_id and created_at > now() - interval '1 hour') >= 120 then
    return null;  -- silently drop floods
  end if;
  return new;
end;
$$;
revoke all on function public.limit_events() from public, anon, authenticated;
drop trigger if exists events_limit on public.events;
create trigger events_limit before insert on public.events for each row execute function public.limit_events();

-- Your funnel for the last 30 days (dashboard / SQL editor: select * from funnel;)
create or replace view public.funnel with (security_invoker = true) as
  select name as step, count(distinct session_id) as people, count(*) as times
    from public.events
   where created_at > now() - interval '30 days'
   group by name
   order by array_position(array['visit','swipe_open','signup_start','signup_done','login','pet_added','like','match','message_sent','app_open'], name);
revoke all on public.funnel from anon, authenticated;
