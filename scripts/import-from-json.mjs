import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const TRASH_MS = 24 * 60 * 60 * 1000;

export function rowsFromState(state) {
  const items = [];
  for (const item of state.items || []) {
    items.push({
      id: item.id,
      label: item.label ?? '',
      quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      position: Number.isInteger(item.position) ? item.position : 0,
      place: item.place === 'cart' ? 'cart' : 'list',
      deleted_at: null,
    });
  }
  for (const item of state.trash || []) {
    const deletedAt = Number(item.deletedAt);
    if (!Number.isFinite(deletedAt) || Date.now() - deletedAt >= TRASH_MS) continue;
    items.push({
      id: item.id,
      label: item.label ?? '',
      quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      position: 0,
      place: item.place === 'cart' ? 'cart' : 'list',
      deleted_at: new Date(deletedAt).toISOString(),
    });
  }

  const trips = [];
  const tripItems = [];
  for (const trip of state.history || []) {
    trips.push({
      id: trip.id,
      finished_at: new Date(Number(trip.finishedAt)).toISOString(),
    });
    (trip.items || []).forEach((entry, index) => {
      const label = typeof entry === 'string' ? entry : (entry?.label ?? '');
      const quantity = typeof entry === 'string' ? 1 : (Number(entry?.quantity) > 0 ? Number(entry.quantity) : 1);
      tripItems.push({
        trip_id: trip.id,
        position: index,
        label,
        quantity,
      });
    });
  }
  return { items, trips, tripItems };
}

async function rest(baseUrl, key, path, { method = 'GET', body, prefer } = {}) {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      prefer: prefer || 'return=minimal',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed (${response.status}): ${text}`);
  }
}

export async function importState(state, { url, key, request = rest } = {}) {
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const { items, trips, tripItems } = rowsFromState(state);
  if (items.length) {
    await request(url, key, 'items?on_conflict=id', {
      method: 'POST',
      body: items,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }
  if (trips.length) {
    await request(url, key, 'trips?on_conflict=id', {
      method: 'POST',
      body: trips,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
    const ids = trips.map((trip) => trip.id).join(',');
    await request(url, key, `trip_items?trip_id=in.(${ids})`, { method: 'DELETE' });
  }
  if (tripItems.length) {
    await request(url, key, 'trip_items', { method: 'POST', body: tripItems });
  }
  return { items: items.length, trips: trips.length, tripItems: tripItems.length };
}

async function main() {
  const file = process.argv[2];
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!file) {
    console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-from-json.mjs state.json');
    process.exit(1);
  }
  const state = JSON.parse(await readFile(file, 'utf8'));
  const counts = await importState(state, { url, key });
  console.log(`Imported ${counts.items} items, ${counts.trips} trips, ${counts.tripItems} trip rows`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
