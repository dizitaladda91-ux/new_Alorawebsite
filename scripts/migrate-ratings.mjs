import "dotenv/config";
import mongoose from "mongoose";
import db from "../backend/config/db.js";
import SimpleProduct from "../backend/models/product.models.js";
import Review from "../backend/models/review.models.js";
import { applyReviewAggregates } from "../backend/services/reviewSummary.service.js";

const isApply = process.argv.includes("--apply");

async function main() {
    console.log(`[migrate-ratings] Mode: ${isApply ? "APPLY (WRITING TO DB)" : "DRY-RUN (NO WRITES)"}`);

    if (!process.env.MONGO_URI) {
        console.error("[migrate-ratings] MONGO_URI is not set. Aborting.");
        process.exitCode = 1;
        return;
    }

    await db();

    try {
        const products = await SimpleProduct.find({}, "_id slug name rating totalReviews").lean();
        const productIds = [
            ...new Set(products.flatMap((p) => [p._id, p.slug].filter(Boolean).map(String)))
        ];

        const aggregates = productIds.length
            ? await Review.aggregate([
                { $match: { productId: { $in: productIds } } },
                {
                    $group: {
                        _id: "$productId",
                        count: { $sum: 1 },
                        ratingTotal: { $sum: "$rating" }
                    }
                }
            ])
            : [];

        const computedProducts = applyReviewAggregates(products, aggregates);
        const diffs = [];

        for (const p of computedProducts) {
            const targetRating = p.reviewsCount > 0 && p.averageReviewRating != null ? p.averageReviewRating : 0;
            const targetTotalReviews = p.reviewsCount || 0;
            const currentRating = Number(p.rating ?? 0);
            const currentTotalReviews = Number(p.totalReviews ?? 0);

            if (currentRating !== targetRating || currentTotalReviews !== targetTotalReviews) {
                diffs.push({
                    _id: p._id,
                    slug: p.slug || "",
                    name: p.name,
                    before: { rating: currentRating, totalReviews: currentTotalReviews },
                    after: { rating: targetRating, totalReviews: targetTotalReviews }
                });
            }
        }

        console.log(`[migrate-ratings] Scanned ${products.length} products. Found ${diffs.length} product(s) out of sync.`);
        for (const d of diffs) {
            console.log(
                `  - ${d.name} (${d.slug || d._id}): rating ${d.before.rating} -> ${d.after.rating}, totalReviews ${d.before.totalReviews} -> ${d.after.totalReviews}`
            );
        }

        if (isApply && diffs.length > 0) {
            for (const d of diffs) {
                await SimpleProduct.updateOne(
                    { _id: d._id },
                    { $set: { rating: d.after.rating, totalReviews: d.after.totalReviews } }
                );
            }
            console.log(`[migrate-ratings] Updated ${diffs.length} product(s) in MongoDB.`);
        } else if (!isApply && diffs.length > 0) {
            console.log("[migrate-ratings] Dry-run complete. Re-run with --apply after taking a MongoDB backup to write changes.");
        } else {
            console.log("[migrate-ratings] All products already match computed review counts and ratings.");
        }
    } finally {
        await mongoose.disconnect();
        process.exit(process.exitCode || 0);
    }
}

main().catch((err) => {
    console.error("[migrate-ratings] Failed:", err);
    process.exitCode = 1;
});
