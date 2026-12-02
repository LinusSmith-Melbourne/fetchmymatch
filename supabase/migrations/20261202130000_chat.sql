-- Fetch my Match: chat between matched owners.
-- Every match has one conversation. Unmatching or blocking deletes the match,
-- which deletes its messages too, so the chat closes for both owners.
-- Safe to run more than once.

-- ════════════════════════════ Conversation id on matches ════════════════════════════
alter table public.matches add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists matches_id_key on public.matches (id);

-- Is the caller one of the two owners in this match?
create or replace function public.is_match_member(p_match uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.matches m
    join public.pets p on p.id in (m.pet_a, m.pet_b)
    where m.id = p_match and p.owner_id = auth.uid()
  );
$$;
revoke all on function public.is_match_member(uuid) from public, anon;
grant execute on function public.is_match_member(uuid) to authenticated;

-- ════════════════════════════ Messages ════════════════════════════
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  match_id    uuid not null references public.matches (id) on delete cascade,
  sender_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists messages_match_idx on public.messages (match_id, id);
create index if not exists messages_sender_idx on public.messages (sender_id, created_at);
alter table public.messages enable row level security;

drop policy if exists "Members read their conversation" on public.messages;
create policy "Members read their conversation" on public.messages
  for select to authenticated using (public.is_match_member(match_id));
drop policy if exists "Members write to their conversation" on public.messages;
create policy "Members write to their conversation" on public.messages
  for insert to authenticated
  with check (sender_id = (select auth.uid()) and public.is_match_member(match_id));

revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;
grant insert (match_id, body) on public.messages to authenticated;
-- No update or delete: messages can't be edited or removed by users.

-- Slow down floods: at most 30 messages a minute per person.
create or replace function public.limit_message_rate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.messages
       where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'You''re sending messages too fast. Wait a moment.';
  end if;
  return new;
end;
$$;
revoke all on function public.limit_message_rate() from public, anon, authenticated;
drop trigger if exists messages_rate on public.messages;
create trigger messages_rate before insert on public.messages
  for each row execute function public.limit_message_rate();

