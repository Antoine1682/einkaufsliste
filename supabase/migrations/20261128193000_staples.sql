-- Standardprodukte. Safe to run more than once on an existing project.
-- Does not seed any products.

create table if not exists public.staples (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.items add column if not exists staple_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'items_staple_id_fkey'
  ) then
    alter table public.items
      add constraint items_staple_id_fkey
      foreign key (staple_id) references public.staples (id) on delete set null;
  end if;
end;
$$;

create index if not exists items_staple on public.items (staple_id) where staple_id is not null;
create index if not exists staples_order on public.staples (position, id);

alter table public.staples enable row level security;

drop policy if exists "shared staples" on public.staples;
create policy "shared staples" on public.staples
  for all to anon, authenticated using (true) with check (true);

grant select, insert, update, delete on public.staples to anon, authenticated;

drop trigger if exists staples_bump on public.staples;
create trigger staples_bump
after insert or update or delete on public.staples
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
        'place', place,
        'stapleId', staple_id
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
    ), '[]'::jsonb),
    'staples', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'name', name,
        'position', position
      ) order by position, id)
      from public.staples
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.add_staple(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := public.clean_label(p_name);
  v_position integer;
begin
  if v_name = '' then
    raise exception 'Bitte einen Namen eingeben';
  end if;
  if exists (select 1 from public.staples where lower(name) = lower(v_name)) then
    raise exception 'Das gibt es schon';
  end if;
  if (select count(*) from public.staples) >= 200 then
    raise exception 'Zu viele Standardprodukte';
  end if;
  select coalesce(max(position) + 1, 0) into v_position from public.staples;
  insert into public.staples (name, position) values (v_name, v_position);
  return public.get_state();
end;
$$;

create or replace function public.rename_staple(p_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := public.clean_label(p_name);
begin
  if v_name = '' then
    raise exception 'Bitte einen Namen eingeben';
  end if;
  if not exists (select 1 from public.staples where id = p_id) then
    raise exception 'Produkt nicht gefunden';
  end if;
  if exists (
    select 1 from public.staples
    where lower(name) = lower(v_name) and id <> p_id
  ) then
    raise exception 'Das gibt es schon';
  end if;
  update public.staples set name = v_name where id = p_id;
  return public.get_state();
end;
$$;

create or replace function public.delete_staple(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.staples where id = p_id;
  if not found then
    raise exception 'Produkt nicht gefunden';
  end if;
  with ordered as (
    select id, row_number() over (order by position, id) - 1 as next_position
    from public.staples
  )
  update public.staples as staple
  set position = ordered.next_position
  from ordered
  where staple.id = ordered.id
    and staple.position is distinct from ordered.next_position;
  return public.get_state();
end;
$$;

create or replace function public.move_staple(p_id uuid, p_index integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ids uuid[];
  v_from integer;
  v_to integer;
  i integer;
begin
  if p_index is null or p_index < 0 then
    raise exception 'Ungültige Position';
  end if;
  if not exists (select 1 from public.staples where id = p_id) then
    raise exception 'Produkt nicht gefunden';
  end if;
  select coalesce(array_agg(id order by position, id), '{}') into ids
  from public.staples;
  v_from := array_position(ids, p_id) - 1;
  ids := array_remove(ids, p_id);
  v_to := least(p_index, coalesce(array_length(ids, 1), 0));
  if v_to = v_from then
    return public.get_state();
  end if;
  if coalesce(array_length(ids, 1), 0) = 0 or v_to <= 0 then
    ids := array[p_id] || ids;
  elsif v_to >= array_length(ids, 1) then
    ids := ids || array[p_id];
  else
    ids := ids[1:v_to] || array[p_id] || ids[v_to + 1:array_length(ids, 1)];
  end if;
  for i in 1..array_length(ids, 1) loop
    update public.staples set position = i - 1 where id = ids[i];
  end loop;
  return public.get_state();
end;
$$;

create or replace function public.bump_staple(p_id uuid, p_delta integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_item uuid;
  v_qty integer;
  v_position integer;
begin
  if p_delta is null or p_delta = 0 then
    return public.get_state();
  end if;
  select name into v_name from public.staples where id = p_id;
  if v_name is null then
    raise exception 'Produkt nicht gefunden';
  end if;
  select id, quantity into v_item, v_qty
  from public.items
  where deleted_at is null
    and place = 'list'
    and (
      staple_id = p_id
      or (staple_id is null and lower(label) = lower(v_name))
    )
  order by case when staple_id = p_id then 0 else 1 end, position, id
  limit 1
  for update;

  if v_item is null then
    if p_delta < 0 then
      return public.get_state();
    end if;
    if (select count(*) from public.items where deleted_at is null) >= 400 then
      raise exception 'Die Liste ist voll';
    end if;
    select count(*) into v_position from public.items where place = 'list' and deleted_at is null;
    insert into public.items (label, quantity, position, place, staple_id)
    values (v_name, least(99, greatest(1, p_delta)), v_position, 'list', p_id);
    return public.get_state();
  end if;

  if v_qty + p_delta <= 0 then
    return public.soft_delete_item(v_item);
  end if;
  update public.items
  set quantity = least(99, v_qty + p_delta),
      staple_id = p_id
  where id = v_item;
  return public.get_state();
end;
$$;

grant execute on function
  public.add_staple(text),
  public.rename_staple(uuid, text),
  public.delete_staple(uuid),
  public.move_staple(uuid, integer),
  public.bump_staple(uuid, integer)
to anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'staples'
  ) then
    alter publication supabase_realtime add table public.staples;
  end if;
exception
  when undefined_object or undefined_table then
    raise notice 'Realtime publication supabase_realtime was not found. Enable Realtime for staples in the Supabase dashboard.';
end;
$$;
