import { initRecipes } from './recipes.js';
import { initStaples } from './staples.js';

const appEl = document.querySelector('.app');
const titleEl = document.getElementById('title');
const listEl = document.getElementById('list');
const historyEl = document.getElementById('history');
const recipesEl = document.getElementById('recipes');
const trashEl = document.getElementById('trash');
const emptyEl = document.getElementById('empty');
const emptyTitle = document.getElementById('empty-title');
const emptyCopy = document.getElementById('empty-copy');
const summaryEl = document.getElementById('summary');
const statusEl = document.getElementById('status');
const statusText = document.getElementById('status-text');
const actionsEl = document.getElementById('actions');
const addButton = document.getElementById('add');
const removeButton = document.getElementById('remove');
const finishButton = document.getElementById('finish');
const restoreAllButton = document.getElementById('restore-all');
const emptyTrashButton = document.getElementById('empty-trash');
const confirmEl = document.getElementById('confirm');
const confirmText = document.getElementById('confirm-text');
const confirmOk = document.getElementById('confirm-ok');
const confirmCancel = document.getElementById('confirm-cancel');
const cartCountEl = document.getElementById('cart-count');
const tabList = document.getElementById('tab-list');
const tabCart = document.getElementById('tab-cart');
const tabHistory = document.getElementById('tab-history');
const tabTrash = document.getElementById('tab-trash');
const tabRecipes = document.getElementById('tab-recipes');
const tabStaples = document.getElementById('tab-staples');
const staplesEl = document.getElementById('staples');
const trashCountEl = document.getElementById('trash-count');
const toastEl = document.getElementById('toast');

const MAX_LABEL = 140;

function clampQty(value) {
  const number = Number.parseInt(String(value), 10);
  if (!Number.isFinite(number)) return 1;
  return Math.min(99, Math.max(1, number));
}

let items = [];
let history = [];
let trash = [];
let savedRecipes = [];
let staples = [];
let paintRecipes = () => {};
let paintStaples = () => {};
let view = 'list';
let addingId = null;
let landing = false;
let selectedId = null;
let editingId = null;
let loaded = false;
let failed = false;
let setupHint = '';
let supabaseClient = null;
let pending = 0;
let latestRemote = null;
let appliedVersion = -1;
let drag = null;
let swipe = null;
let suppressClick = false;
let toastTimer = 0;
const originals = new Map();

const gripPath = 'M7 4h2.2v2.2H7V4zm5.8 0H15v2.2h-2.2V4zM7 9.4h2.2v2.2H7V9.4zm5.8 0H15v2.2h-2.2V9.4zM7 14.8h2.2V17H7v-2.2zm5.8 0H15V17h-2.2v-2.2z';
const pencilPath = 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z';

function svgIcon(path, size, viewBox) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('fill', 'currentColor');
  shape.setAttribute('d', path);
  svg.appendChild(shape);
  return svg;
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

function setStatus(mode) {
  statusEl.className = `status status-${mode}`;
  statusText.textContent = mode === 'live' ? 'Live' : mode === 'offline' ? 'Offline' : 'Verbinde…';
}

function placeOfView() {
  return view === 'cart' ? 'cart' : 'list';
}

function visibleItems() {
  if (view === 'history') return [];
  const list = items.filter((item) => item.place === placeOfView());
  if (view === 'list' && addingId) {
    const index = list.findIndex((item) => item.id === addingId);
    if (index > 0) {
      const [fresh] = list.splice(index, 1);
      list.unshift(fresh);
    }
  }
  return list;
}

function units(place) {
  return items
    .filter((item) => item.place === place)
    .reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
}

function productWord(count) {
  return count === 1 ? '1 Produkt' : `${count} Produkte`;
}

function entryQuantity(entry) {
  if (typeof entry === 'string') return 1;
  return Number(entry?.quantity) || 1;
}

function entryLabel(entry) {
  if (typeof entry === 'string') return entry;
  return entry?.label || '';
}

function tripUnits(trip) {
  return (trip.items || []).reduce((sum, entry) => sum + entryQuantity(entry), 0);
}

function summaryText() {
  if (!loaded) return 'Wird geladen…';
  if (failed) return 'Keine Verbindung';
  if (view === 'recipes') return 'Chefkoch durchsuchen';
  if (view === 'staples') {
    if (staples.length === 0) return 'Alltagsprodukte zum Antippen';
    const count = staples.length === 1 ? '1 Produkt' : `${staples.length} Produkte`;
    return `${count} · Tippen legt es auf die Liste`;
  }
  if (view === 'trash') {
    if (trash.length === 0) return 'Leer · Artikel bleiben 24 Stunden';
    const count = trash.length === 1 ? '1 Artikel' : `${trash.length} Artikel`;
    return `${count} · automatisch weg nach 24 Stunden`;
  }
  if (view === 'history') {
    if (history.length === 0) return 'Noch keine Einkäufe';
    const trips = history.length === 1 ? '1 Einkauf' : `${history.length} Einkäufe`;
    const total = history.reduce((sum, trip) => sum + tripUnits(trip), 0);
    return `${trips} · ${productWord(total)}`;
  }
  if (view === 'cart') {
    const count = units('cart');
    if (count === 0) return 'Noch nichts eingelegt';
    return count === 1 ? '1 Produkt im Wagen' : `${count} Produkte im Wagen`;
  }
  const count = units('list');
  if (count === 0) return 'Geteilt mit allen';
  return `Wischen in den Warenkorb · ${productWord(count)}`;
}

