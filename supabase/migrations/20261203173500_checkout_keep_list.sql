-- Einkauf beenden: nur den Warenkorb leeren, die Liste bleibt.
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

grant execute on function public.checkout() to anon, authenticated;