-- ════════════════════════════ Read markers (unread badges) ════════════════════════════
create table if not exists public.match_reads (
  match_id      uuid not null references public.matches (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  last_read_id  bigint not null default 0,
  primary key (match_id, user_id)
);
alter table public.match_reads enable row level security;  -- written only through mark_read()
revoke all on public.match_reads from anon, authenticated;

create or replace function public.mark_read(p_match uuid, p_last bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_match_member(p_match) then
    raise exception 'That conversation is closed.';
  end if;
  insert into public.match_reads (match_id, user_id, last_read_id)
  values (p_match, auth.uid(), p_last)
  on conflict (match_id, user_id)
  do update set last_read_id = greatest(public.match_reads.last_read_id, excluded.last_read_id);
end;
$$;

-- ════════════════════════════ Conversation list ════════════════════════════
-- Every conversation the caller is in, newest activity first, with the other
-- owner's contact, the last message and how many messages are unread.
create or replace function public.my_conversations()
returns table (
  match_id uuid, my_pet_id uuid, my_pet_name text,
  their_pet_id uuid, their_pet_name text, their_species text, their_breed text, their_area text,
  their_photo_path text, their_owner_name text, their_email text, matched_at timestamptz,
  last_body text, last_at timestamptz, last_mine boolean, unread integer
)
language sql stable security definer set search_path = '' as $$
  select m.id, mine.id, mine.name,
         theirs.id, theirs.name, theirs.species, theirs.breed, theirs.area,
         (select ph.path from public.pet_photos ph where ph.pet_id = theirs.id order by ph.position, ph.created_at limit 1),
         pr.display_name, u.email::text, m.created_at,
         last.body, last.created_at, last.sender_id = auth.uid(),
         (select count(*)::int from public.messages x
           where x.match_id = m.id and x.sender_id <> auth.uid()
             and x.id > coalesce((select r.last_read_id from public.match_reads r
                                   where r.match_id = m.id and r.user_id = auth.uid()), 0))
  from public.matches m
  join public.pets mine   on mine.id in (m.pet_a, m.pet_b) and mine.owner_id = auth.uid()
  join public.pets theirs on theirs.id in (m.pet_a, m.pet_b) and theirs.id <> mine.id
  join auth.users u       on u.id = theirs.owner_id
  left join public.profiles pr on pr.id = theirs.owner_id
  left join lateral (
    select msg.body, msg.created_at, msg.sender_id from public.messages msg
    where msg.match_id = m.id order by msg.id desc limit 1
  ) last on true
  where not theirs.hidden and not public.is_blocked(auth.uid(), theirs.owner_id)
  order by coalesce(last.created_at, m.created_at) desc;
$$;

-- ════════════════════════════ Reporting a chat ════════════════════════════
-- Keeps a copy of the conversation, because blocking deletes it.
create table if not exists public.chat_reports (
  id                uuid primary key default gen_random_uuid(),
  reporter_id       uuid references auth.users (id) on delete set null,
  reported_user_id  uuid references auth.users (id) on delete set null,
  match_id          uuid,
  reason            text not null check (reason in
                      ('Harassment', 'Spam or scam', 'Inappropriate content', 'Animal welfare concern', 'Other')),
  details           text check (char_length(details) <= 500),
  transcript        jsonb not null default '[]'::jsonb,
  created_at        timestamptz not null default now()
);
alter table public.chat_reports enable row level security;  -- written only through report_chat()
revoke all on public.chat_reports from anon, authenticated;

create or replace function public.report_chat(p_match uuid, p_reason text, p_details text, p_block boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  them uuid;
begin
  if not public.is_match_member(p_match) then
    raise exception 'That conversation is closed.';
  end if;
  select p.owner_id into them
    from public.matches m join public.pets p on p.id in (m.pet_a, m.pet_b)
   where m.id = p_match and p.owner_id <> auth.uid()
   limit 1;

  insert into public.chat_reports (reporter_id, reported_user_id, match_id, reason, details, transcript)
  values (auth.uid(), them, p_match, p_reason, left(p_details, 500),
          coalesce((select jsonb_agg(jsonb_build_object(
                      'from', case when t.sender_id = auth.uid() then 'reporter' else 'reported' end,
                      'body', t.body, 'at', t.created_at) order by t.id)
                    from (select * from public.messages where match_id = p_match order by id desc limit 200) t),
                   '[]'::jsonb));

  if p_block and them is not null then
    insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), them) on conflict do nothing;
    delete from public.matches m
     using public.pets a, public.pets b
     where a.id = m.pet_a and b.id = m.pet_b
       and ((a.owner_id = auth.uid() and b.owner_id = them) or (a.owner_id = them and b.owner_id = auth.uid()));
  end if;
end;
$$;

revoke all on function public.mark_read(uuid, bigint)                     from public, anon;
revoke all on function public.my_conversations()                          from public, anon;
revoke all on function public.report_chat(uuid, text, text, boolean)      from public, anon;
grant execute on function public.mark_read(uuid, bigint)                  to authenticated;
grant execute on function public.my_conversations()                       to authenticated;
grant execute on function public.report_chat(uuid, text, text, boolean)   to authenticated;

-- Owner's view of chat reports, newest first (dashboard / SQL editor only).
create or replace view public.chat_report_review with (security_invoker = true) as
  select r.created_at, r.reason, r.details,
         ru.email as reporter_email, tu.email as reported_email,
         jsonb_array_length(r.transcript) as messages, r.transcript
  from public.chat_reports r
  left join auth.users ru on ru.id = r.reporter_id
  left join auth.users tu on tu.id = r.reported_user_id
  order by r.created_at desc;
revoke all on public.chat_report_review from anon, authenticated;

-- ════════════════════════════ Live delivery ════════════════════════════
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