function rowById(id) {
  return listEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
}

function captureLabel(id) {
  const input = rowById(id)?.querySelector('.label-input');
  if (input) return input.value;
  return items.find((item) => item.id === id)?.label ?? '';
}

function captureQuantity(id) {
  const input = rowById(id)?.querySelector('.qty-input');
  if (input) return clampQty(input.value);
  return items.find((item) => item.id === id)?.quantity || 1;
}

function focusInput(id) {
  const input = rowById(id)?.querySelector('.label-input');
  if (!input) return;
  if (document.activeElement !== input) {
    input.focus();
    const end = input.value.length;
    try {
      input.setSelectionRange(end, end);
    } catch {
      // Some mobile browsers reject selection before focus settles.
    }
  }
  const row = input.closest('.item');
  if (!row) return;
  if (id === addingId) {
    listEl.scrollTop = 0;
    return;
  }
  requestAnimationFrame(() => nudgeRowIntoView(row));
}

function nudgeRowIntoView(row) {
  const viewport = window.visualViewport;
  const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  const rect = row.getBoundingClientRect();
  const margin = 16;
  if (rect.bottom > visibleBottom - margin) {
    listEl.scrollTop += rect.bottom - (visibleBottom - margin);
  } else if (rect.top < margin) {
    listEl.scrollTop += rect.top - margin;
  }
}

function readConfig() {
  const config = window.EINKAUF_CONFIG || {};
  const url = String(config.url || '').trim();
  const anonKey = String(config.anonKey || '').trim();
  if (!url || !anonKey || url.includes('YOUR_PROJECT') || anonKey.includes('YOUR_ANON_KEY')) return null;
  return { url, anonKey };
}

async function rpc(name, args) {
  const { data, error } = await supabaseClient.rpc(name, args || {});
  if (error) {
    const failure = new Error(error.message || 'Konnte nicht speichern');
    failure.status = /nicht gefunden/i.test(failure.message) ? 404 : 400;
    throw failure;
  }
  return data;
}

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  if (method === 'GET' && path === '/api/state') return rpc('get_state');
  if (method === 'POST' && path === '/api/items') return rpc('add_item', { p_label: body.label ?? '' });
  let match = path.match(/^\/api\/items\/([^/]+)$/);
  if (match && method === 'PATCH') {
    return rpc('update_item', {
      p_id: decodeURIComponent(match[1]),
      p_label: body.label ?? '',
      p_quantity: body.quantity,
    });
  }
  if (match && method === 'DELETE') return rpc('soft_delete_item', { p_id: decodeURIComponent(match[1]) });
  match = path.match(/^\/api\/items\/([^/]+)\/move$/);
  if (match && method === 'POST') return rpc('move_item', { p_id: decodeURIComponent(match[1]), p_index: body.index });
  match = path.match(/^\/api\/items\/([^/]+)\/place$/);
  if (match && method === 'POST') return rpc('set_place', { p_id: decodeURIComponent(match[1]), p_place: body.place });
  match = path.match(/^\/api\/trips\/([^/]+)$/);
  if (match && method === 'DELETE') return rpc('delete_trip', { p_id: decodeURIComponent(match[1]) });
  if (method === 'POST' && path === '/api/checkout') return rpc('checkout');
  match = path.match(/^\/api\/trash\/([^/]+)\/restore$/);
  if (match && method === 'POST') return rpc('restore_item', { p_id: decodeURIComponent(match[1]) });
  match = path.match(/^\/api\/trash\/([^/]+)$/);
  if (match && method === 'DELETE') return rpc('destroy_item', { p_id: decodeURIComponent(match[1]) });
  if (method === 'POST' && path === '/api/trash/restore-all') return rpc('restore_all');
  if (method === 'DELETE' && path === '/api/trash') return rpc('empty_trash');
  throw new Error('Unbekannte Anfrage');
}

function noteRemote(state) {
  if (!state || typeof state.version !== 'number') return;
  if (!latestRemote || state.version >= latestRemote.version) latestRemote = state;
}

function settle() {
  if (pending === 0 && !drag && latestRemote) applyRemote(latestRemote);
}

function applyRemote(state) {
  if (!state || drag) return;
  if (state.version === appliedVersion) return;
  const draftId = editingId;
  const draftVal = draftId ? captureLabel(draftId) : null;
  const draftQty = draftId ? captureQuantity(draftId) : null;
  appliedVersion = state.version;
  items = state.items.map((item) => ({
    id: item.id,
    label: item.label,
    quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
    place: item.place === 'cart' ? 'cart' : 'list',
    stapleId: item.stapleId || null,
  }));
  history = Array.isArray(state.history) ? state.history : [];
  const trashHorizon = Date.now() - 24 * 60 * 60 * 1000;
  trash = (Array.isArray(state.trash) ? state.trash : [])
    .map((item) => ({
      id: item.id,
      label: item.label,
      quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      place: item.place === 'cart' ? 'cart' : 'list',
      deletedAt: Number(item.deletedAt) || Date.now(),
    }))
    .filter((item) => item.deletedAt > trashHorizon);
  savedRecipes = Array.isArray(state.savedRecipes) ? state.savedRecipes : [];
  staples = (Array.isArray(state.staples) ? state.staples : []).map((staple) => ({
    id: staple.id,
    name: staple.name || '',
    position: Number(staple.position) || 0,
  }));
  window.dispatchEvent(new CustomEvent('einkauf-state'));
  if (draftId) {
    const item = items.find((entry) => entry.id === draftId);
    if (item && draftVal !== null) {
      item.label = draftVal;
      item.quantity = draftQty;
    } else editingId = null;
  }
  if (selectedId && !items.some((item) => item.id === selectedId)) selectedId = null;
  if (addingId && !items.some((item) => item.id === addingId)) addingId = null;
  if (landing) return;
  render();
  if (editingId && document.activeElement?.tagName !== 'INPUT') focusInput(editingId);
}

