-- Fetch my Match: complete database.
-- Applied automatically by Supabase's GitHub integration, or paste into SQL Editor → Run.
-- Safe to run more than once.

-- ════════════════════════════ Helpers ════════════════════════════
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ════════════════════════════ Profiles ════════════════════════════
-- One row per account. Created automatically when someone signs up.
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text check (char_length(display_name) <= 40),
  created_at    timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop policy if exists "Read own profile" on public.profiles;
create policy "Read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Update own profile" on public.profiles;
create policy "Update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), 40))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ════════════════════════════ Pets ════════════════════════════
create table if not exists public.pets (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  species     text not null check (species in ('Dog', 'Cat', 'Rabbit', 'Bird', 'Other')),
  breed       text check (char_length(breed) <= 40),
  age         text check (char_length(age) <= 20),
  tag         text check (char_length(tag) <= 30),
  bio         text check (char_length(bio) <= 300),
  looking     text[] not null check (
                cardinality(looking) between 1 and 3
                and looking <@ array['Playmates', 'Lovers', 'Walk buddies']::text[]
              ),
  area        text check (char_length(area) <= 40),
  hidden      boolean not null default false,   -- set by moderation, never by owners
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists pets_created_at_idx on public.pets (created_at desc);
create index if not exists pets_owner_idx on public.pets (owner_id);
alter table public.pets enable row level security;

drop policy if exists "See visible pets and your own" on public.pets;
create policy "See visible pets and your own" on public.pets
  for select to anon, authenticated
  using (not hidden or owner_id = (select auth.uid()));
drop policy if exists "Add your own pets" on public.pets;
create policy "Add your own pets" on public.pets
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Edit your own pets" on public.pets;
create policy "Edit your own pets" on public.pets
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Delete your own pets" on public.pets;
create policy "Delete your own pets" on public.pets
  for delete to authenticated using (owner_id = (select auth.uid()));

revoke all on public.pets from anon, authenticated;
grant select on public.pets to anon, authenticated;
grant insert (name, species, breed, age, tag, bio, looking, area) on public.pets to authenticated;
grant update (name, species, breed, age, tag, bio, looking, area) on public.pets to authenticated;
grant delete on public.pets to authenticated;

drop trigger if exists pets_touch on public.pets;
create trigger pets_touch before update on public.pets
  for each row execute function public.touch_updated_at();

create or replace function public.limit_pets_per_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.pets where owner_id = new.owner_id) >= 5 then
    raise exception 'Each account can list up to 5 pets.';
  end if;
  return new;
end;
$$;
drop trigger if exists pets_limit on public.pets;
create trigger pets_limit before insert on public.pets
  for each row execute function public.limit_pets_per_owner();

-- ════════════════════════════ Pet photos ════════════════════════════
-- Up to 6 per pet. The photo with the lowest position is the cover.
create table if not exists public.pet_photos (
  id          uuid primary key default gen_random_uuid(),
  pet_id      uuid not null references public.pets (id) on delete cascade,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  path        text not null unique check (char_length(path) <= 200),
  position    smallint not null default 0 check (position between 0 and 5),
  created_at  timestamptz not null default now()
);
create index if not exists pet_photos_pet_idx on public.pet_photos (pet_id, position);
alter table public.pet_photos enable row level security;

drop policy if exists "See photos of visible pets" on public.pet_photos;
create policy "See photos of visible pets" on public.pet_photos
  for select to anon, authenticated
  using (exists (
    select 1 from public.pets p
    where p.id = pet_id and (not p.hidden or p.owner_id = (select auth.uid()))
  ));
drop policy if exists "Add photos to your own pets" on public.pet_photos;
create policy "Add photos to your own pets" on public.pet_photos
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and path like (select auth.uid())::text || '/%'
    and exists (select 1 from public.pets p where p.id = pet_id and p.owner_id = (select auth.uid()))
  );
drop policy if exists "Delete photos of your own pets" on public.pet_photos;
create policy "Delete photos of your own pets" on public.pet_photos
  for delete to authenticated using (owner_id = (select auth.uid()));

revoke all on public.pet_photos from anon, authenticated;
grant select on public.pet_photos to anon, authenticated;
grant insert (pet_id, path, position) on public.pet_photos to authenticated;
grant delete on public.pet_photos to authenticated;

create or replace function public.limit_photos_per_pet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.pet_photos where pet_id = new.pet_id) >= 6 then
    raise exception 'Each pet can have up to 6 photos.';
  end if;
  return new;
end;
$$;
drop trigger if exists photos_limit on public.pet_photos;
create trigger photos_limit before insert on public.pet_photos
  for each row execute function public.limit_photos_per_pet();

