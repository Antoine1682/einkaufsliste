const browserHeaders = {
  accept: 'application/json,text/html;q=0.9,*/*;q=0.8',
  'accept-language': 'de-DE,de;q=0.9',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
};

export function imageFromTemplate(template) {
  if (!template) return '';
  return String(template)
    .replace('{format}', 'crop-360x240')
    .replace('<format>', 'crop-360x240');
}

export function minutesFromDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const text = String(value || '');
  const match = text.match(/PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!match) return null;
  return (Number(match[1] || 0) * 60) + Number(match[2] || 0) || null;
}

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function walkNodes(node, found) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((entry) => walkNodes(entry, found));
    return;
  }
  const type = node['@type'];
  const types = asArray(type).map((entry) => String(entry).toLowerCase());
  if (types.includes('recipe')) found.push(node);
  if (node['@graph']) walkNodes(node['@graph'], found);
  Object.values(node).forEach((entry) => {
    if (entry && typeof entry === 'object') walkNodes(entry, found);
  });
}

export function extractRecipes(jsonLd) {
  const found = [];
  asArray(jsonLd).forEach((node) => walkNodes(node, found));
  return found;
}

export function recipeFromJsonLd(node, id) {
  const ingredients = asArray(node.recipeIngredient).map((line) => ({
    amount: null,
    unit: '',
    name: String(line).replace(/\s+/g, ' ').trim(),
  })).filter((item) => item.name);
  const steps = [];
  const instructions = node.recipeInstructions;
  if (typeof instructions === 'string') {
    instructions.split(/\n+/).map((line) => line.trim()).filter(Boolean).forEach((text) => steps.push(text));
  } else {
    asArray(instructions).forEach((step) => {
      if (typeof step === 'string') steps.push(step.trim());
      else if (step?.text) steps.push(String(step.text).trim());
      else if (step?.itemListElement) {
        asArray(step.itemListElement).forEach((item) => {
          if (item?.text) steps.push(String(item.text).trim());
        });
      }
    });
  }
  const image = Array.isArray(node.image) ? node.image[0] : (node.image?.url || node.image || '');
  const yieldText = String(node.recipeYield || '');
  const yieldMatch = yieldText.match(/\d+/);
  const rating = Number(node.aggregateRating?.ratingValue);
  return {
    id: String(id || ''),
    title: String(node.name || '').trim(),
    imageUrl: typeof image === 'string' ? image : '',
    sourceUrl: String(node.url || node.mainEntityOfPage || ''),
    servings: yieldMatch ? Number(yieldMatch[0]) : 1,
    rating: Number.isFinite(rating) ? rating : null,
    prepMinutes: minutesFromDuration(node.totalTime || node.prepTime),
    ingredients,
    steps: steps.filter(Boolean),
  };
}

export function recipeFromApi(data) {
  const groups = data.ingredientGroups || data.ingredients || [];
  const ingredients = [];
  const list = Array.isArray(groups) && groups[0]?.ingredients
    ? groups.flatMap((group) => group.ingredients || [])
    : groups;
  for (const item of list || []) {
    const name = String(item.name || item.ingredient || '').trim();
    if (!name) continue;
    const amount = typeof item.amount === 'number' ? item.amount : (item.amount ? Number(String(item.amount).replace(',', '.')) : null);
    ingredients.push({
      amount: Number.isFinite(amount) ? amount : null,
      unit: String(item.unit || '').trim(),
      name,
    });
  }
  const rawSteps = data.instructions || data.preparation || data.miscText || '';
  const steps = String(rawSteps)
    .split(/\n+/)
    .map((line) => line.replace(/^\s*\d+[.)]\s*/, '').trim())
    .filter(Boolean);
  const ratingValue = Number(data.rating?.rating ?? data.rating?.score ?? data.rating);
  return {
    id: String(data.id || ''),
    title: String(data.title || '').trim(),
    imageUrl: imageFromTemplate(data.previewImageUrlTemplate) || data.previewImageUrl || '',
    sourceUrl: data.siteUrl || (data.id ? `https://www.chefkoch.de/rezepte/${data.id}/` : ''),
    servings: Number(data.servings) > 0 ? Number(data.servings) : 1,
    rating: Number.isFinite(ratingValue) ? ratingValue : null,
    prepMinutes: minutesFromDuration(data.preparationTime),
    ingredients,
    steps,
  };
}

