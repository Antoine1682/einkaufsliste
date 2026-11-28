import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractRecipes,
  recipeFromApi,
  recipeFromJsonLd,
  searchFromApi,
  searchFromHtml,
} from '../supabase/functions/chefkoch/parse.js';
import { ingredientLabel, scaledLabels, swipeAxis, swipeCommit } from '../public/recipes.js';

test('reads a Chefkoch API recipe and a search payload', () => {
  const recipe = recipeFromApi({
    id: '109175',
    title: 'Pfannkuchen',
    servings: 4,
    preparationTime: 25,
    instructions: 'Teig verrühren.\n\nGoldbraun backen.',
    previewImageUrlTemplate: 'https://img.chefkoch-cdn.de/rezepte/109175/bilder/1-{format}.jpg',
    siteUrl: 'https://www.chefkoch.de/rezepte/109175/',
    rating: { rating: 4.6 },
    ingredientGroups: [{
      ingredients: [
        { amount: 200, unit: 'g', name: 'Mehl' },
        { amount: 2, unit: '', name: 'Eier' },
      ],
    }],
  });
  assert.equal(recipe.servings, 4);
  assert.equal(recipe.prepMinutes, 25);
  assert.equal(recipe.imageUrl.includes('crop-360x240'), true);
  assert.deepEqual(scaledLabels(recipe, 2), ['100 g Mehl', '1 Eier']);

  const hits = searchFromApi({
    results: [{ recipe: { id: '5', title: 'Suppe', preparationTime: 10, rating: { rating: 3 } } }],
  });
  assert.equal(hits[0].title, 'Suppe');
  assert.equal(hits[0].prepMinutes, 10);
});

test('reads schema.org JSON-LD and search HTML', () => {
  const [node] = extractRecipes({
    '@graph': [{
      '@type': 'Recipe',
      name: 'Salat',
      recipeYield: '2 Portionen',
      totalTime: 'PT1H15M',
      recipeIngredient: ['1 Gurke', 'Salz'],
      recipeInstructions: [{ '@type': 'HowToStep', text: 'Schneiden.' }],
    }],
  });
  const recipe = recipeFromJsonLd(node, '9');
  assert.equal(recipe.title, 'Salat');
  assert.equal(recipe.servings, 2);
  assert.equal(recipe.prepMinutes, 75);
  assert.deepEqual(recipe.steps, ['Schneiden.']);
  assert.equal(ingredientLabel({ amount: null, unit: '', name: '1 Gurke' }), '1 Gurke');

  const html = '<a href="/rezepte/42/Pfannkuchen.html"><img alt="Pfannkuchen" src="https://img.example/p.jpg"></a>';
  const found = searchFromHtml(html);
  assert.equal(found[0].id, '42');
  assert.equal(found[0].title, 'Pfannkuchen');
});

test('a sideways swipe commits and a vertical drag does not', () => {
  assert.equal(swipeAxis(-40, 8), 'x');
  assert.equal(swipeAxis(12, 40), 'y');
  assert.equal(swipeAxis(4, 3), null);
  assert.equal(swipeCommit(-120, 320), true);
  assert.equal(swipeCommit(20, 320), false);
});
