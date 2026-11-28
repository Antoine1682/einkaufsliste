-- Delete one saved recipe atomically and refresh the shared state.
-- Safe to run more than once.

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

grant execute on function public.delete_saved_recipe(uuid) to anon, authenticated;