export function searchFromApi(payload) {
  const rows = payload?.results || payload?.recipes || payload || [];
  return asArray(rows).map((entry) => {
    const recipe = entry.recipe || entry;
    if (!recipe?.id && !recipe?.title) return null;
    return {
      id: String(recipe.id || ''),
      title: String(recipe.title || '').trim(),
      imageUrl: imageFromTemplate(recipe.previewImageUrlTemplate) || recipe.previewImageUrl || '',
      rating: Number(recipe.rating?.rating ?? recipe.rating?.score ?? NaN) || null,
      prepMinutes: minutesFromDuration(recipe.preparationTime),
      sourceUrl: recipe.siteUrl || '',
    };
  }).filter((item) => item && item.id && item.title);
}

export function searchFromHtml(html) {
  const results = [];
  const seen = new Set();
  const pattern = /\/rezepte\/(\d+)\/[^"'<\s]*/g;
  let match = pattern.exec(html);
  while (match) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      const slice = html.slice(Math.max(0, match.index - 400), match.index + 500);
      const title = slice.match(/alt="([^"]+)"/)?.[1]
        || slice.match(/title="([^"]+)"/)?.[1]
        || `Rezept ${id}`;
      const image = slice.match(/src="(https?:\/\/[^"]+)"/)?.[1] || '';
      results.push({
        id,
        title: title.replace(/&amp;/g, '&').trim(),
        imageUrl: image,
        rating: null,
        prepMinutes: null,
        sourceUrl: `https://www.chefkoch.de/rezepte/${id}/`,
      });
    }
    match = pattern.exec(html);
    if (results.length >= 12) break;
  }
  return results;
}

export function jsonLdFromHtml(html) {
  const blocks = [];
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match = pattern.exec(html);
  while (match) {
    try {
      blocks.push(JSON.parse(match[1]));
    } catch {
      // Ignore a block that is not JSON.
    }
    match = pattern.exec(html);
  }
  return blocks;
}

async function fetchText(url, accept) {
  const response = await fetch(url, {
    headers: { ...browserHeaders, accept: accept || browserHeaders.accept },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

export async function searchRecipes(query) {
  const q = encodeURIComponent(query);
  const apiUrls = [
    `https://api.chefkoch.de/v2/recipes?query=${q}&limit=12&offset=0`,
    `https://api.chefkoch.de/v2/search/recipe?query=${q}&limit=12`,
  ];
  for (const url of apiUrls) {
    try {
      const text = await fetchText(url, 'application/json');
      const parsed = searchFromApi(JSON.parse(text));
      if (parsed.length) return parsed;
    } catch {
      // Try the next source.
    }
  }
  const html = await fetchText(`https://www.chefkoch.de/rs/s0/${q}/Rezepte.html`, 'text/html');
  return searchFromHtml(html);
}

export async function loadRecipe(id) {
  try {
    const text = await fetchText(`https://api.chefkoch.de/v2/recipes/${id}`, 'application/json');
    const recipe = recipeFromApi(JSON.parse(text));
    if (recipe.title && recipe.ingredients.length) return recipe;
  } catch {
    // Fall back to the public recipe page.
  }
  const html = await fetchText(`https://www.chefkoch.de/rezepte/${id}/`, 'text/html');
  const recipes = jsonLdFromHtml(html).flatMap((block) => extractRecipes(block));
  if (!recipes.length) return null;
  const recipe = recipeFromJsonLd(recipes[0], id);
  if (!recipe.sourceUrl) recipe.sourceUrl = `https://www.chefkoch.de/rezepte/${id}/`;
  return recipe.title ? recipe : null;
}
