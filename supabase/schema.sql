-- Einkaufsliste schema. Safe to run more than once in the Supabase SQL editor.
-- Anyone with the anon key can read and write. That is intentional: the list is shared, with no login.

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  label text not null default '',
  quantity integer not null default 1 check (quantity between 1 and 99),
  position integer not null default 0,
  place text not null default 'list' check (place in ('list', 'cart')),
  deleted_at timestamptz
);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  finished_at timestamptz not null default now()
);

create table if not exists public.trip_items (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  position integer not null,
  label text not null,
  quantity integer not null default 1 check (quantity between 1 and 99)
);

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

create table if not exists public.app_meta (
  id integer primary key default 1 check (id = 1),
  version bigint not null default 0
);

insert into public.app_meta (id, version)
values (1, 0)
on conflict (id) do nothing;

create index if not exists items_active_order on public.items (place, position) where deleted_at is null;
create index if not exists items_staple on public.items (staple_id) where staple_id is not null;
create index if not exists staples_order on public.staples (position, id);
create index if not exists trip_items_trip on public.trip_items (trip_id, position);

alter table public.items enable row level security;
alter table public.trips enable row level security;
alter table public.trip_items enable row level security;
alter table public.saved_recipes enable row level security;
alter table public.staples enable row level security;
alter table public.app_meta enable row level security;

drop policy if exists "shared items" on public.items;
create policy "shared items" on public.items
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared trips" on public.trips;
create policy "shared trips" on public.trips
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared trip items" on public.trip_items;
create policy "shared trip items" on public.trip_items
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared recipes" on public.saved_recipes;
create policy "shared recipes" on public.saved_recipes
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared staples" on public.staples;
create policy "shared staples" on public.staples
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared meta" on public.app_meta;
create policy "shared meta" on public.app_meta
  for select to anon, authenticated using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.items, public.trips, public.trip_items, public.saved_recipes, public.staples to anon, authenticated;
grant select on public.app_meta to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

create or replace function public.bump_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.app_meta set version = version + 1 where id = 1;
  return null;
end;
$$;

drop trigger if exists items_bump on public.items;
create trigger items_bump
after insert or update or delete on public.items
for each statement execute function public.bump_version();

drop trigger if exists trips_bump on public.trips;
create trigger trips_bump
after insert or update or delete on public.trips
for each statement execute function public.bump_version();

drop trigger if exists trip_items_bump on public.trip_items;
create trigger trip_items_bump
after insert or update or delete on public.trip_items
for each statement execute function public.bump_version();

drop trigger if exists saved_recipes_bump on public.saved_recipes;
create trigger saved_recipes_bump
after insert or update or delete on public.saved_recipes
for each statement execute function public.bump_version();

drop trigger if exists staples_bump on public.staples;
create trigger staples_bump
after insert or update or delete on public.staples
for each statement execute function public.bump_version();