-- Reorder a pet's photos: p_ids in the new order (first = cover).
create or replace function public.set_photo_order(p_pet uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pets where id = p_pet and owner_id = auth.uid()) then
    raise exception 'You can only reorder photos of your own pets.';
  end if;
  update public.pet_photos ph
     set position = o.ord - 1
    from unnest(p_ids) with ordinality as o (id, ord)
   where ph.id = o.id and ph.pet_id = p_pet and o.ord <= 6;
end;
$$;

-- ════════════════════════════ Blocks and reports ════════════════════════════
create table if not exists public.blocks (
  blocker_id  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  blocked_id  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocks enable row level security;
drop policy if exists "See your own blocks" on public.blocks;
create policy "See your own blocks" on public.blocks
  for select to authenticated using (blocker_id = (select auth.uid()));
drop policy if exists "Remove your own blocks" on public.blocks;
create policy "Remove your own blocks" on public.blocks
  for delete to authenticated using (blocker_id = (select auth.uid()));
revoke all on public.blocks from anon, authenticated;
grant select, delete on public.blocks to authenticated;

create or replace function public.is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  );
$$;
revoke all on function public.is_blocked(uuid, uuid) from public, anon, authenticated;

create table if not exists public.reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid default auth.uid() references auth.users (id) on delete set null,
  pet_id       uuid not null references public.pets (id) on delete cascade,
  reason       text not null check (reason in
                 ('Fake or spam', 'Inappropriate photo', 'Animal welfare concern', 'Harassment', 'Other')),
  details      text check (char_length(details) <= 500),
  created_at   timestamptz not null default now(),
  unique (reporter_id, pet_id)
);
alter table public.reports enable row level security;
drop policy if exists "File reports" on public.reports;
create policy "File reports" on public.reports
  for insert to authenticated with check (reporter_id = (select auth.uid()));
revoke all on public.reports from anon, authenticated;
grant insert (pet_id, reason, details) on public.reports to authenticated;

-- Three different people reporting a pet hides it until you review it.
create or replace function public.auto_hide_reported()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(distinct reporter_id) from public.reports where pet_id = new.pet_id) >= 3 then
    update public.pets set hidden = true where id = new.pet_id;
  end if;
  return new;
end;
$$;
drop trigger if exists reports_auto_hide on public.reports;
create trigger reports_auto_hide after insert on public.reports
  for each row execute function public.auto_hide_reported();

-- ════════════════════════════ Swipes and matches ════════════════════════════
create table if not exists public.swipes (
  from_pet    uuid not null references public.pets (id) on delete cascade,
  to_pet      uuid not null references public.pets (id) on delete cascade,
  liked       boolean not null,
  created_at  timestamptz not null default now(),
  primary key (from_pet, to_pet),
  check (from_pet <> to_pet)
);
create index if not exists swipes_to_idx on public.swipes (to_pet, from_pet);
alter table public.swipes enable row level security;
drop policy if exists "See your own pets' swipes" on public.swipes;
create policy "See your own pets' swipes" on public.swipes
  for select to authenticated
  using (exists (select 1 from public.pets p where p.id = from_pet and p.owner_id = (select auth.uid())));
revoke all on public.swipes from anon, authenticated;
grant select on public.swipes to authenticated;

