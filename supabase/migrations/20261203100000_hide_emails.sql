-- Fetch my Match: owners never see each other's email addresses.
-- Matched owners talk only through the built-in chat.
-- Safe to run more than once.

-- Old versions returned the other owner's email; drop them so the new
-- definitions (different columns) can replace them.
drop function if exists public.my_matches();
drop function if exists public.my_conversations();

-- The caller's matches: pet details and the other owner's first name only.
create function public.my_matches()
returns table (
  my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text,
  their_area text, their_photo_path text, their_owner_name text,
  matched_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed, theirs.area,
         (select ph.path from public.pet_photos ph where ph.pet_id = theirs.id order by ph.position, ph.created_at limit 1),
         pr.display_name, m.created_at
  from public.matches m
  join public.pets mine   on mine.id in (m.pet_a, m.pet_b) and mine.owner_id = auth.uid()
  join public.pets theirs on theirs.id in (m.pet_a, m.pet_b) and theirs.id <> mine.id
  left join public.profiles pr on pr.id = theirs.owner_id
  where not theirs.hidden and not public.is_blocked(auth.uid(), theirs.owner_id)
  order by m.created_at desc;
$$;

-- Every conversation the caller is in: last message and unread count. No emails.
create function public.my_conversations()
returns table (
  match_id uuid, my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text, their_area text,
  their_photo_path text, their_owner_name text, matched_at timestamptz,
  last_body text, last_at timestamptz, last_mine boolean, unread integer
)
language sql stable security definer set search_path = '' as $$
  select m.id, mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed, theirs.area,
         (select ph.path from public.pet_photos ph where ph.pet_id = theirs.id order by ph.position, ph.created_at limit 1),
         pr.display_name, m.created_at,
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

revoke all on function public.my_matches()       from public, anon;
revoke all on function public.my_conversations() from public, anon;
grant execute on function public.my_matches()       to authenticated;
grant execute on function public.my_conversations() to authenticated;
