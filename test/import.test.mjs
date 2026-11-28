import assert from 'node:assert/strict';
import test from 'node:test';
import { rowsFromState } from '../scripts/import-from-json.mjs';

test('maps an old /api/state export and drops expired trash', () => {
  const now = Date.now();
  const mapped = rowsFromState({
    version: 4,
    items: [
      { id: '11111111-1111-4111-8111-111111111111', label: 'Milch', quantity: 2, position: 0, place: 'list' },
      { id: '22222222-2222-4222-8222-222222222222', label: 'Brot', quantity: 1, position: 0, place: 'cart' },
    ],
    trash: [
      { id: '33333333-3333-4333-8333-333333333333', label: 'Senf', quantity: 1, place: 'list', deletedAt: now - 60 * 60 * 1000 },
      { id: '44444444-4444-4444-8444-444444444444', label: 'Alt', quantity: 1, place: 'cart', deletedAt: now - 25 * 60 * 60 * 1000 },
    ],
    history: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        finishedAt: now - 1000,
        items: [{ label: 'Käse', quantity: 3 }, 'Eier'],
      },
    ],
  });

  assert.equal(mapped.items.length, 3);
  assert.equal(mapped.items.find((item) => item.label === 'Alt'), undefined);
  assert.equal(mapped.items.find((item) => item.label === 'Brot').place, 'cart');
  assert.equal(mapped.items.find((item) => item.label === 'Senf').deleted_at !== null, true);
  assert.equal(mapped.trips.length, 1);
  assert.deepEqual(
    mapped.tripItems.map((item) => [item.position, item.label, item.quantity]),
    [[0, 'Käse', 3], [1, 'Eier', 1]],
  );
});