function remapId(fromId, toId) {
  const row = rowById(fromId);
  if (row) row.dataset.id = toId;
  items.forEach((item) => {
    if (item.id === fromId) item.id = toId;
  });
  if (selectedId === fromId) selectedId = toId;
  if (editingId === fromId) editingId = toId;
  if (addingId === fromId) addingId = toId;
  if (originals.has(fromId)) {
    originals.set(toId, originals.get(fromId));
    originals.delete(fromId);
  }
}

function render() {
  if (drag) return;
  appEl.dataset.view = view;
  titleEl.textContent = view === 'cart'
    ? 'Warenkorb'
    : view === 'history'
      ? 'Kaufverlauf'
      : view === 'trash'
        ? 'Papierkorb'
        : view === 'recipes'
          ? 'Rezepte'
          : view === 'staples'
            ? 'Standardprodukte'
            : 'Einkaufsliste';
  summaryEl.textContent = summaryText();
  const cartCount = units('cart');
  cartCountEl.textContent = String(cartCount);
  cartCountEl.classList.toggle('is-hidden', cartCount === 0);
  trashCountEl.textContent = String(trash.length);
  trashCountEl.classList.toggle('is-hidden', trash.length === 0);
  for (const [button, name] of [[tabList, 'list'], [tabCart, 'cart'], [tabHistory, 'history'], [tabTrash, 'trash'], [tabRecipes, 'recipes'], [tabStaples, 'staples']]) {
    const on = view === name;
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  actionsEl.className = `actions actions-${view}`;
  const showing = visibleItems();
  const selectedVisible = showing.some((item) => item.id === selectedId);
  removeButton.classList.toggle('is-armed', selectedVisible);

  const showHistory = view === 'history';
  const showTrash = view === 'trash';
  const showRecipes = view === 'recipes';
  const showStaples = view === 'staples';
  recipesEl.classList.toggle('is-hidden', !showRecipes);
  staplesEl.classList.toggle('is-hidden', !showStaples);
  historyEl.classList.toggle('is-hidden', !showHistory || history.length === 0);
  trashEl.classList.toggle('is-hidden', !showTrash || trash.length === 0);
  if (showRecipes || showStaples) {
    listEl.classList.add('is-hidden');
    historyEl.classList.add('is-hidden');
    trashEl.classList.add('is-hidden');
    emptyEl.classList.add('is-hidden');
    if (showRecipes) paintRecipes();
    else paintStaples();
    return;
  }
  if (showHistory || showTrash) {
    listEl.classList.add('is-hidden');
    if (showHistory) trashEl.classList.add('is-hidden');
    if (showTrash) historyEl.classList.add('is-hidden');
    emptyEl.classList.toggle('is-hidden', (showHistory ? history.length : trash.length) > 0 || !loaded);
    paintEmpty();
    if (showHistory) renderHistory();
    else renderTrash();
    return;
  }
  historyEl.replaceChildren();
  trashEl.replaceChildren();

  const hasItems = showing.length > 0;
  emptyEl.classList.toggle('is-hidden', hasItems);
  listEl.classList.toggle('is-hidden', !hasItems);
  paintEmpty();

  const existing = new Map([...listEl.querySelectorAll('.item')].map((element) => [element.dataset.id, element]));
  const seen = new Set();
  showing.forEach((item, index) => {
    let element = existing.get(item.id);
    if (!element) {
      element = buildRow(item);
      listEl.appendChild(element);
    }
    seen.add(item.id);
    paintRow(element, item);
    const reference = listEl.children[index] || null;
    if (reference !== element) listEl.insertBefore(element, reference);
  });
  for (const [id, element] of existing) {
    if (!seen.has(id)) element.remove();
  }
}

function paintEmpty() {
  if (!loaded) {
    emptyTitle.textContent = 'Liste wird geladen…';
    emptyCopy.textContent = '';
    return;
  }
  if (setupHint) {
    emptyTitle.textContent = 'Noch nicht verbunden';
    emptyCopy.textContent = setupHint;
    return;
  }
  if (failed && items.length === 0 && history.length === 0) {
    emptyTitle.textContent = 'Keine Verbindung';
    emptyCopy.textContent = 'Die Liste ist gerade nicht erreichbar. Wir versuchen es erneut.';
    return;
  }
  if (view === 'trash') {
    emptyTitle.textContent = 'Der Papierkorb ist leer';
    emptyCopy.textContent = 'Gelöschte Artikel bleiben 24 Stunden und können wiederhergestellt werden.';
    return;
  }
  if (view === 'history') {
    emptyTitle.textContent = 'Noch kein Einkauf';
    emptyCopy.textContent = 'Beende einen Einkauf im Warenkorb. Er erscheint dann hier.';
    return;
  }
  if (view === 'cart') {
    emptyTitle.textContent = 'Der Warenkorb ist leer';
    emptyCopy.textContent = 'Wische in der Liste nach links oder rechts.';
    return;
  }
  emptyTitle.textContent = 'Die Liste ist leer';
  emptyCopy.textContent = 'Tippe auf „Artikel hinzufügen“. Wischen legt einen Artikel in den Warenkorb.';
}

function renderHistory() {
  historyEl.replaceChildren();
  const format = new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  for (const trip of history) {
    const card = document.createElement('article');
    card.className = 'receipt';
    const head = document.createElement('div');
    head.className = 'receipt-head';
    const meta = document.createElement('div');
    const time = document.createElement('p');
    time.className = 'receipt-time';
    time.textContent = format.format(new Date(trip.finishedAt));
    const count = document.createElement('p');
    count.className = 'receipt-count';
    const names = Array.isArray(trip.items) ? trip.items : [];
    count.textContent = productWord(tripUnits(trip));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'trip-delete';
    remove.textContent = 'Löschen';
    remove.addEventListener('click', () => deleteTrip(trip.id));
    meta.append(time, count);
    head.append(meta, remove);
    const list = document.createElement('ul');
    for (const name of names) {
      const entry = document.createElement('li');
      const text = document.createElement('span');
      text.textContent = entryLabel(name) || 'Ohne Namen';
      const amount = document.createElement('span');
      amount.className = 'receipt-qty';
      amount.textContent = `×${entryQuantity(name)}`;
      entry.append(text, amount);
      list.appendChild(entry);
    }
    card.append(head, list);
    historyEl.appendChild(card);
  }
}

function trashLeft(deletedAt) {
  const left = deletedAt + 24 * 60 * 60 * 1000 - Date.now();
  if (left <= 0) return 'wird gelöscht';
  const hours = Math.floor(left / (60 * 60 * 1000));
  if (hours >= 1) return `noch ${hours} Std.`;
  const minutes = Math.max(1, Math.ceil(left / (60 * 1000)));
  return `noch ${minutes} Min.`;
}

function renderTrash() {
  trashEl.replaceChildren();
  for (const item of trash) {
    const card = document.createElement('article');
    card.className = 'receipt trash-card';
    const title = document.createElement('p');
    title.className = 'receipt-time';
    title.textContent = item.label || 'Ohne Namen';
    const meta = document.createElement('p');
    meta.className = 'trash-meta';
    const where = item.place === 'cart' ? 'Warenkorb' : 'Liste';
    meta.textContent = `×${item.quantity || 1} · ${where} · ${trashLeft(item.deletedAt)}`;
    const actions = document.createElement('div');
    actions.className = 'trash-actions';
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'trash-restore';
    restore.textContent = 'Wiederherstellen';
    restore.addEventListener('click', () => restoreItem(item.id));
    const destroy = document.createElement('button');
    destroy.type = 'button';
    destroy.className = 'trash-destroy';
    destroy.textContent = 'Löschen';
    destroy.addEventListener('click', () => destroyItem(item.id));
    actions.append(restore, destroy);
    card.append(title, meta, actions);
    trashEl.appendChild(card);
  }
}

let leaveStaples = () => {};

function showView(next) {
  if (next === view) return;
  if (view === 'staples') leaveStaples();
  if (editingId) commitEdit(editingId);
  view = next;
  selectedId = null;
  editingId = null;
  render();
}

function buildRow(item) {
  const article = document.createElement('article');
  article.className = 'item';
  article.dataset.id = item.id;
  article.setAttribute('role', 'listitem');

  const behind = document.createElement('div');
  behind.className = 'swipe-bg';
  behind.textContent = 'Warenkorb';
  behind.setAttribute('aria-hidden', 'true');

  const face = document.createElement('div');
  face.className = 'item-face';

  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'handle';
  handle.setAttribute('aria-label', 'Reihenfolge ändern');
  handle.appendChild(svgIcon(gripPath, 18, '0 0 22 22'));

  const qty = document.createElement('span');
  qty.className = 'qty';

  const pencil = document.createElement('button');
  pencil.type = 'button';
  pencil.className = 'pencil';
  pencil.setAttribute('aria-label', 'Bezeichnung bearbeiten');
  pencil.appendChild(svgIcon(pencilPath, 20, '0 0 24 24'));

  face.addEventListener('focusout', () => {
    setTimeout(() => {
      if (face.contains(document.activeElement)) return;
      commitEdit(article.dataset.id);
    }, 0);
  });
  face.append(handle, qty, pencil);
  article.append(behind, face);
  return article;
}

function paintRow(element, item) {
  element.classList.toggle('is-selected', item.id === selectedId);
  element.classList.toggle('in-cart', item.place === 'cart');
  element.setAttribute('aria-selected', item.id === selectedId ? 'true' : 'false');
  const behind = element.querySelector('.swipe-bg');
  if (behind) behind.textContent = item.place === 'cart' ? 'Zurück' : 'Warenkorb';
  const face = element.querySelector('.item-face');
  const pencil = face.querySelector('.pencil');
  const qty = face.querySelector('.qty');
  let input = face.querySelector('.label-input');
  let label = face.querySelector('.label');
  const editing = editingId === item.id;
  paintQty(qty, item, editing);

  if (editing) {
    if (!input) {
      label?.remove();
      input = document.createElement('input');
      input.className = 'label-input';
      input.value = item.label;
      input.placeholder = 'Artikel';
      input.maxLength = MAX_LABEL;
      input.enterKeyHint = 'done';
      input.autocomplete = 'off';
      input.setAttribute('aria-label', 'Bezeichnung');
      input.lang = 'de';
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          input.blur();
        } else if (event.key === 'Escape') {
          input.dataset.cancel = '1';
          input.blur();
        }
      });
      input.addEventListener('input', () => {
        const current = items.find((entry) => entry.id === element.dataset.id);
        if (current) current.label = input.value;
      });
      face.insertBefore(input, qty);
    }
    return;
  }

  if (input) input.remove();
  if (!label) {
    label = document.createElement('div');
    label.className = 'label';
    face.insertBefore(label, qty);
  }
  if (item.label) {
    label.textContent = item.label;
    label.classList.remove('is-placeholder');
  } else {
    label.textContent = 'Artikel benennen';
    label.classList.add('is-placeholder');
  }
}

