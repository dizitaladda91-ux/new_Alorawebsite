import "dotenv/config";
import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import db from "../backend/config/db.js";
import Review from "../backend/models/review.models.js";

const isApply = process.argv.includes("--apply");

async function main() {
    console.log(`[find-seed-reviews] Mode: ${isApply ? "APPLY (DELETING MATCHED DOCS)" : "DRY-RUN (NO WRITES)"}`);

    const seedRaw = await readFile(new URL("../reviews_seed.json", import.meta.url), "utf8");
    const seedReviews = JSON.parse(seedRaw);
    const seedPairs = new Map();
    for (const item of seedReviews) {
        const key = `${String(item.username || "").trim().toLowerCase()}::${String(item.comment || "").trim()}`;
        seedPairs.set(key, item);
    }

    if (!process.env.MONGO_URI) {
        console.error("[find-seed-reviews] MONGO_URI is not set. Aborting.");
        process.exitCode = 1;
        return;
    }

    await db();

    try {
        const unownedReviews = await Review.find({
            $or: [{ userId: null }, { userId: { $exists: false } }]
        }).lean();

        const matched = unownedReviews.filter((doc) => {
            const key = `${String(doc.username || "").trim().toLowerCase()}::${String(doc.comment || "").trim()}`;
            return seedPairs.has(key);
        });

        console.log(`[find-seed-reviews] Checked ${unownedReviews.length} unowned review(s). Matched ${matched.length} seed review(s).`);
        for (const doc of matched) {
            const preview = String(doc.comment || "").slice(0, 70).replace(/\s+/g, " ");
            console.log(`  - _id=${doc._id} productId=${doc.productId} username="${doc.username}" rating=${doc.rating} comment="${preview}..."`);
        }

        if (isApply && matched.length > 0) {
            const ids = matched.map((doc) => doc._id);
            const result = await Review.deleteMany({ _id: { $in: ids } });
            console.log(`[find-seed-reviews] Deleted ${result.deletedCount} seed review document(s).`);
        } else if (!isApply && matched.length > 0) {
            console.log("[find-seed-reviews] Dry-run complete. Re-run with --apply after taking a MongoDB backup to delete these documents.");
        } else {
            console.log("[find-seed-reviews] No matching seed reviews found in MongoDB.");
        }
    } finally {
        await mongoose.disconnect();
        process.exit(process.exitCode || 0);
    }
}

main().catch((err) => {
    console.error("[find-seed-reviews] Failed:", err);
    process.exitCode = 1;
});
