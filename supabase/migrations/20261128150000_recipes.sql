-- Add shared saved recipes and atomic ingredient import.
-- Safe to run on a database that already has the shopping list tables.

create table if not exists public.saved_recipes (
  id uuid primary key default gen_random_uuid(),
  chefkoch_id text not null unique,
  title text not null,
  image_url text,
  source_url text,
  servings integer,
  rating numeric,
  prep_minutes integer,
  ingredients jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.saved_recipes enable row level security;

drop policy if exists "shared recipes" on public.saved_recipes;
create policy "shared recipes" on public.saved_recipes
  for all to anon, authenticated using (true) with check (true);

grant select, insert, update, delete on public.saved_recipes to anon, authenticated;

drop trigger if exists saved_recipes_bump on public.saved_recipes;
create trigger saved_recipes_bump
after insert or update or delete on public.saved_recipes
for each statement execute function public.bump_version();

create or replace function public.get_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  perform public.purge_trash();
  select jsonb_build_object(
    'version', (select version from public.app_meta where id = 1),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'label', label,
        'quantity', quantity,
        'position', position,
        'place', place
      ) order by case place when 'list' then 0 else 1 end, position, id)
      from public.items
      where deleted_at is null
    ), '[]'::jsonb),
    'trash', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'label', label,
        'quantity', quantity,
        'place', place,
        'deletedAt', (extract(epoch from deleted_at) * 1000)::bigint
      ) order by deleted_at desc, id)
      from public.items
      where deleted_at is not null
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', trip.id,
        'finishedAt', (extract(epoch from trip.finished_at) * 1000)::bigint,
        'items', coalesce((
          select jsonb_agg(jsonb_build_object('label', ti.label, 'quantity', ti.quantity) order by ti.position)
          from public.trip_items ti
          where ti.trip_id = trip.id
        ), '[]'::jsonb)
      ) order by trip.finished_at desc)
      from (
        select id, finished_at from public.trips
        order by finished_at desc
        limit 40
      ) trip
    ), '[]'::jsonb),
    'savedRecipes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'chefkochId', chefkoch_id,
        'title', title,
        'imageUrl', image_url,
        'sourceUrl', source_url,
        'servings', servings,
        'rating', rating,
        'prepMinutes', prep_minutes,
        'ingredients', ingredients,
        'steps', steps
      ) order by created_at desc)
      from public.saved_recipes
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.add_ingredients(p_labels text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  raw text;
  v_label text;
  v_added integer := 0;
  v_skipped integer := 0;
  v_position integer;
begin
  if p_labels is null then
    return public.get_state() || jsonb_build_object('added', 0, 'skipped', 0);
  end if;
  foreach raw in array p_labels loop
    v_label := public.clean_label(raw);
    if v_label = '' then
      continue;
    end if;
    if exists (
      select 1 from public.items
      where deleted_at is null
        and place = 'list'
        and lower(label) = lower(v_label)
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if (select count(*) from public.items where deleted_at is null) >= 400 then
      raise exception 'Die Liste ist voll';
    end if;
    select count(*) into v_position from public.items where place = 'list' and deleted_at is null;
    insert into public.items (label, quantity, position, place)
    values (v_label, 1, v_position, 'list');
    v_added := v_added + 1;
  end loop;
  return public.get_state() || jsonb_build_object('added', v_added, 'skipped', v_skipped);
end;
$$;

grant execute on function public.get_state(), public.add_ingredients(text[]) to anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'saved_recipes'
  ) then
    alter publication supabase_realtime add table public.saved_recipes;
  end if;
exception
  when undefined_object or undefined_table then
    raise notice 'Realtime publication supabase_realtime was not found.';
end;
$$;
