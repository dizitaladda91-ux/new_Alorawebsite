import "dotenv/config";
import mongoose from "mongoose";
import db from "../backend/config/db.js";
import SimpleProduct from "../backend/models/product.models.js";

const isApply = process.argv.includes("--apply");

const NEW_DESCRIPTION =
  "The Hydration Duo pairs the Soothing Body Lotion with the Face Cream + Sunscreen SPF 30++ to keep skin soft, nourished, and protected from head to toe. Enjoy lasting moisture for the body alongside daily hydration and broad-spectrum SPF 30++ sun protection for the face.";

const NEW_INGREDIENTS =
  "Soothing Body Lotion (Aqua, Shea Butter, Aloe Vera Extract, Glycerin, Vitamin E, Almond Oil) & Face Cream + Sunscreen SPF 30++ (Aqua, Niacinamide, Hyaluronic Acid, Shea Butter, Broad-Spectrum UV Filters, Vitamin E)";

async function main() {
  console.log(`[fix-hydration-duo] Mode: ${isApply ? "APPLY (WRITING TO DB)" : "DRY-RUN (NO WRITES)"}`);
  if (!process.env.MONGO_URI) {
    console.error("[fix-hydration-duo] MONGO_URI is not set.");
    process.exitCode = 1;
    return;
  }

  await db();
  try {
    const product = await SimpleProduct.findOne({ slug: "hydration-duo" }).lean();
    if (!product) {
      console.log("[fix-hydration-duo] Product with slug 'hydration-duo' not found.");
      return;
    }

    console.log("Current name:", product.name);
    console.log("Current description:", product.description);
    console.log("Current ingredients:", product.ingredients);
    console.log("Proposed description:", NEW_DESCRIPTION);
    console.log("Proposed ingredients:", NEW_INGREDIENTS);

    if (isApply) {
      await SimpleProduct.updateOne(
        { _id: product._id },
        { $set: { description: NEW_DESCRIPTION, ingredients: NEW_INGREDIENTS } }
      );
      console.log("[fix-hydration-duo] Updated Hydration Duo description & ingredients in MongoDB.");
    } else {
      console.log("[fix-hydration-duo] Dry-run complete. Take a MongoDB backup and run with --apply to save.");
    }
  } finally {
    await mongoose.disconnect();
    process.exit(process.exitCode || 0);
  }
}

main().catch((err) => {
  console.error("[fix-hydration-duo] Failed:", err);
  process.exitCode = 1;
});
