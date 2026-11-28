import { loadRecipe, searchRecipes } from './parse.js';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'GET, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'content-type': 'application/json; charset=utf-8' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'GET') return json({ error: 'Nicht erlaubt' }, 405);
  const url = new URL(req.url);
  const op = url.searchParams.get('op');
  try {
    if (op === 'search') {
      const query = (url.searchParams.get('q') || '').trim();
      if (query.length < 2) return json({ results: [] });
      return json({ results: await searchRecipes(query) });
    }
    if (op === 'recipe') {
      const id = url.searchParams.get('id') || '';
      if (!/^\d+$/.test(id)) return json({ error: 'Rezept nicht gefunden' }, 404);
      const recipe = await loadRecipe(id);
      if (!recipe) return json({ error: 'Rezept nicht gefunden' }, 404);
      return json({ recipe });
    }
    return json({ error: 'Unbekannte Anfrage' }, 400);
  } catch {
    return json({ error: 'Chefkoch ist gerade nicht erreichbar' }, 502);
  }
});
