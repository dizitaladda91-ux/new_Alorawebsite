import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildIngredientProductQuery,
  DEFAULT_HOMEPAGE_INGREDIENTS
} from "../backend/controllers/homepageIngredients.controllers.js";
import HomepageIngredients from "../backend/models/homepageIngredients.models.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("homepage ingredient defaults include complete, editable guides", () => {
  const ingredients = DEFAULT_HOMEPAGE_INGREDIENTS.ingredients;
  const names = ingredients.map(ingredient => ingredient.name);

  assert.deepEqual(names, [
    "Saffron",
    "Niacinamide",
    "Hyaluronic Acid",
    "Shea Butter",
    "Salicylic Acid",
    "Walnut"
  ]);

  for (const ingredient of ingredients) {
    assert.ok(ingredient.seoTitle);
    assert.ok(ingredient.seoDescription);
    assert.ok(ingredient.shortDescription);
    assert.ok(ingredient.fullDescription);
    assert.ok(ingredient.articleIntro);
    assert.ok(ingredient.pageSections.length >= 5);
    assert.ok(ingredient.imageAlt);
    assert.ok(ingredient.productSlugs.length > 0);

    const imagePath = path.join(projectRoot, "frontend", ingredient.imageUrl.replace(/^\/static\//, "static\\"));
    assert.ok(fs.existsSync(imagePath), `${ingredient.name} image should exist`);
  }
});

test("Vercel routes ingredient guide URLs to the SSR handler", () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "vercel.json"), "utf8"));
  const ingredientRewrite = vercelConfig.rewrites.find(rule => rule.source === "/ingredients/([^/]+)");

  assert.equal(ingredientRewrite?.destination, "/api/index.js");
});

test("homepage ingredient cards can be saved without an image URL", () => {
  const content = new HomepageIngredients({
    ingredients: [{
      slug: "test-ingredient",
      name: "Test ingredient",
      shortDescription: "A short summary.",
      fullDescription: "An introduction.",
      articleIntro: "An introduction.",
      imageAlt: "Test ingredient"
    }]
  });

  assert.equal(content.ingredients[0].imageUrl, "");
  assert.notEqual(HomepageIngredients.schema.path("ingredients").schema.path("imageUrl").options.required, true);
});

test("related products match the ingredient name in the product ingredients field", () => {
  const query = buildIngredientProductQuery({ name: "Hyaluronic Acid", slug: "hyaluronic-acid" });
  const pattern = new RegExp(query.ingredients.$regex, query.ingredients.$options);

  assert.equal(query.isAvailable.$ne, false);
  assert.equal(query.ingredients.$options, "i");
  assert.match("Water, Hyaluronic Acid, Glycerin", pattern);
  assert.doesNotMatch("Water, Niacinamide, Glycerin", pattern);
});

test("ingredient names are escaped before building product search patterns", () => {
  const query = buildIngredientProductQuery({ name: "Vitamin C (10%)" });
  const pattern = new RegExp(query.ingredients.$regex, query.ingredients.$options);

  assert.match("Vitamin C (10%) serum", pattern);
  assert.doesNotMatch("Vitamin C 10 serum", pattern);
});