function paintQty(qty, item, editing) {
  if (!qty) return;
  if (editing) {
    if (qty.querySelector('.qty-input')) return;
    qty.classList.add('is-editing');
    qty.replaceChildren();
    const field = document.createElement('input');
    field.className = 'qty-input';
    field.inputMode = 'numeric';
    field.autocomplete = 'off';
    field.value = String(item.quantity || 1);
    field.setAttribute('aria-label', 'Anzahl');
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'qty-step';
    minus.textContent = '−';
    minus.setAttribute('aria-label', 'Anzahl verringern');
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'qty-step';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'Anzahl erhöhen');
    const setQty = (value) => {
      const next = clampQty(value);
      field.value = String(next);
      item.quantity = next;
    };
    const step = (delta) => (event) => {
      event.preventDefault();
      event.stopPropagation();
      setQty(Number(field.value) + delta);
    };
    minus.tabIndex = -1;
    plus.tabIndex = -1;
    minus.addEventListener('pointerdown', step(-1));
    plus.addEventListener('pointerdown', step(1));
    minus.addEventListener('click', (event) => event.stopPropagation());
    plus.addEventListener('click', (event) => event.stopPropagation());
    field.addEventListener('click', (event) => event.stopPropagation());
    field.addEventListener('input', () => {
      item.quantity = clampQty(field.value);
    });
    qty.append(minus, field, plus);
    return;
  }
  qty.classList.remove('is-editing');
  qty.replaceChildren();
  qty.textContent = `×${item.quantity || 1}`;
}

