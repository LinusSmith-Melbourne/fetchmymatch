-- Fetch my Match — database setup.
-- Paste this whole file into Supabase: SQL Editor → New query → Run.
-- It is safe to run again; it skips things that already exist.

-- ───────────────────────── Pets (shown to everyone) ─────────────────────────
create table if not exists public.pets (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  species     text not null check (species in ('Dog', 'Cat', 'Rabbit', 'Bird', 'Other')),
  breed       text check (char_length(breed) <= 40),
  age         text check (char_length(age) <= 20),
  tag         text check (char_length(tag) <= 30),
  looking     text[] not null check (
                cardinality(looking) between 1 and 3
                and looking <@ array['Playmates', 'Lovers', 'Walk buddies']::text[]
              ),
  area        text check (char_length(area) <= 40),
  photo_path  text check (char_length(photo_path) <= 200),
  created_at  timestamptz not null default now()
);

create index if not exists pets_created_at_idx on public.pets (created_at desc);
create index if not exists pets_owner_idx on public.pets (owner_id);

alter table public.pets enable row level security;

drop policy if exists "Anyone can see pets" on public.pets;
create policy "Anyone can see pets" on public.pets
  for select to anon, authenticated
  using (true);

drop policy if exists "Owners add their own pets" on public.pets;
create policy "Owners add their own pets" on public.pets
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (photo_path is null or photo_path like auth.uid()::text || '/%')
  );

drop policy if exists "Owners remove their own pets" on public.pets;
create policy "Owners remove their own pets" on public.pets
  for delete to authenticated
  using (owner_id = auth.uid());

-- Cap each account at 5 pets (slows down spam).
create or replace function public.limit_pets_per_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.pets where owner_id = new.owner_id) >= 5 then
    raise exception 'Each account can list up to 5 pets.';
  end if;
  return new;
end;
$$;

drop trigger if exists pets_limit on public.pets;
create trigger pets_limit
  before insert on public.pets
  for each row execute function public.limit_pets_per_owner();

-- ─────────────────── Contacts (private: only you, in the dashboard) ───────────────────
create table if not exists public.contacts (
  pet_id      uuid primary key references public.pets (id) on delete cascade,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email       text not null check (char_length(email) <= 120 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  created_at  timestamptz not null default now()
);

alter table public.contacts enable row level security;

-- Visitors may add the email for their own pet, but there is NO select policy:
-- nobody can read emails through the website. You see them in the Supabase dashboard.
drop policy if exists "Owners add their own contact" on public.contacts;
create policy "Owners add their own contact" on public.contacts
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.pets p where p.id = pet_id and p.owner_id = auth.uid())
  );

-- Handy view for you: every sign-up with its email (dashboard / SQL editor only).
create or replace view public.signups
with (security_invoker = true) as
  select p.created_at, p.name as pet_name, p.species, p.breed, p.area, p.looking, c.email
  from public.pets p
  left join public.contacts c on c.pet_id = p.id
  order by p.created_at desc;

revoke all on public.signups from anon, authenticated;

-- ───────────────────────── Photos (public bucket) ─────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pet-photos', 'pet-photos', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Owners upload pet photos to their own folder" on storage.objects;
create policy "Owners upload pet photos to their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Owners delete their own pet photos" on storage.objects;
create policy "Owners delete their own pet photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pet-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ───────────────────────── Live updates ─────────────────────────
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pets'
  ) then
    alter publication supabase_realtime add table public.pets;
  end if;
end;
$$;

-- ───────────────────────── Swipes and matches ─────────────────────────
-- Every like or pass one pet gives another. Written only through swipe() below.
create table if not exists public.swipes (
  from_pet    uuid not null references public.pets (id) on delete cascade,
  to_pet      uuid not null references public.pets (id) on delete cascade,
  liked       boolean not null,
  created_at  timestamptz not null default now(),
  primary key (from_pet, to_pet),
  check (from_pet <> to_pet)
);

alter table public.swipes enable row level security;

drop policy if exists "Owners see their own pets' swipes" on public.swipes;
create policy "Owners see their own pets' swipes" on public.swipes
  for select to authenticated
  using (exists (select 1 from public.pets p where p.id = from_pet and p.owner_id = auth.uid()));

-- A match is two pets that liked each other. pet_a is always the smaller id.
-- No policies: owners read their matches only through my_matches().
create table if not exists public.matches (
  pet_a       uuid not null references public.pets (id) on delete cascade,
  pet_b       uuid not null references public.pets (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (pet_a, pet_b),
  check (pet_a < pet_b)
);

alter table public.matches enable row level security;

-- Record a like or pass. Returns true when it makes a new or existing match.
create or replace function public.swipe(p_from uuid, p_to uuid, p_liked boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.pets where id = p_from and owner_id = auth.uid()) then
    raise exception 'You can only swipe as your own pet.';
  end if;
  if not exists (select 1 from public.pets where id = p_to and owner_id <> auth.uid()) then
    raise exception 'That pet is not available.';
  end if;

  insert into public.swipes (from_pet, to_pet, liked)
  values (p_from, p_to, p_liked)
  on conflict (from_pet, to_pet) do update set liked = excluded.liked, created_at = now();

  if p_liked and exists (
    select 1 from public.swipes where from_pet = p_to and to_pet = p_from and liked
  ) then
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

revoke all on function public.swipe(uuid, uuid, boolean) from public, anon;
grant execute on function public.swipe(uuid, uuid, boolean) to authenticated;

-- The caller's matches, with the other owner's email. Only matched owners ever see an email.
create or replace function public.my_matches()
returns table (
  my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text,
  their_area text, their_photo_path text, their_email text, matched_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed,
         theirs.area, theirs.photo_path, c.email, m.created_at
  from public.matches m
  join public.pets mine
    on mine.id in (m.pet_a, m.pet_b) and mine.owner_id = auth.uid()
  join public.pets theirs
    on theirs.id in (m.pet_a, m.pet_b) and theirs.id <> mine.id
  left join public.contacts c on c.pet_id = theirs.id
  order by m.created_at desc;
$$;

revoke all on function public.my_matches() from public, anon;
grant execute on function public.my_matches() to authenticated;
