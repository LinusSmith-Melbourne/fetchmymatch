-- Any member can add hangouts and clubs. They can change or cancel only their own;
-- the owner (admin) can change, cancel or delete any of them. Limits stop spam.

-- ════════ Hangouts ════════
drop policy if exists "Admins add hangouts" on public.hangouts;
drop policy if exists "Members add hangouts" on public.hangouts;
create policy "Members add hangouts" on public.hangouts for insert to authenticated
  with check (created_by = (select auth.uid()));
drop policy if exists "Admins edit hangouts" on public.hangouts;
drop policy if exists "Hosts and admins edit hangouts" on public.hangouts;
create policy "Hosts and admins edit hangouts" on public.hangouts for update to authenticated
  using (created_by = (select auth.uid()) or public.is_admin())
  with check (created_by = (select auth.uid()) or public.is_admin());
drop policy if exists "Admins delete hangouts" on public.hangouts;
drop policy if exists "Hosts and admins delete hangouts" on public.hangouts;
create policy "Hosts and admins delete hangouts" on public.hangouts for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_admin());
drop policy if exists "Anyone can see hangouts" on public.hangouts;
create policy "Anyone can see hangouts" on public.hangouts for select to anon, authenticated
  using (not cancelled or created_by = (select auth.uid()) or public.is_admin());

-- ════════ Clubs ════════
drop policy if exists "Admins add clubs" on public.clubs;
drop policy if exists "Members add clubs" on public.clubs;
create policy "Members add clubs" on public.clubs for insert to authenticated
  with check (created_by = (select auth.uid()));
drop policy if exists "Admins edit clubs" on public.clubs;
drop policy if exists "Creators and admins edit clubs" on public.clubs;
create policy "Creators and admins edit clubs" on public.clubs for update to authenticated
  using (created_by = (select auth.uid()) or public.is_admin())
  with check (created_by = (select auth.uid()) or public.is_admin());
drop policy if exists "Admins delete clubs" on public.clubs;
drop policy if exists "Creators and admins delete clubs" on public.clubs;
create policy "Creators and admins delete clubs" on public.clubs for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_admin());

-- ════════ Limits (admins are exempt) ════════
create or replace function public.limit_member_posts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if public.is_admin() or auth.uid() is null then return new; end if;
  if tg_table_name = 'hangouts' then
    select count(*) into n from public.hangouts h
     where h.created_by = auth.uid() and not h.cancelled and (h.repeats_weekly or h.starts_at > now());
    if n >= 5 then raise exception 'You can host up to 5 upcoming hangouts at a time.'; end if;
    select count(*) into n from public.hangouts h where h.created_by = auth.uid() and h.created_at > now() - interval '1 day';
    if n >= 5 then raise exception 'You can add up to 5 hangouts a day.'; end if;
    if new.starts_at > now() + interval '120 days' then raise exception 'Hangouts can be up to 4 months ahead.'; end if;
  else
    select count(*) into n from public.clubs c where c.created_by = auth.uid();
    if n >= 3 then raise exception 'You can start up to 3 clubs.'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.limit_member_posts() from public, anon, authenticated;
drop trigger if exists hangouts_limit on public.hangouts;
create trigger hangouts_limit before insert on public.hangouts for each row execute function public.limit_member_posts();
drop trigger if exists clubs_limit on public.clubs;
create trigger clubs_limit before insert on public.clubs for each row execute function public.limit_member_posts();

-- ════════ Lists say who's hosting and what's yours ════════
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
      'mine', auth.uid() is not null and d.created_by = auth.uid(),
      'host', (select jsonb_build_object('name', pr.display_name, 'avatar', pr.avatar_path)
                 from public.profiles pr where pr.id = d.created_by),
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
    where (auth.uid() is null or d.created_by is null or not public.is_blocked(auth.uid(), d.created_by))
      and d.next_at + make_interval(mins => d.duration_mins) >= now()
      and d.next_at <= now() + make_interval(days => greatest(1, least(coalesce(p_days, 21), 60)))
      and (p_max_km is null or o.lat is null or d.lat is null
           or public.km_between(o.lat, o.lng, d.lat, d.lng) <= p_max_km)
    order by d.next_at, public.km_between(o.lat, o.lng, d.lat, d.lng) nulls last
    limit 50;
end;
$$;

create or replace function public.list_clubs()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'area', c.area, 'color', c.color,
    'members', (select count(*) from public.club_members m where m.club_id = c.id),
    'joined', auth.uid() is not null and exists (select 1 from public.club_members m where m.club_id = c.id and m.user_id = auth.uid()),
    'mine', auth.uid() is not null and c.created_by = auth.uid())
  from public.clubs c
  where auth.uid() is null or c.created_by is null or not public.is_blocked(auth.uid(), c.created_by)
  order by (select count(*) from public.club_members m where m.club_id = c.id) desc, c.created_at;
$$;
revoke all on function public.list_clubs() from public;
grant execute on function public.list_clubs() to anon, authenticated;
