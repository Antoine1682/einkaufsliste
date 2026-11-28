import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAX_ITEMS = 400;
const MAX_LABEL = 140;
const MAX_TRIPS = 40;
const TRASH_MS = 24 * 60 * 60 * 1000;

export class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * One shared shopping list plus a cart and purchase history.
 * Writes run inside BEGIN IMMEDIATE and never await, so concurrent HTTP
 * requests on this process cannot interleave a mutation or corrupt order.
 * WAL plus a busy timeout covers a second process opening the same file.
 */
export function createStore(filename) {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS items_position ON items(position);
    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY,
      finished_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trip_items (
      trip_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      label TEXT NOT NULL,
      FOREIGN KEY (trip_id) REFERENCES trips(id)
    );
  `);

  const columns = db.prepare('PRAGMA table_info(items)').all();
  if (!columns.some((column) => column.name === 'place')) {
    db.exec(`ALTER TABLE items ADD COLUMN place TEXT NOT NULL DEFAULT 'list'`);
  }
  const itemColumns = db.prepare('PRAGMA table_info(items)').all();
  if (!itemColumns.some((column) => column.name === 'quantity')) {
    db.exec('ALTER TABLE items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1');
  }
  const tripColumns = db.prepare('PRAGMA table_info(trip_items)').all();
  if (!tripColumns.some((column) => column.name === 'quantity')) {
    db.exec('ALTER TABLE trip_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1');
  }
  const deletedColumns = db.prepare('PRAGMA table_info(items)').all();
  if (!deletedColumns.some((column) => column.name === 'deleted_at')) {
    db.exec('ALTER TABLE items ADD COLUMN deleted_at INTEGER');
  }

  const selectItems = db.prepare(`
    SELECT id, label, quantity, position, place FROM items
    WHERE deleted_at IS NULL
    ORDER BY CASE place WHEN 'list' THEN 0 ELSE 1 END, position ASC, id ASC
  `);
  const selectTrash = db.prepare(`
    SELECT id, label, quantity, place, deleted_at FROM items
    WHERE deleted_at IS NOT NULL
    ORDER BY deleted_at DESC, id ASC
  `);
  const insertItem = db.prepare(
    `INSERT INTO items (id, label, quantity, position, place) VALUES (?, ?, 1, ?, 'list')`,
  );
  const updateItem = db.prepare('UPDATE items SET label = ?, quantity = ? WHERE id = ?');
  const updatePlace = db.prepare('UPDATE items SET place = ? WHERE id = ?');
  const trashItem = db.prepare(
    'UPDATE items SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
  );
  const restoreItemStmt = db.prepare(
    'UPDATE items SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL',
  );
  const restoreAllStmt = db.prepare(
    'UPDATE items SET deleted_at = NULL WHERE deleted_at IS NOT NULL',
  );
  const destroyItemStmt = db.prepare(
    'DELETE FROM items WHERE id = ? AND deleted_at IS NOT NULL',
  );
  const emptyTrashStmt = db.prepare('DELETE FROM items WHERE deleted_at IS NOT NULL');
  const purgeExpiredStmt = db.prepare(
    'DELETE FROM items WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
  );
  const deleteActiveItems = db.prepare('DELETE FROM items WHERE deleted_at IS NULL');
  const updatePosition = db.prepare('UPDATE items SET position = ? WHERE id = ?');
  const selectVersion = db.prepare(`SELECT value FROM meta WHERE key = 'version'`);
  const bumpVersion = db.prepare(`
    INSERT INTO meta (key, value) VALUES ('version', '1')
    ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1
  `);
  const selectTrips = db.prepare(
    'SELECT id, finished_at FROM trips ORDER BY finished_at DESC LIMIT ?',
  );
  const selectTripItems = db.prepare(
    'SELECT label, quantity FROM trip_items WHERE trip_id = ? ORDER BY position ASC',
  );
  const insertTrip = db.prepare('INSERT INTO trips (id, finished_at) VALUES (?, ?)');
  const insertTripItem = db.prepare(
    'INSERT INTO trip_items (trip_id, position, label, quantity) VALUES (?, ?, ?, ?)',
  );
  const deleteTripItems = db.prepare('DELETE FROM trip_items WHERE trip_id = ?');
  const deleteTrip = db.prepare('DELETE FROM trips WHERE id = ?');

  function rows() {
    return selectItems.all().map((row) => ({
      id: String(row.id),
      label: String(row.label),
      quantity: Math.max(1, Number(row.quantity) || 1),
      position: Number(row.position),
      place: row.place === 'cart' ? 'cart' : 'list',
    }));
  }

  function history() {
    return selectTrips.all(MAX_TRIPS).map((trip) => ({
      id: String(trip.id),
      finishedAt: Number(trip.finished_at),
      items: selectTripItems.all(trip.id).map((row) => ({
        label: String(row.label),
        quantity: Math.max(1, Number(row.quantity) || 1),
      })),
    }));
  }

  function version() {
    const row = selectVersion.get();
    return row ? Number(row.value) : 0;
  }

  function trashRows() {
    return selectTrash.all().map((row) => ({
      id: String(row.id),
      label: String(row.label),
      quantity: Math.max(1, Number(row.quantity) || 1),
      place: row.place === 'cart' ? 'cart' : 'list',
      deletedAt: Number(row.deleted_at),
    }));
  }

  let inTransaction = false;

  function purgeExpired(now = Date.now()) {
    const result = purgeExpiredStmt.run(now - TRASH_MS);
    if (result.changes > 0) bumpVersion.run();
    return result.changes > 0;
  }

  function getState() {
    if (!inTransaction) purgeExpired();
    return { version: version(), items: rows(), history: history(), trash: trashRows() };
  }

  function renumber(list) {
    for (const place of ['list', 'cart']) {
      list
        .filter((item) => item.place === place)
        .forEach((item, index) => {
          if (item.position !== index) updatePosition.run(index, item.id);
          item.position = index;
        });
    }
  }

  function transaction(fn) {
    inTransaction = true;
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // The transaction may already be closed.
      }
      throw error;
    } finally {
      inTransaction = false;
    }
  }

  function cleanLabel(value) {
    if (typeof value !== 'string') {
      throw new StoreError(400, 'Ungültige Bezeichnung');
    }
    return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_LABEL);
  }

  function cleanQuantity(value) {
    const number = typeof value === 'string' ? Number(value) : value;
    if (!Number.isInteger(number) || number < 1 || number > 99) {
      throw new StoreError(400, 'Ungültige Anzahl');
    }
    return number;
  }

  function cleanPlace(place) {
    if (place !== 'list' && place !== 'cart') {
      throw new StoreError(400, 'Ungültiger Ort');
    }
    return place;
  }

  return {
    getState,
    addItem(label) {
      const clean = cleanLabel(label);
      return transaction(() => {
        const list = rows();
        if (list.length >= MAX_ITEMS) {
          throw new StoreError(409, 'Die Liste ist voll');
        }
        const id = randomUUID();
        const position = list.filter((item) => item.place === 'list').length;
        insertItem.run(id, clean, position);
        list.push({ id, label: clean, quantity: 1, position, place: 'list' });
        renumber(list);
        bumpVersion.run();
        const item = list.find((entry) => entry.id === id);
        return { ...getState(), item };
      });
    },
    updateLabel(id, label, quantity) {
      const clean = cleanLabel(label);
      const nextQuantity = quantity === undefined ? null : cleanQuantity(quantity);
      return transaction(() => {
        const list = rows();
        const item = list.find((entry) => entry.id === id);
        if (!item) throw new StoreError(404, 'Artikel nicht gefunden');
        const quantityChanged = nextQuantity !== null && nextQuantity !== item.quantity;
        if (item.label !== clean || quantityChanged) {
          const storedQuantity = nextQuantity === null ? item.quantity : nextQuantity;
          updateItem.run(clean, storedQuantity, id);
          item.label = clean;
          item.quantity = storedQuantity;
          bumpVersion.run();
        }
        return { ...getState(), item };
      });
    },
    deleteItem(id) {
      return transaction(() => {
        const list = rows();
        const index = list.findIndex((entry) => entry.id === id);
        if (index < 0) throw new StoreError(404, 'Artikel nicht gefunden');
        trashItem.run(Date.now(), id);
        list.splice(index, 1);
        renumber(list);
        bumpVersion.run();
        return { ...getState(), item: { id } };
      });
    },
    restoreItem(id) {
      return transaction(() => {
        const result = restoreItemStmt.run(id);
        if (result.changes === 0) throw new StoreError(404, 'Artikel nicht gefunden');
        renumber(rows());
        bumpVersion.run();
        return getState();
      });
    },
    restoreAll() {
      return transaction(() => {
        const result = restoreAllStmt.run();
        if (result.changes > 0) {
          renumber(rows());
          bumpVersion.run();
        }
        return getState();
      });
    },
    destroyItem(id) {
      return transaction(() => {
        const result = destroyItemStmt.run(id);
        if (result.changes === 0) throw new StoreError(404, 'Artikel nicht gefunden');
        bumpVersion.run();
        return getState();
      });
    },
    emptyTrash() {
      return transaction(() => {
        const result = emptyTrashStmt.run();
        if (result.changes > 0) bumpVersion.run();
        return getState();
      });
    },
    purgeExpired,
    /**
     * `index` is the destination among items in the same place,
     * after this item is removed (0 = first remaining slot).
     */
    moveItem(id, index) {
      if (!Number.isInteger(index)) {
        throw new StoreError(400, 'Ungültige Position');
      }
      return transaction(() => {
        const list = rows();
        const item = list.find((entry) => entry.id === id);
        if (!item) throw new StoreError(404, 'Artikel nicht gefunden');
        const siblings = list.filter((entry) => entry.place === item.place && entry.id !== id);
        const from = list.filter((entry) => entry.place === item.place).findIndex((entry) => entry.id === id);
        const to = Math.max(0, Math.min(index, siblings.length));
        if (to === from) return { ...getState(), item };
        siblings.splice(to, 0, item);
        const others = list.filter((entry) => entry.place !== item.place);
        const next = item.place === 'list' ? [...siblings, ...others] : [...others, ...siblings];
        renumber(next);
        bumpVersion.run();
        return { ...getState(), item: next.find((entry) => entry.id === id) };
      });
    },
    setPlace(id, place) {
      const target = cleanPlace(place);
      return transaction(() => {
        const list = rows();
        const item = list.find((entry) => entry.id === id);
        if (!item) throw new StoreError(404, 'Artikel nicht gefunden');
        if (item.place === target) return { ...getState(), item };
        updatePlace.run(target, id);
        item.place = target;
        const siblings = list.filter((entry) => entry.place === target && entry.id !== id);
        siblings.push(item);
        const others = list.filter((entry) => entry.place !== target);
        const next = target === 'list' ? [...siblings, ...others] : [...others, ...siblings];
        renumber(next);
        bumpVersion.run();
        return { ...getState(), item: next.find((entry) => entry.id === id) };
      });
    },
    deleteTrip(id) {
      return transaction(() => {
        const existing = db.prepare('SELECT id FROM trips WHERE id = ?').get(id);
        if (!existing) throw new StoreError(404, 'Einkauf nicht gefunden');
        deleteTripItems.run(id);
        deleteTrip.run(id);
        bumpVersion.run();
        return getState();
      });
    },
    checkout() {
      return transaction(() => {
        const list = rows();
        const cart = list.filter((item) => item.place === 'cart');
        if (cart.length === 0) {
          throw new StoreError(400, 'Der Warenkorb ist leer');
        }
        const tripId = randomUUID();
        const finishedAt = Date.now();
        insertTrip.run(tripId, finishedAt);
        cart.forEach((item, index) => insertTripItem.run(tripId, index, item.label, item.quantity));
        deleteActiveItems.run();
        const kept = selectTrips.all(MAX_TRIPS + 20).slice(MAX_TRIPS);
        for (const trip of kept) {
          deleteTripItems.run(trip.id);
          deleteTrip.run(trip.id);
        }
        bumpVersion.run();
        return getState();
      });
    },
    close() {
      db.close();
    },
  };
}