create table if not exists public.matches (
  pet_a       uuid not null references public.pets (id) on delete cascade,
  pet_b       uuid not null references public.pets (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (pet_a, pet_b),
  check (pet_a < pet_b)
);
alter table public.matches enable row level security;  -- read only through my_matches()
revoke all on public.matches from anon, authenticated;

-- Like or pass. Returns true when the two pets now match.
create or replace function public.swipe(p_from uuid, p_to uuid, p_liked boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  them uuid;
begin
  if not exists (select 1 from public.pets where id = p_from and owner_id = auth.uid() and not hidden) then
    raise exception 'You can only swipe as your own pet.';
  end if;
  select owner_id into them from public.pets where id = p_to and not hidden;
  if them is null or them = auth.uid() then
    raise exception 'That pet is not available.';
  end if;
  if (select count(*) from public.swipes
       where from_pet = p_from and created_at > now() - interval '1 day') >= 300 then
    raise exception 'Daily swipe limit reached. Come back tomorrow.';
  end if;

  insert into public.swipes (from_pet, to_pet, liked)
  values (p_from, p_to, p_liked)
  on conflict (from_pet, to_pet) do update set liked = excluded.liked, created_at = now();

  if p_liked
     and not public.is_blocked(auth.uid(), them)
     and exists (select 1 from public.swipes where from_pet = p_to and to_pet = p_from and liked) then
    insert into public.matches (pet_a, pet_b)
    values (least(p_from, p_to), greatest(p_from, p_to))
    on conflict do nothing;
    return true;
  end if;

  if not p_liked then
    delete from public.matches where pet_a = least(p_from, p_to) and pet_b = greatest(p_from, p_to);
  end if;
  return false;
end;
$$;

-- The caller's matches, with the other owner's contact. Only matched owners see it.
create or replace function public.my_matches()
returns table (
  my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text,
  their_area text, their_photo_path text, their_owner_name text, their_email text,
  matched_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed, theirs.area,
         (select ph.path from public.pet_photos ph where ph.pet_id = theirs.id order by ph.position, ph.created_at limit 1),
         pr.display_name, u.email::text, m.created_at
  from public.matches m
  join public.pets mine   on mine.id in (m.pet_a, m.pet_b) and mine.owner_id = auth.uid()
  join public.pets theirs on theirs.id in (m.pet_a, m.pet_b) and theirs.id <> mine.id
  join auth.users u       on u.id = theirs.owner_id
  left join public.profiles pr on pr.id = theirs.owner_id
  where not theirs.hidden and not public.is_blocked(auth.uid(), theirs.owner_id)
  order by m.created_at desc;
$$;

-- Undo a match from your side.
create or replace function public.unmatch(p_mine uuid, p_theirs uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pets where id = p_mine and owner_id = auth.uid()) then
    raise exception 'You can only unmatch your own pets.';
  end if;
  delete from public.matches where pet_a = least(p_mine, p_theirs) and pet_b = greatest(p_mine, p_theirs);
  update public.swipes set liked = false where from_pet = p_mine and to_pet = p_theirs;
end;
$$;

-- Block the owner of a pet: removes every match between you and hides their pets from you.
create or replace function public.block_pet_owner(p_pet uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  them uuid;
begin
  select owner_id into them from public.pets where id = p_pet;
  if them is null or them = auth.uid() then
    raise exception 'That pet is not available.';
  end if;
  insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), them) on conflict do nothing;
  delete from public.matches m
   using public.pets a, public.pets b
   where a.id = m.pet_a and b.id = m.pet_b
     and ((a.owner_id = auth.uid() and b.owner_id = them) or (a.owner_id = them and b.owner_id = auth.uid()));
end;
$$;

-- Delete the caller's account and everything attached to it.
-- The site removes the account's photo files from storage first.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

-- Only signed-in people may call these.
revoke all on function public.swipe(uuid, uuid, boolean)       from public, anon;
revoke all on function public.my_matches()                     from public, anon;
revoke all on function public.unmatch(uuid, uuid)              from public, anon;
revoke all on function public.block_pet_owner(uuid)            from public, anon;
revoke all on function public.delete_my_account()              from public, anon;
revoke all on function public.set_photo_order(uuid, uuid[])    from public, anon;
grant execute on function public.swipe(uuid, uuid, boolean)    to authenticated;
grant execute on function public.my_matches()                  to authenticated;
grant execute on function public.unmatch(uuid, uuid)           to authenticated;
grant execute on function public.block_pet_owner(uuid)         to authenticated;
grant execute on function public.delete_my_account()           to authenticated;
grant execute on function public.set_photo_order(uuid, uuid[]) to authenticated;
-- Trigger functions are never called directly.
revoke all on function public.handle_new_user()       from public, anon, authenticated;
revoke all on function public.limit_pets_per_owner()  from public, anon, authenticated;
revoke all on function public.limit_photos_per_pet()  from public, anon, authenticated;
revoke all on function public.auto_hide_reported()    from public, anon, authenticated;
revoke all on function public.touch_updated_at()      from public, anon, authenticated;

-- ════════════════════════════ Owner's view ════════════════════════════
-- Every pet with its owner's email. Dashboard / SQL editor only.
create or replace view public.signups with (security_invoker = true) as
  select p.created_at, p.name as pet_name, p.species, p.breed, p.area, p.looking, p.hidden,
         u.email, pr.display_name,
         (select count(*) from public.reports r where r.pet_id = p.id) as reports
  from public.pets p
  join auth.users u on u.id = p.owner_id
  left join public.profiles pr on pr.id = p.owner_id
  order by p.created_at desc;
revoke all on public.signups from anon, authenticated;

-- ════════════════════════════ Photo storage ════════════════════════════
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pet-photos', 'pet-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Upload pet photos to your own folder" on storage.objects;
create policy "Upload pet photos to your own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
-- Storage needs owners to be able to see their own files before it lets them delete them.
drop policy if exists "See your own pet photo files" on storage.objects;
create policy "See your own pet photo files" on storage.objects
  for select to authenticated
  using (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Delete your own pet photos" on storage.objects;
create policy "Delete your own pet photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ════════════════════════════ Live updates ════════════════════════════
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pets') then
    alter publication supabase_realtime add table public.pets;
  end if;
end;
$$;
