import "dotenv/config";
import mongoose from "mongoose";
import db from "../backend/config/db.js";
import Faq from "../backend/models/faq.models.js";
import { BASE_DEFAULT_FAQS, FAQ_PAGES } from "../backend/controllers/faq.controllers.js";

const isApply = process.argv.includes("--apply");

const RISKY_RULES = [
    { label: "FDA claim", regex: /\bfda\b/i },
    { label: "WHO-GMP claim", regex: /\bwho[\s-]*gmp\b/i },
    { label: "Clinically proven / clinical patch-testing", regex: /\bclinically\s+proven\b|\bclinical\s+patch[\s-]*testing\b/i },
    { label: "Dermatologist claim", regex: /\bdermatologist\b/i },
    { label: "100% safe / guaranteed claim", regex: /\b100%\s*(?:safe|pure|effective|natural|clinical)\b/i },
    { label: "Visible results timeframe claim", regex: /\bvisible\s+results\s+in\b/i },
    { label: "Incorrect mobile number order tracking", regex: /\btrack\b.*\bmobile\s+number\b|\bmobile\s+number\b.*\btrack\b/i },
    {
        label: "Non-catalogue product reference",
        regex: /\b(?:saffron\s+glow\s+day\s*&\s*night\s+kit|night\s+elixir|day\s+cream|daily\s+radiance\s+trio|complete\s+barrier\s+repair\s+bundle)\b/i
    }
];

const findReasons = (faq) => {
    const text = `${faq.question || ""}\n${faq.answer || ""}`;
    return RISKY_RULES.filter((rule) => rule.regex.test(text)).map((rule) => rule.label);
};

async function main() {
    console.log(`[audit-faqs] Mode: ${isApply ? "APPLY (DEACTIVATE RISKY + RE-SEED COMPLIANT)" : "DRY-RUN (NO WRITES)"}`);

    if (!process.env.MONGO_URI) {
        console.error("[audit-faqs] MONGO_URI is not set. Aborting.");
        process.exitCode = 1;
        return;
    }

    await db();

    try {
        const allFaqs = await Faq.find({}).sort({ category: 1, order: 1 }).lean();
        const flagged = [];

        for (const faq of allFaqs) {
            const reasons = findReasons(faq);
            if (reasons.length > 0) {
                flagged.push({ faq, reasons });
            }
        }

        console.log(`[audit-faqs] Scanned ${allFaqs.length} FAQ(s). Flagged ${flagged.length} risky/non-compliant FAQ(s).`);
        for (const item of flagged) {
            console.log(
                `  - _id=${item.faq._id} category="${item.faq.category}" active=${item.faq.isActive} reasons=[${item.reasons.join(", ")}] Q="${item.faq.question}"`
            );
        }

        if (isApply) {
            const activeFlaggedIds = flagged.filter((item) => item.faq.isActive).map((item) => item.faq._id);
            if (activeFlaggedIds.length > 0) {
                const res = await Faq.updateMany(
                    { _id: { $in: activeFlaggedIds } },
                    { $set: { isActive: false } }
                );
                console.log(`[audit-faqs] Deactivated ${res.modifiedCount} active risky FAQ(s).`);
            }

            let insertedCount = 0;
            for (const pageName of FAQ_PAGES) {
                const existingQuestions = new Set(
                    (await Faq.find({ category: pageName, isActive: true }, "question").lean())
                        .map((doc) => String(doc.question || "").trim().toLowerCase())
                );
                const missingDefaults = BASE_DEFAULT_FAQS
                    .filter((def) => !existingQuestions.has(def.question.trim().toLowerCase()))
                    .map((def, idx) => ({
                        ...def,
                        category: pageName,
                        order: idx + 1,
                        isActive: true
                    }));
                if (missingDefaults.length > 0) {
                    await Faq.insertMany(missingDefaults);
                    insertedCount += missingDefaults.length;
                }
            }
            console.log(`[audit-faqs] Seeded ${insertedCount} compliant default FAQ(s) across ${FAQ_PAGES.length} page categories.`);
        } else if (flagged.length > 0) {
            console.log("[audit-faqs] Dry-run complete. Re-run with --apply after taking a MongoDB backup to deactivate risky FAQs and re-seed compliant defaults.");
        } else {
            console.log("[audit-faqs] No risky FAQ documents detected.");
        }
    } finally {
        await mongoose.disconnect();
        process.exit(process.exitCode || 0);
    }
}

main().catch((err) => {
    console.error("[audit-faqs] Failed:", err);
    process.exitCode = 1;
});
