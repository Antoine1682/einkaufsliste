export function listItemForStaple(items, staple) {
  if (!staple?.id) return null;
  const linked = (items || []).find((item) => item.place === 'list' && item.stapleId === staple.id);
  if (linked) return linked;
  const name = String(staple.name || '').trim().toLowerCase();
  if (!name) return null;
  return (items || []).find((item) => (
    item.place === 'list'
    && !item.stapleId
    && String(item.label || '').trim().toLowerCase() === name
  )) || null;
}

export function stapleQuantity(items, staple) {
  return listItemForStaple(items, staple)?.quantity || 0;
}

const pencilPath = 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z';

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', 'currentColor');
  svg.appendChild(shape);
  return svg;
}

export function initStaples(hooks) {
  const root = document.getElementById('staples');
  const button = document.getElementById('tab-staples');
  if (!root || !button) return;
  let editing = false;
  let busy = Promise.resolve();

  hooks.onLeave?.(() => { editing = false; });

  button.addEventListener('click', () => {
    if (hooks.getView() === 'staples') hooks.showView('list');
    else hooks.showView('staples');
  });

  function sorted() {
    return [...(hooks.getStaples() || [])].sort((a, b) => (a.position - b.position) || String(a.name).localeCompare(String(b.name), 'de'));
  }

  function enqueue(task) {
    busy = busy.then(task, task);
    return busy;
  }

  async function save(name, args) {
    if (!hooks.canSave()) {
      hooks.toast('Keine Verbindung');
      return;
    }
    try {
      const state = await hooks.rpc(name, args);
      hooks.onState(state);
    } catch (error) {
      hooks.toast(error.message || 'Konnte nicht speichern');
    }
  }

  function paint() {
    if (hooks.getView() !== 'staples') {
      editing = false;
      return;
    }
    const focus = document.activeElement?.classList?.contains('staple-rename')
      ? { id: document.activeElement.dataset.id, value: document.activeElement.value, start: document.activeElement.selectionStart }
      : null;
    const list = sorted();
    root.replaceChildren();

    const bar = document.createElement('div');
    bar.className = 'staples-bar';
    const hint = document.createElement('p');
    hint.textContent = editing
      ? 'Namen ändern, löschen oder sortieren.'
      : 'Tippen legt es auf die Liste.';
    const pencil = document.createElement('button');
    pencil.type = 'button';
    pencil.className = 'icon-button';
    pencil.setAttribute('aria-pressed', editing ? 'true' : 'false');
    pencil.setAttribute('aria-label', editing ? 'Bearbeiten beenden' : 'Standardprodukte bearbeiten');
    pencil.title = editing ? 'Fertig' : 'Bearbeiten';
    if (editing) pencil.classList.add('is-on');
    pencil.appendChild(icon(pencilPath));
    pencil.addEventListener('click', () => {
      editing = !editing;
      paint();
    });
    bar.append(hint, pencil);
    root.appendChild(bar);

    if (editing) {
      const form = document.createElement('form');
      form.className = 'staple-add';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 140;
      input.placeholder = 'Neues Produkt';
      input.setAttribute('aria-label', 'Neues Produkt');
      const add = document.createElement('button');
      add.type = 'submit';
      add.textContent = 'Hinzufügen';
      form.append(input, add);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const name = input.value.trim();
        if (!name) {
          hooks.toast('Bitte einen Namen eingeben.');
          return;
        }
        input.value = '';
        enqueue(() => save('add_staple', { p_name: name }));
      });
      root.appendChild(form);
    }

    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'staples-empty';
      empty.textContent = editing
        ? 'Noch nichts eingetragen.'
        : 'Noch keine Standardprodukte. Tippe auf den Stift und füge etwas hinzu, das ihr oft braucht.';
      root.appendChild(empty);
      return;
    }

    list.forEach((staple, index) => {
      const row = document.createElement('div');
      row.className = 'staple';
      row.dataset.id = staple.id;
      if (editing) {
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'staple-move';
        up.textContent = '↑';
        up.setAttribute('aria-label', 'Nach oben');
        up.disabled = index === 0;
        up.addEventListener('click', () => enqueue(() => save('move_staple', { p_id: staple.id, p_index: index - 1 })));
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'staple-move';
        down.textContent = '↓';
        down.setAttribute('aria-label', 'Nach unten');
        down.disabled = index === list.length - 1;
        down.addEventListener('click', () => enqueue(() => save('move_staple', { p_id: staple.id, p_index: index + 1 })));
        const name = document.createElement('input');
        name.type = 'text';
        name.className = 'staple-rename';
        name.maxLength = 140;
        name.value = staple.name;
        name.dataset.id = staple.id;
        name.setAttribute('aria-label', `${staple.name} umbenennen`);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'staple-delete';
        remove.textContent = 'Löschen';
        remove.addEventListener('click', async () => {
          const ok = await hooks.confirm('Möchtest du es wirklich löschen?', 'Löschen');
          if (!ok) return;
          enqueue(() => save('delete_staple', { p_id: staple.id }));
        });
        row.append(up, down, name, remove);
      } else {
        const hit = document.createElement('button');
        hit.type = 'button';
        hit.className = 'staple-hit';
        hit.textContent = staple.name;
        hit.addEventListener('click', () => {
          const current = stapleQuantity(hooks.getItems(), staple);
          if (current >= 99) {
            hooks.toast('Höchstens 99.');
            return;
          }
          enqueue(() => save('bump_staple', { p_id: staple.id, p_delta: 1 }));
        });
        row.appendChild(hit);
        const quantity = stapleQuantity(hooks.getItems(), staple);
        if (quantity > 0) {
          const counter = document.createElement('div');
          counter.className = 'staple-counter';
          const minus = document.createElement('button');
          minus.type = 'button';
          minus.textContent = '−';
          minus.setAttribute('aria-label', 'Weniger');
          minus.addEventListener('click', () => enqueue(() => save('bump_staple', { p_id: staple.id, p_delta: -1 })));
          const count = document.createElement('span');
          count.textContent = String(quantity);
          const plus = document.createElement('button');
          plus.type = 'button';
          plus.textContent = '+';
          plus.setAttribute('aria-label', 'Mehr');
          plus.disabled = quantity >= 99;
          plus.addEventListener('click', () => enqueue(() => save('bump_staple', { p_id: staple.id, p_delta: 1 })));
          counter.append(minus, count, plus);
          row.appendChild(counter);
        }
      }
      root.appendChild(row);
    });

    if (focus) {
      const input = root.querySelector(`.staple-rename[data-id="${CSS.escape(focus.id)}"]`);
      if (input) {
        input.value = focus.value;
        input.focus();
        try { input.setSelectionRange(focus.start, focus.start); } catch { /* mobile */ }
      }
    }
  }

  root.addEventListener('focusout', (event) => {
    const input = event.target.closest?.('.staple-rename');
    if (!input || !root.contains(input)) return;
    const staple = sorted().find((entry) => entry.id === input.dataset.id);
    if (!staple) return;
    const next = input.value.trim();
    if (!next || next === staple.name) {
      input.value = staple.name;
      return;
    }
    enqueue(() => save('rename_staple', { p_id: staple.id, p_name: next }));
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !event.target.classList?.contains('staple-rename')) return;
    event.preventDefault();
    event.target.blur();
  });

  hooks.onShow(paint);
}
