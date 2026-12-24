import "dotenv/config";
import mongoose from "mongoose";
import db from "../config/db.js";
import SimpleProduct from "../models/product.models.js";
import { invalidateCachePrefix } from "../services/cache.service.js";

const isApply = process.argv.includes("--apply");
const productDescription = "The Hydration Duo pairs the Soothing Body Lotion with the Face Cream + Sunscreen SPF 30++ to keep skin soft, nourished, and hydrated from head to toe. Enjoy long-lasting moisture for the body alongside daily SPF protection for the face — a simple way to care for skin all day, every day.";
const productMetaTitle = "Hydration Duo: Body Lotion + Face Cream SPF 30++ | Alora Radiance";
const productMetaDescription = "Hydration Duo combines Soothing Body Lotion with Face Cream + Sunscreen SPF 30++ for lasting body hydration and daily facial sun protection.";
const productIngredients = "Soothing Body Lotion — Niacinamide, Hyaluronic Acid, Shea Butter, Mango Seed Butter, Ceramide NP, Aloe Vera Extract & Almond Oil. Face Cream + Sunscreen SPF 30++ — Hyaluronic Acid, Niacinamide, Azelaic Acid, Ceramide NP, Mulberry Extract & Green Tea Extract.";

const makeFaqSchema = (faqs) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map(({ question, answer }) => ({
    "@type": "Question",
    name: question,
    acceptedAnswer: { "@type": "Answer", text: answer }
  }))
});

const buildProductUpdate = (product) => {
  const faqs = (product.faqs || []).filter(({ question = "", answer = "" }) => (
    !/face scrub|\bscrub\b/i.test(`${question} ${answer}`)
  ));
  const schema = JSON.parse(product.schema || "[]");

  for (const entry of schema) {
    if (entry["@type"] === "Product") entry.description = productMetaDescription;
    if (entry["@type"] === "FAQPage") Object.assign(entry, makeFaqSchema(faqs));
  }

  return {
    description: productDescription,
    ingredients: productIngredients,
    metaTitle: productMetaTitle,
    metaDescription: productMetaDescription,
    faqs,
    schema: JSON.stringify(schema, null, 2)
  };
};

async function main() {
  console.log(`[fix-hydration-duo] Mode: ${isApply ? "APPLY" : "DRY-RUN"}`);
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is not set. No product changes were made.");
  }

  await db();
  try {
    const product = await SimpleProduct.findOne({ slug: "hydration-duo", name: "Hydration Duo" }).lean();
    if (!product) throw new Error("Hydration Duo product record was not found.");

    const update = buildProductUpdate(product);
    console.log("Hydration Duo will use Body Lotion + Face Cream/SPF in its description, ingredients, metadata, and FAQs.");
    if (!isApply) {
      console.log("Dry-run only. Re-run with --apply to update the MongoDB product record.");
      return;
    }

    await SimpleProduct.collection.updateOne(
      { _id: product._id, slug: "hydration-duo", name: "Hydration Duo" },
      { $set: update }
    );
    await Promise.all([
      invalidateCachePrefix("products:"),
      invalidateCachePrefix("product:detail:"),
      invalidateCachePrefix("ssr:product")
    ]);
    console.log("Hydration Duo product content updated and product caches invalidated.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("[fix-hydration-duo] Failed:", error.message);
  process.exitCode = 1;
});