function select(id) {
  selectedId = id;
  render();
}

function beginEdit(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return;
  selectedId = id;
  editingId = id;
  if (!originals.has(id)) originals.set(id, { label: item.label, quantity: item.quantity || 1 });
  render();
  focusInput(id);
}

function commitEdit(id) {
  if (!originals.has(id)) return;
  const item = items.find((entry) => entry.id === id);
  const row = rowById(id);
  const field = row?.querySelector('.label-input');
  const original = originals.get(id);
  originals.delete(id);
  if (item && original) {
    if (field?.dataset.cancel === '1') {
      item.label = original.label;
      item.quantity = original.quantity;
    } else {
      const label = (field ? field.value : item.label).trim().slice(0, MAX_LABEL);
      const quantity = field ? captureQuantity(id) : (item.quantity || 1);
      item.label = label;
      item.quantity = quantity;
      if (!id.startsWith('tmp-') && (label !== original.label || quantity !== original.quantity)) {
        patchItem(id, label, quantity);
      }
    }
  }
  if (editingId === id) editingId = null;
  if (addingId === id) {
    dropIntoPlace(id);
    return;
  }
  setTimeout(() => {
    if (!drag && editingId !== id) render();
  }, 90);
}

function clearLandingStyles() {
  clearTimeout(dropIntoPlace.timer);
  landing = false;
  for (const element of listEl.querySelectorAll('.item')) {
    element.style.transition = '';
    element.style.transform = '';
    element.classList.remove('is-landing');
  }
}

function dropIntoPlace(id) {
  clearTimeout(dropIntoPlace.timer);
  render();
  const before = new Map(
    [...listEl.querySelectorAll('.item')].map((element) => [element.dataset.id, element.getBoundingClientRect()]),
  );
  addingId = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  render();
  if (reduceMotion) return;
  const rows = [...listEl.querySelectorAll('.item')];
  let moved = false;
  for (const element of rows) {
    const previous = before.get(element.dataset.id);
    if (!previous) continue;
    const next = element.getBoundingClientRect();
    const delta = previous.top - next.top;
    if (Math.abs(delta) < 1) continue;
    moved = true;
    element.style.transition = 'none';
    element.style.transform = `translateY(${delta}px)`;
    if (element.dataset.id === id) element.classList.add('is-landing');
  }
  if (!moved) {
    const landed = rowById(id);
    if (landed) landed.classList.add('is-landing');
  }
  landing = true;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      for (const element of rows) {
        if (!element.style.transform && !element.classList.contains('is-landing')) continue;
        element.style.transition = 'transform 560ms cubic-bezier(0.16, 1, 0.3, 1)';
        element.style.transform = '';
      }
    });
  });
  dropIntoPlace.timer = setTimeout(() => {
    landing = false;
    for (const element of rows) {
      element.style.transition = '';
      element.style.transform = '';
      element.classList.remove('is-landing');
    }
    if (!drag) render();
  }, 600);
}

