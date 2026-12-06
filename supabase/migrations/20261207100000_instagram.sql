-- Owners can add their Instagram handle (optional). It's shown with their dogs, like their first name.
alter table public.profiles add column if not exists instagram text
  check (instagram ~ '^[A-Za-z0-9._]{1,30}$');

revoke update on public.profiles from authenticated;
grant update (display_name, age, avatar_path, instagram) on public.profiles to authenticated;

create or replace function public.my_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('display_name', p.display_name, 'age', p.age, 'avatar_path', p.avatar_path,
                            'instagram', p.instagram, 'is_admin', p.is_admin)
  from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.pet_json(p public.pets, p_lat double precision, p_lng double precision)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'owner_id', p.owner_id, 'name', p.name, 'species', p.species, 'breed', p.breed,
    'age', p.age, 'tag', p.tag, 'bio', p.bio, 'looking', p.looking, 'area', p.area, 'energy', p.energy,
    'postcode', p.postcode, 'hidden', p.hidden, 'created_at', p.created_at,
    'distance_km', case when p_lat is null or p.lat is null then null
                        else greatest(1, round(public.km_between(p_lat, p_lng, p.lat, p.lng))) end,
    'owner', (select jsonb_build_object('name', pr.display_name, 'age', pr.age, 'avatar', pr.avatar_path, 'instagram', pr.instagram)
                from public.profiles pr where pr.id = p.owner_id),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'thumb_path', ph.thumb_path)
                                         order by ph.position, ph.created_at)
                        from public.pet_photos ph where ph.pet_id = p.id), '[]'::jsonb));
$$;
revoke all on function public.pet_json(public.pets, double precision, double precision) from public, anon, authenticated;