create or replace function public.clean_label(p_label text)
returns text
language sql
immutable
as $$
  select left(btrim(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', '', 'g')), 140);
$$;

create or replace function public.purge_trash()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.items
    where deleted_at is not null
      and deleted_at < now() - interval '24 hours'
  ) then
    delete from public.items
    where deleted_at is not null
      and deleted_at < now() - interval '24 hours';
  end if;
end;
$$;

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

create or replace function public.add_item(p_label text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
  v_label text := public.clean_label(p_label);
  v_position integer;
begin
  if (select count(*) from public.items where deleted_at is null) >= 400 then
    raise exception 'Die Liste ist voll';
  end if;
  select count(*) into v_position from public.items where place = 'list' and deleted_at is null;
  insert into public.items (id, label, quantity, position, place)
  values (v_id, v_label, 1, v_position, 'list');
  return public.get_state() || jsonb_build_object(
    'item', (select jsonb_build_object(
      'id', id, 'label', label, 'quantity', quantity, 'position', position, 'place', place
    ) from public.items where id = v_id)
  );
end;
$$;

create or replace function public.update_item(p_id uuid, p_label text, p_quantity integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text := public.clean_label(p_label);
  v_quantity integer;
begin
  if p_quantity is null or p_quantity < 1 or p_quantity > 99 then
    raise exception 'Ungültige Anzahl';
  end if;
  v_quantity := p_quantity;
  update public.items
  set label = v_label, quantity = v_quantity
  where id = p_id and deleted_at is null;
  if not found then
    raise exception 'Artikel nicht gefunden';
  end if;
  return public.get_state();
end;
$$;

create or replace function public.move_item(p_id uuid, p_index integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place text;
  ids uuid[];
  v_from integer;
  v_to integer;
  i integer;
begin
  if p_index is null or p_index < 0 then
    raise exception 'Ungültige Position';
  end if;
  select place into v_place from public.items where id = p_id and deleted_at is null;
  if v_place is null then
    raise exception 'Artikel nicht gefunden';
  end if;
  select coalesce(array_agg(id order by position, id), '{}') into ids
  from public.items
  where place = v_place and deleted_at is null;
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
    update public.items set position = i - 1 where id = ids[i];
  end loop;
  return public.get_state();
end;
$$;

create or replace function public.set_place(p_id uuid, p_place text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place text;
  v_position integer;
begin
  if p_place not in ('list', 'cart') then
    raise exception 'Ungültiger Ort';
  end if;
  select place into v_place from public.items where id = p_id and deleted_at is null;
  if v_place is null then
    raise exception 'Artikel nicht gefunden';
  end if;
  if v_place = p_place then
    return public.get_state();
  end if;
  select count(*) into v_position
  from public.items
  where place = p_place and deleted_at is null and id <> p_id;
  update public.items set place = p_place, position = v_position where id = p_id;
  with ordered as (
    select id, row_number() over (partition by place order by position, id) - 1 as next_position
    from public.items
    where deleted_at is null and place in (v_place, p_place)
  )
  update public.items as item
  set position = ordered.next_position
  from ordered
  where item.id = ordered.id;
  return public.get_state();
end;
$$;

create or replace function public.soft_delete_item(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place text;
begin
  select place into v_place from public.items where id = p_id and deleted_at is null;
  if v_place is null then
    raise exception 'Artikel nicht gefunden';
  end if;
  update public.items set deleted_at = now() where id = p_id;
  with ordered as (
    select id, row_number() over (order by position, id) - 1 as next_position
    from public.items
    where deleted_at is null and place = v_place
  )
  update public.items as item
  set position = ordered.next_position
  from ordered
  where item.id = ordered.id;
  return public.get_state();
end;
$$;

create or replace function public.restore_item(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place text;
  v_position integer;
begin
  select place into v_place from public.items where id = p_id and deleted_at is not null;
  if v_place is null then
    raise exception 'Artikel nicht gefunden';
  end if;
  select count(*) into v_position from public.items where place = v_place and deleted_at is null;
  update public.items
  set deleted_at = null, position = v_position
  where id = p_id;
  return public.get_state();
end;
$$;

create or replace function public.restore_all()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.items as item
  set deleted_at = null,
      position = counts.next_position
  from (
    select id,
      (
        select count(*) from public.items active
        where active.place = trashed.place and active.deleted_at is null
      ) + row_number() over (partition by place order by deleted_at, id) - 1 as next_position
    from public.items trashed
    where deleted_at is not null
  ) counts
  where item.id = counts.id;
  return public.get_state();
end;
$$;

create or replace function public.destroy_item(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.items where id = p_id and deleted_at is not null;
  if not found then
    raise exception 'Artikel nicht gefunden';
  end if;
  return public.get_state();
end;
$$;

create or replace function public.empty_trash()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.items where deleted_at is not null) then
    delete from public.items where deleted_at is not null;
  end if;
  return public.get_state();
end;
$$;

create or replace function public.checkout()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.items where place = 'cart' and deleted_at is null) then
    raise exception 'Der Warenkorb ist leer';
  end if;
  insert into public.trips (id, finished_at) values (v_trip, now());
  insert into public.trip_items (trip_id, position, label, quantity)
  select v_trip, row_number() over (order by position, id) - 1, label, quantity
  from public.items
  where place = 'cart' and deleted_at is null;
  delete from public.items
  where place = 'cart' and deleted_at is null;
  delete from public.trips
  where id in (
    select id from public.trips
    order by finished_at desc
    offset 40
  );
  return public.get_state();
end;
$$;

create or replace function public.delete_trip(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.trips where id = p_id;
  if not found then
    raise exception 'Einkauf nicht gefunden';
  end if;
  return public.get_state();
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

create or replace function public.delete_saved_recipe(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.saved_recipes where id = p_id;
  if not found then
    raise exception 'Rezept nicht gefunden';
  end if;
  return public.get_state();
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
  public.clean_label(text),
  public.purge_trash(),
  public.get_state(),
  public.add_item(text),
  public.update_item(uuid, text, integer),
  public.move_item(uuid, integer),
  public.set_place(uuid, text),
  public.soft_delete_item(uuid),
  public.restore_item(uuid),
  public.restore_all(),
  public.destroy_item(uuid),
  public.empty_trash(),
  public.checkout(),
  public.delete_trip(uuid),
  public.add_ingredients(text[]),
  public.delete_saved_recipe(uuid),
  public.add_staple(text),
  public.rename_staple(uuid, text),
  public.delete_staple(uuid),
  public.move_staple(uuid, integer),
  public.bump_staple(uuid, integer)
to anon, authenticated;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['items', 'trips', 'trip_items', 'app_meta', 'saved_recipes', 'staples']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
exception
  when undefined_object or undefined_table then
    raise notice 'Realtime publication supabase_realtime was not found. Enable Realtime for items, trips, trip_items and app_meta in the Supabase dashboard.';
end;
$$;

-- Hourly purge when pg_cron is enabled. The script still succeeds without it;
-- open browsers also call purge_trash and hide anything older than 24 hours.
do $$
begin
  perform cron.unschedule('einkauf_purge_trash');
exception
  when others then
    null;
end;
$$;

do $$
begin
  perform cron.schedule(
    'einkauf_purge_trash',
    '15 * * * *',
    'select public.purge_trash()'
  );
exception
  when others then
    raise notice 'pg_cron is not available (%). Trash is still purged when the list is opened.', sqlerrm;
end;
$$;