async function patchItem(id, label, quantity) {
  pending += 1;
  try {
    noteRemote(await api(`/api/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ label, quantity }),
    }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
    setStatus(error.status === 0 ? 'offline' : 'retry');
  } finally {
    pending -= 1;
    settle();
  }
}

async function addCell() {
  clearLandingStyles();
  if (editingId) {
    addingId = null;
    commitEdit(editingId);
  }
  const tempId = `tmp-${crypto.randomUUID()}`;
  addingId = tempId;
  view = 'list';
  items.push({ id: tempId, label: '', quantity: 1, place: 'list' });
  selectedId = tempId;
  editingId = tempId;
  originals.set(tempId, { label: '', quantity: 1 });
  loaded = true;
  failed = false;
  render();
  listEl.scrollTop = 0;
  focusInput(tempId);

  pending += 1;
  try {
    const state = await api('/api/items', {
      method: 'POST',
      body: JSON.stringify({ label: '' }),
    });
    noteRemote(state);
    const typed = captureLabel(tempId).trim().slice(0, MAX_LABEL);
    const quantity = captureQuantity(tempId);
    remapId(tempId, state.item.id);
    if (typed || quantity !== 1) {
      const created = items.find((item) => item.id === state.item.id);
      if (created) {
        created.label = typed;
        created.quantity = quantity;
      }
      await patchItem(state.item.id, typed, quantity);
    }
    setStatus('live');
  } catch (error) {
    items = items.filter((item) => item.id !== tempId);
    if (selectedId === tempId) selectedId = null;
    if (editingId === tempId) editingId = null;
    if (addingId === tempId) addingId = null;
    originals.delete(tempId);
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
    render();
  } finally {
    pending -= 1;
    settle();
    if (editingId) focusInput(editingId);
  }
}

async function deleteItem(id) {
  if (!id || !items.some((item) => item.id === id)) {
    toast('Tippe zuerst einen Artikel an.');
    return;
  }
  const previous = items.map((item) => ({ ...item }));
  const previousTrash = trash.map((item) => ({ ...item }));
  const previousSelected = selectedId;
  const removed = items.find((item) => item.id === id);
  items = items.filter((item) => item.id !== id);
  if (removed) {
    trash = [{
      id: removed.id,
      label: removed.label,
      quantity: removed.quantity || 1,
      place: removed.place === 'cart' ? 'cart' : 'list',
      deletedAt: Date.now(),
    }, ...trash.filter((item) => item.id !== id)];
  }
  if (selectedId === id) selectedId = null;
  if (editingId === id) editingId = null;
  if (addingId === id) addingId = null;
  originals.delete(id);
  render();
  if (id.startsWith('tmp-')) return;

  pending += 1;
  try {
    noteRemote(await api(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    setStatus('live');
  } catch (error) {
    if (error.status !== 404) {
      items = previous;
      trash = previousTrash;
      selectedId = previousSelected;
      render();
      toast(error.status === 0 ? 'Keine Verbindung' : error.message);
    }
  } finally {
    pending -= 1;
    settle();
  }
}

async function commitMove(id, index) {
  pending += 1;
  try {
    noteRemote(await api(`/api/items/${encodeURIComponent(id)}/move`, {
      method: 'POST',
      body: JSON.stringify({ index }),
    }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : 'Reihenfolge konnte nicht gespeichert werden.');
    try {
      noteRemote(await api('/api/state'));
    } catch {
      // The next poll retries.
    }
  } finally {
    pending -= 1;
    settle();
  }
}

function startDrag(event, id) {
  if (addingId) {
    commitEdit(addingId);
    return;
  }
  if (editingId) commitEdit(editingId);
  const element = rowById(id);
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const placeholder = document.createElement('div');
  placeholder.className = 'placeholder';
  placeholder.style.height = `${rect.height}px`;
  listEl.insertBefore(placeholder, element);
  element.classList.add('is-lifted');
  element.style.width = `${rect.width}px`;
  element.style.left = `${rect.left}px`;
  element.style.top = `${rect.top}px`;
  document.body.appendChild(element);
  event.target.closest('.handle')?.setPointerCapture?.(event.pointerId);
  drag = {
    id,
    pointerId: event.pointerId,
    element,
    placeholder,
    offsetY: event.clientY - rect.top,
    startY: event.clientY,
    lastY: event.clientY,
  };
  selectedId = id;
  document.body.classList.add('is-dragging');
  requestAnimationFrame(dragScrollLoop);
}

function placePlaceholder(y) {
  const rows = [...listEl.querySelectorAll('.item')];
  let before = null;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) {
      before = row;
      break;
    }
  }
  if (before) listEl.insertBefore(drag.placeholder, before);
  else listEl.appendChild(drag.placeholder);
}

function moveDrag(event) {
  drag.lastY = event.clientY;
  drag.element.style.top = `${event.clientY - drag.offsetY}px`;
  placePlaceholder(event.clientY);
}

function dragScrollLoop() {
  if (!drag) return;
  const rect = listEl.getBoundingClientRect();
  const edge = 72;
  const y = drag.lastY;
  if (y < rect.top + edge) {
    listEl.scrollTop -= Math.ceil((rect.top + edge - y) / 5);
    placePlaceholder(y);
  } else if (y > rect.bottom - edge) {
    listEl.scrollTop += Math.ceil((y - (rect.bottom - edge)) / 5);
    placePlaceholder(y);
  }
  requestAnimationFrame(dragScrollLoop);
}

function finishDrag() {
  const current = drag;
  drag = null;
  document.body.classList.remove('is-dragging');
  const flow = [...listEl.children];
  let toIndex = flow.indexOf(current.placeholder);
  const visible = visibleItems();
  if (toIndex < 0) toIndex = Math.max(0, visible.length - 1);
  current.placeholder.remove();
  current.element.remove();
  const moved = Math.abs(current.lastY - current.startY) > 8;
  const from = visible.findIndex((item) => item.id === current.id);
  if (moved && from >= 0 && toIndex !== from) {
    reorderVisible(current.id, toIndex);
    selectedId = current.id;
    render();
    commitMove(current.id, toIndex);
    return;
  }
  selectedId = current.id;
  render();
}

function reorderVisible(id, toIndex) {
  const place = placeOfView();
  const visible = items.filter((item) => item.place === place);
  const from = visible.findIndex((item) => item.id === id);
  if (from < 0) return;
  const [item] = visible.splice(from, 1);
  visible.splice(Math.max(0, Math.min(toIndex, visible.length)), 0, item);
  const others = items.filter((entry) => entry.place !== place);
  items = place === 'cart' ? [...others, ...visible] : [...visible, ...others];
}

async function moveBetween(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item || id.startsWith('tmp-')) return;
  const place = item.place === 'cart' ? 'list' : 'cart';
  item.place = place;
  if (selectedId === id) selectedId = null;
  render();
  pending += 1;
  try {
    noteRemote(await api(`/api/items/${encodeURIComponent(id)}/place`, {
      method: 'POST',
      body: JSON.stringify({ place }),
    }));
    setStatus('live');
  } catch (error) {
    item.place = place === 'cart' ? 'list' : 'cart';
    render();
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    pending -= 1;
    settle();
  }
}

async function deleteTrip(id) {
  const previous = history.slice();
  history = history.filter((trip) => trip.id !== id);
  render();
  pending += 1;
  try {
    noteRemote(await api(`/api/trips/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    setStatus('live');
  } catch (error) {
    if (error.status !== 404) {
      history = previous;
      render();
      toast(error.status === 0 ? 'Keine Verbindung' : error.message);
    }
  } finally {
    pending -= 1;
    settle();
  }
}

async function checkout() {
  if (units('cart') === 0) {
    toast('Lege zuerst Artikel in den Warenkorb.');
    return;
  }
  finishButton.disabled = true;
  pending += 1;
  try {
    noteRemote(await api('/api/checkout', { method: 'POST' }));
    view = 'history';
    selectedId = null;
    editingId = null;
    toast('Einkauf beendet');
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    finishButton.disabled = false;
    pending -= 1;
    settle();
  }
}

function resetFace(element) {
  const face = element.querySelector('.item-face');
  if (!face) return;
  face.style.transition = 'transform .18s ease';
  face.style.transform = '';
  element.classList.remove('reveal-left', 'reveal-right');
}

function onPointerDown(event) {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const item = event.target.closest('.item');
  if (!item || !listEl.contains(item)) return;
  if (event.target.closest('.handle')) {
    event.preventDefault();
    startDrag(event, item.dataset.id);
    return;
  }
  if (event.target.closest('input, .qty-step, .pencil')) return;
  swipe = {
    pointerId: event.pointerId,
    id: item.dataset.id,
    element: item,
    startX: event.clientX,
    startY: event.clientY,
    dx: 0,
    locked: null,
    target: event.target,
  };
}

function onPointerMove(event) {
  if (drag && event.pointerId === drag.pointerId) {
    moveDrag(event);
    return;
  }
  if (!swipe || event.pointerId !== swipe.pointerId) return;
  const dx = event.clientX - swipe.startX;
  const dy = event.clientY - swipe.startY;
  if (!swipe.locked) {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    if (Math.abs(dx) > Math.abs(dy) * 1.2) {
      swipe.locked = 'x';
      swipe.element.setPointerCapture?.(event.pointerId);
    } else {
      swipe.locked = 'y';
      return;
    }
  }
  if (swipe.locked !== 'x') return;
  const max = swipe.element.offsetWidth;
  const limited = Math.max(-max, Math.min(max, dx));
  swipe.dx = limited;
  const face = swipe.element.querySelector('.item-face');
  face.style.transition = 'none';
  face.style.transform = `translateX(${limited}px)`;
  swipe.element.classList.toggle('reveal-right', limited > 12);
  swipe.element.classList.toggle('reveal-left', limited < -12);
}

function onPointerUp(event) {
  if (drag && event.pointerId === drag.pointerId) {
    finishDrag();
    return;
  }
  if (!swipe || event.pointerId !== swipe.pointerId) return;
  const gesture = swipe;
  swipe = null;
  const threshold = Math.max(72, Math.min(130, gesture.element.offsetWidth * 0.34));
  if (gesture.locked === 'x' && Math.abs(gesture.dx) >= threshold) {
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 500);
    const face = gesture.element.querySelector('.item-face');
    face.style.transition = 'transform .15s ease';
    face.style.transform = `translateX(${gesture.dx > 0 ? gesture.element.offsetWidth : -gesture.element.offsetWidth}px)`;
    moveBetween(gesture.id);
    return;
  }
  if (gesture.locked === 'x') {
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 500);
    resetFace(gesture.element);
    return;
  }
  if (gesture.locked === 'y') return;
  if (gesture.target.closest('.pencil')) beginEdit(gesture.id);
  else select(gesture.id);
}

