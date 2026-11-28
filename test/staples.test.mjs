import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { listItemForStaple, stapleQuantity } from '../public/staples.js';

const milch = { id: 'staple-milch', name: 'Milch', position: 0 };

test('a staple counter follows the linked list item, not the cart', () => {
  const items = [
    { id: 'cart', label: 'Milch', quantity: 4, place: 'cart', stapleId: 'staple-milch' },
    { id: 'list', label: 'Milch', quantity: 2, place: 'list', stapleId: 'staple-milch' },
  ];
  assert.equal(listItemForStaple(items, milch).id, 'list');
  assert.equal(stapleQuantity(items, milch), 2);
  assert.equal(stapleQuantity(items.filter((item) => item.place === 'cart'), milch), 0);
});

test('an unlinked list item matches by name, ignoring case and the cart', () => {
  const items = [
    { id: 'cart', label: 'milch', quantity: 3, place: 'cart', stapleId: null },
    { id: 'other', label: 'Milch', quantity: 1, place: 'list', stapleId: 'someone-else' },
    { id: 'plain', label: ' milch ', quantity: 5, place: 'list', stapleId: null },
  ];
  assert.equal(listItemForStaple(items, milch).id, 'plain');
  assert.equal(stapleQuantity([{ id: 'gone', label: 'Milch', quantity: 1, place: 'list', stapleId: null }], { id: 'x', name: 'Brot' }), 0);
});

test('the staples migration is shared, realtime, and seeds nothing', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261128193000_staples.sql', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../public/staples.js', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.staples/);
  assert.match(sql, /add column if not exists staple_id/);
  assert.match(sql, /for all to anon, authenticated/);
  assert.match(sql, /security definer/i);
  assert.match(sql, /function public\.bump_staple/);
  assert.match(sql, /function public\.get_state/);
  assert.match(sql, /alter publication supabase_realtime add table public\.staples/);
  assert.match(sql, /insert into public\.staples \(name, position\)/);
  assert.doesNotMatch(sql, /'Milch'/);
  assert.match(html, /aria-label="Standardprodukte"/);
  assert.match(html, /id="staples"/);
  assert.match(app, /table: 'staples'/);
  assert.match(ui, /Möchtest du es wirklich löschen/);
  assert.match(ui, /if \(editing\)/);
});
