export function formatAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return '';
  const rounded = Math.round(number * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) return String(Math.round(rounded));
  return String(rounded).replace('.', ',');
}

export function ingredientLabel(ingredient, factor = 1) {
  const name = String(ingredient?.name || '').trim();
  const unit = String(ingredient?.unit || '').trim();
  let amount = ingredient?.amount;
  if (typeof amount === 'string' && amount.trim()) {
    const parsed = Number(amount.replace(',', '.'));
    amount = Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof amount === 'number' && Number.isFinite(amount) && factor !== 1) amount *= factor;
  const amountText = typeof amount === 'number' ? formatAmount(amount) : '';
  return [amountText, unit, name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function scaledLabels(recipe, servings) {
  const base = Number(recipe.servings) > 0 ? Number(recipe.servings) : 1;
  const next = Number(servings) > 0 ? Number(servings) : base;
  const factor = next / base;
  const labels = [];
  const seen = new Set();
  for (const ingredient of recipe.ingredients || []) {
    const label = ingredientLabel(ingredient, factor);
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
  }
  return labels;
}

export function initRecipes(hooks) {
  const root = document.getElementById('recipes');
  const button = document.getElementById('tab-recipes');
  if (!root || !button) return;
  let mode = 'search';
  let query = '';
  let results = [];
  let recipe = null;
  let servings = 1;
  let saved = [];
  let busy = false;
  let message = '';

  function client() {
    return hooks.getClient();
  }

  function paintSaved(list) {
    saved = list || [];
    if (hooks.getView() === 'recipes' && mode === 'saved' && !recipe) render();
  }

  window.addEventListener('einkauf-state', () => {
    paintSaved(hooks.getSaved());
  });

  button.addEventListener('click', () => {
    hooks.showView('recipes');
    if (mode === 'saved') render();
  });

  function config() {
    return hooks.getConfig();
  }

  async function search() {
    const cfg = config();
    if (!cfg) {
      message = 'Supabase ist noch nicht eingerichtet.';
      render();
      return;
    }
    const term = query.trim();
    if (term.length < 2) {
      message = 'Bitte mindestens 2 Buchstaben eingeben.';
      render();
      return;
    }
    busy = true;
    message = '';
    recipe = null;
    render();
    try {
      const response = await fetch(`${cfg.url.replace(/\/$/, '')}/functions/v1/chefkoch?op=search&q=${encodeURIComponent(term)}`, {
        headers: { apikey: cfg.anonKey, authorization: `Bearer ${cfg.anonKey}` },
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Suche fehlgeschlagen');
      results = payload.results || [];
      message = results.length ? '' : 'Keine Rezepte gefunden.';
    } catch (error) {
      results = [];
      message = error.message || 'Chefkoch ist gerade nicht erreichbar.';
    } finally {
      busy = false;
      render();
    }
  }

  async function openRecipe(id) {
    const cfg = config();
    if (!cfg) return;
    busy = true;
    message = '';
    render();
    try {
      const response = await fetch(`${cfg.url.replace(/\/$/, '')}/functions/v1/chefkoch?op=recipe&id=${encodeURIComponent(id)}`, {
        headers: { apikey: cfg.anonKey, authorization: `Bearer ${cfg.anonKey}` },
      });
      const payload = await response.json();
      if (!response.ok || !payload.recipe) throw new Error(payload.error || 'Rezept nicht gefunden');
      recipe = payload.recipe;
      servings = recipe.servings || 1;
    } catch (error) {
      recipe = null;
      message = error.message || 'Rezept nicht gefunden';
    } finally {
      busy = false;
      render();
    }
  }

  function openSaved(item) {
    recipe = {
      id: item.chefkochId,
      title: item.title,
      imageUrl: item.imageUrl,
      sourceUrl: item.sourceUrl,
      servings: item.servings || 1,
      rating: item.rating,
      prepMinutes: item.prepMinutes,
      ingredients: item.ingredients || [],
      steps: item.steps || [],
      savedId: item.id,
    };
    servings = recipe.servings || 1;
    mode = 'saved';
    render();
  }

  async function remember(current) {
    const db = client();
    if (!db || !current?.id) return;
    const { error } = await db.from('saved_recipes').upsert({
      chefkoch_id: String(current.id),
      title: current.title,
      image_url: current.imageUrl || null,
      source_url: current.sourceUrl || null,
      servings: current.servings || 1,
      rating: current.rating,
      prep_minutes: current.prepMinutes,
      ingredients: current.ingredients || [],
      steps: current.steps || [],
    }, { onConflict: 'chefkoch_id' });
    if (error) throw error;
  }

  async function addIngredients() {
    if (!recipe) return;
    const labels = scaledLabels(recipe, servings);
    if (!labels.length) {
      hooks.toast('Dieses Rezept hat keine Zutaten.');
      return;
    }
    busy = true;
    render();
    try {
      try {
        await remember(recipe);
      } catch {
        hooks.toast('Das Rezept konnte nicht gespeichert werden.');
      }
      const state = await hooks.rpc('add_ingredients', { p_labels: labels });
      hooks.onState(state);
      const added = state.added || 0;
      const skipped = state.skipped || 0;
      hooks.toast(skipped
        ? `${added} Zutaten hinzugefügt, ${skipped} waren schon da.`
        : `${added} Zutaten hinzugefügt.`);
      hooks.showView('list');
    } catch (error) {
      hooks.toast(error.message || 'Konnte die Zutaten nicht hinzufügen.');
    } finally {
      busy = false;
      render();
    }
  }

  async function removeSaved(id) {
    const db = client();
    if (!db) return;
    const { error } = await db.from('saved_recipes').delete().eq('id', id);
    if (error) {
      hooks.toast(error.message || 'Konnte das Rezept nicht entfernen.');
      return;
    }
    recipe = null;
    hooks.toast('Rezept entfernt.');
  }

  function resultCard(item, onOpen) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'recipe-hit';
    if (item.imageUrl) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = item.imageUrl;
      card.appendChild(img);
    }
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = item.title;
    text.appendChild(title);
    const meta = [item.rating ? `${Number(item.rating).toFixed(1).replace('.', ',')} ★` : '', item.prepMinutes ? `${item.prepMinutes} Min.` : '']
      .filter(Boolean).join(' · ');
    if (meta) {
      const line = document.createElement('small');
      line.textContent = meta;
      text.appendChild(line);
    }
    card.appendChild(text);
    card.addEventListener('click', onOpen);
    return card;
  }

  function render() {
    if (hooks.getView() !== 'recipes') return;
    saved = hooks.getSaved() || [];
    root.replaceChildren();
    const home = document.createElement('button');
    home.type = 'button';
    home.className = 'recipe-home';
    home.textContent = '← Zurück';
    home.addEventListener('click', () => hooks.showView('list'));
    root.appendChild(home);
    const bar = document.createElement('div');
    bar.className = 'recipe-switch';
    for (const [id, label] of [['search', 'Suche'], ['saved', 'Meine Rezepte']]) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.textContent = label;
      tab.className = mode === id ? 'is-on' : '';
      tab.addEventListener('click', () => {
        mode = id;
        recipe = null;
        message = '';
        render();
      });
      bar.appendChild(tab);
    }
    root.appendChild(bar);

    if (recipe) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'recipe-back';
      back.textContent = mode === 'saved' ? '← Meine Rezepte' : '← Zur Suche';
      back.addEventListener('click', () => {
        recipe = null;
        render();
      });
      root.appendChild(back);
      const detail = document.createElement('article');
      detail.className = 'recipe-detail';
      if (recipe.imageUrl) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = recipe.imageUrl;
        detail.appendChild(img);
      }
      const heading = document.createElement('h2');
      heading.textContent = recipe.title;
      detail.appendChild(heading);
      const meta = document.createElement('p');
      meta.className = 'recipe-meta';
      meta.textContent = [
        recipe.rating ? `${Number(recipe.rating).toFixed(1).replace('.', ',')} ★` : '',
        recipe.prepMinutes ? `${recipe.prepMinutes} Min.` : '',
      ].filter(Boolean).join(' · ');
      if (meta.textContent) detail.appendChild(meta);
      const portions = document.createElement('div');
      portions.className = 'recipe-servings';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.addEventListener('click', () => {
        servings = Math.max(1, servings - 1);
        render();
      });
      const count = document.createElement('span');
      count.textContent = `${servings} Portionen`;
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.addEventListener('click', () => {
        servings = Math.min(99, servings + 1);
        render();
      });
      portions.append(minus, count, plus);
      detail.appendChild(portions);
      const list = document.createElement('ul');
      scaledLabels(recipe, servings).forEach((label) => {
        const li = document.createElement('li');
        li.textContent = label;
        list.appendChild(li);
      });
      detail.appendChild(list);
      if (recipe.steps?.length) {
        const stepsTitle = document.createElement('h3');
        stepsTitle.textContent = 'Zubereitung';
        detail.appendChild(stepsTitle);
        const steps = document.createElement('ol');
        recipe.steps.forEach((step) => {
          const li = document.createElement('li');
          li.textContent = step;
          steps.appendChild(li);
        });
        detail.appendChild(steps);
      }
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'recipe-add';
      add.textContent = busy ? 'Wird hinzugefügt…' : 'Zutaten hinzufügen';
      add.disabled = busy;
      add.addEventListener('click', addIngredients);
      detail.appendChild(add);
      if (recipe.sourceUrl) {
        const link = document.createElement('a');
        link.href = recipe.sourceUrl;
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = 'Auf Chefkoch öffnen';
        detail.appendChild(link);
      }
      if (recipe.savedId) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'recipe-remove';
        remove.textContent = 'Rezept entfernen';
        remove.addEventListener('click', () => removeSaved(recipe.savedId));
        detail.appendChild(remove);
      }
      root.appendChild(detail);
      return;
    }

    if (mode === 'search') {
      const form = document.createElement('form');
      form.className = 'recipe-search';
      const input = document.createElement('input');
      input.type = 'search';
      input.placeholder = 'Rezept suchen, z. B. Pfannkuchen';
      input.value = query;
      input.addEventListener('input', () => { query = input.value; });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.textContent = 'Suchen';
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        search();
      });
      form.append(input, submit);
      root.appendChild(form);
      if (busy) {
        const note = document.createElement('p');
        note.className = 'recipe-note';
        note.textContent = 'Suche läuft…';
        root.appendChild(note);
      } else if (message) {
        const note = document.createElement('p');
        note.className = 'recipe-note';
        note.textContent = message;
        root.appendChild(note);
      }
      results.forEach((item) => {
        root.appendChild(resultCard(item, () => openRecipe(item.id)));
      });
      return;
    }

    if (!saved.length) {
      const note = document.createElement('p');
      note.className = 'recipe-note';
      note.textContent = 'Noch keine gespeicherten Rezepte. Zutaten eines Rezepts hinzufügen, dann liegt es hier.';
      root.appendChild(note);
      return;
    }
    saved.forEach((item) => {
      root.appendChild(resultCard({
        title: item.title,
        imageUrl: item.imageUrl,
        rating: item.rating,
        prepMinutes: item.prepMinutes,
      }, () => openSaved(item)));
    });
  }

  hooks.onShow(render);
}