addButton.addEventListener('click', () => {
  addCell();
});

removeButton.addEventListener('click', () => {
  const selected = visibleItems().find((item) => item.id === selectedId);
  deleteItem(selected ? selected.id : null);
});

finishButton.addEventListener('click', () => {
  checkout();
});

tabList.addEventListener('click', () => showView('list'));
tabCart.addEventListener('click', () => showView('cart'));
tabHistory.addEventListener('click', () => showView('history'));
tabTrash.addEventListener('click', () => showView('trash'));

function confirmAction(message, okLabel) {
  confirmText.textContent = message;
  confirmOk.textContent = okLabel;
  confirmEl.classList.remove('is-hidden');
  return new Promise((resolve) => {
    const finish = (value) => {
      confirmEl.classList.add('is-hidden');
      confirmOk.removeEventListener('click', onOk);
      confirmCancel.removeEventListener('click', onCancel);
      resolve(value);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    confirmOk.addEventListener('click', onOk);
    confirmCancel.addEventListener('click', onCancel);
  });
}

async function restoreItem(id) {
  pending += 1;
  try {
    noteRemote(await api(`/api/trash/${encodeURIComponent(id)}/restore`, { method: 'POST' }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    pending -= 1;
    settle();
  }
}

async function destroyItem(id) {
  pending += 1;
  try {
    noteRemote(await api(`/api/trash/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    pending -= 1;
    settle();
  }
}

restoreAllButton.addEventListener('click', async () => {
  if (trash.length === 0) {
    toast('Der Papierkorb ist leer.');
    return;
  }
  const ok = await confirmAction('Wirklich alle Artikel wiederherstellen?', 'Wiederherstellen');
  if (!ok) return;
  pending += 1;
  try {
    noteRemote(await api('/api/trash/restore-all', { method: 'POST' }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    pending -= 1;
    settle();
  }
});

emptyTrashButton.addEventListener('click', async () => {
  if (trash.length === 0) {
    toast('Der Papierkorb ist leer.');
    return;
  }
  const ok = await confirmAction('Wirklich den Papierkorb leeren? Das kann nicht rückgängig gemacht werden.', 'Leeren');
  if (!ok) return;
  pending += 1;
  try {
    noteRemote(await api('/api/trash', { method: 'DELETE' }));
    setStatus('live');
  } catch (error) {
    toast(error.status === 0 ? 'Keine Verbindung' : error.message);
  } finally {
    pending -= 1;
    settle();
  }
});

listEl.addEventListener('pointerdown', onPointerDown);
document.addEventListener('pointermove', onPointerMove, { passive: true });
document.addEventListener('pointerup', onPointerUp);
document.addEventListener('pointercancel', onPointerUp);
listEl.addEventListener('contextmenu', (event) => {
  if (!event.target.closest('input')) event.preventDefault();
});
listEl.addEventListener('click', (event) => {
  if (suppressClick) {
    suppressClick = false;
    event.preventDefault();
    return;
  }
  const item = event.target.closest('.item');
  if (!item) return;
  if (event.target.closest('.pencil')) beginEdit(item.dataset.id);
  else if (!event.target.closest('input, .qty-step')) select(item.dataset.id);
});

function connect() {
  supabaseClient
    .channel('einkauf-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, () => { refresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, () => { refresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_items' }, () => { refresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_meta' }, () => { refresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'saved_recipes' }, () => { refresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staples' }, () => { refresh(); })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') setStatus('live');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setStatus('retry');
    });
}

async function refresh() {
  try {
    const state = await api('/api/state');
    noteRemote(state);
    failed = false;
    loaded = true;
    settle();
    setStatus('live');
  } catch {
    if (!loaded) {
      failed = true;
      loaded = true;
      render();
    }
    setStatus('offline');
  }
}

initRecipes({
  getClient: () => supabaseClient,
  getConfig: readConfig,
  getView: () => view,
  getSaved: () => savedRecipes,
  showView,
  rpc,
  toast,
  confirm: confirmAction,
  onState(state) {
    noteRemote(state);
    settle();
  },
  onShow(paint) {
    paintRecipes = paint;
  },
});

initStaples({
  getView: () => view,
  getItems: () => items,
  getStaples: () => staples,
  showView,
  rpc,
  toast,
  confirm: confirmAction,
  canSave: () => Boolean(supabaseClient),
  onState(state) {
    noteRemote(state);
    settle();
  },
  onShow(paint) {
    paintStaples = paint;
  },
  onLeave(fn) {
    leaveStaples = fn;
  },
});

const config = readConfig();
if (!config || !window.supabase?.createClient) {
  loaded = true;
  failed = true;
  setupHint = 'Supabase ist noch nicht eingerichtet. In config.js die Projekt-Adresse und den anon key eintragen.';
  render();
} else {
  supabaseClient = window.supabase.createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  connect();
  refresh();
  supabaseClient.rpc('purge_trash').then(() => {}, () => {});
}
setInterval(() => {
  if (supabaseClient && !document.hidden && pending === 0 && !drag) refresh();
}, 8000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && supabaseClient) refresh();
});
