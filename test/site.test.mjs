import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the page uses relative assets for GitHub Pages', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /href="styles\.css"/);
  assert.match(html, /src="app\.js"/);
  assert.match(html, /src="config\.js"/);
  assert.match(html, /supabase-js/);
  assert.doesNotMatch(html, /(?:src|href)="\/(?:app|styles|config|favicon|manifest)/);
});

test('the schema is idempotent and shared', async () => {
  const sql = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  for (const piece of [
    'create table if not exists public.items',
    'deleted_at',
    'public.trips',
    'public.trip_items',
    'enable row level security',
    'for all to anon, authenticated',
    'supabase_realtime',
    'create or replace function public.checkout',
    'create or replace function public.move_item',
    'create or replace function public.purge_trash',
    'pg_cron',
    'einkauf_purge_trash',
    'on conflict (id) do nothing',
    'drop policy if exists',
    'public.saved_recipes',
    'public.add_ingredients',
    'public.delete_saved_recipe',
    'public.staples',
    'staple_id',
    'public.add_staple',
    'public.bump_staple',
    'public.move_staple',
  ]) {
    assert.equal(sql.includes(piece), true, piece);
  }
});

test('pages workflow publishes the public folder', async () => {
  const yml = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  assert.match(yml, /actions\/configure-pages/);
  assert.match(yml, /actions\/upload-pages-artifact/);
  assert.match(yml, /actions\/deploy-pages/);
  assert.match(yml, /path: public/);
});

test('saved recipes can be deleted through a migration', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261128160500_delete_saved_recipe.sql', import.meta.url), 'utf8');
  assert.match(sql, /function public.delete_saved_recipe/);
  assert.match(sql, /security definer/i);
  assert.match(sql, /grant execute on function public.delete_saved_recipe/);
});
