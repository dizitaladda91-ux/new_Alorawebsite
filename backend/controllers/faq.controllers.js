import Faq from "../models/faq.models.js";
import { CACHE_TTL, getOrSetCache, invalidateCachePrefix } from "../services/cache.service.js";

// NOTE: Live FAQs are stored in MongoDB's `faqs` collection. After deploying these updated
// defaults, review/replace existing FAQ documents in MongoDB via the SEO FAQ admin panel (/seofaq)
// or by clearing the `faqs` collection so these compliant defaults seed cleanly.
export const BASE_DEFAULT_FAQS = [
    {
        question: "What is Alora Radiance known for?",
        answer: "Alora Radiance offers gentle everyday skincare formulated without parabens or sulphates, cruelty-free, and 48-hour patch tested. Our products are manufactured in a facility licensed under the Drugs & Cosmetics Act with full ingredient transparency.",
        order: 1,
        isActive: true
    },
    {
        question: "What are the basics of an everyday skincare routine?",
        answer: "A simple daily routine includes cleansing with a gentle face wash, applying a hydrating serum, moisturizing, and using sunscreen (SPF 30++) during the day to protect your skin.",
        order: 2,
        isActive: true
    },
    {
        question: "Which products are available in the Alora Radiance collection?",
        answer: "Our core range includes Purifying Glow Face Wash, Brightening & Hydrating Face Serum, Soothing Face Scrub, Face Cream + Sunscreen SPF 30++, and Soothing Body Lotion, along with curated sets like Daily Glow Duo, Cleanse & Protect Duo, Hydration Duo, Radiance Ritual Trio, and Alora Radiance Travel Essentials Kit.",
        order: 3,
        isActive: true
    },
    {
        question: "Can I use the Purifying Glow Face Wash every day?",
        answer: "Yes, our Purifying Glow Face Wash is formulated without parabens or sulphates for gentle daily cleansing, morning and evening, without stripping your skin's natural moisture.",
        order: 4,
        isActive: true
    },
    {
        question: "Can I layer the Face Serum and Face Cream + Sunscreen SPF 30++?",
        answer: "Yes. Apply a few drops of Brightening & Hydrating Face Serum onto clean skin, allow it to absorb, and follow with Face Cream + Sunscreen SPF 30++ during your morning routine.",
        order: 5,
        isActive: true
    },
    {
        question: "Are Alora Radiance products cruelty-free and patch tested?",
        answer: "Yes. Alora Radiance products are cruelty-free, formulated without parabens or sulphates, and 48-hour patch tested. We still recommend checking the full ingredient list and doing a patch test before first use if you have sensitive skin.",
        order: 6,
        isActive: true
    },
    {
        question: "How often should I use the Soothing Face Scrub?",
        answer: "We recommend using the Soothing Face Scrub 2 to 3 times a week with gentle circular motions to help remove dead skin buildup without over-exfoliating.",
        order: 7,
        isActive: true
    },
    {
        question: "What are your shipping charges?",
        answer: "We offer free shipping across India on orders of ₹499 and above. Orders below ₹499 carry a standard ₹40 shipping charge, shown clearly before payment.",
        order: 8,
        isActive: true
    },
    {
        question: "How can I track my order?",
        answer: "You can track your order anytime on our Track Order page (/track-order) using your Razorpay Order ID or Razorpay Payment ID, or from your My Account page.",
        order: 9,
        isActive: true
    }
];

export const FAQ_PAGES = ["Landing Page", "About Us", "Shop / Products", "Blog Page"];

const ensurePageFaqsSeeded = async () => {
    // 1. Migrate legacy categories
    await Faq.updateMany(
        { category: { $in: ["General", "All Pages", "General / Global", "Track Order / Support", null, ""] } },
        { $set: { category: "Landing Page" } }
    );

    // 2. For each of the 4 pages, ensure FAQs exist
    for (const pageName of FAQ_PAGES) {
        const count = await Faq.countDocuments({ category: pageName });
        if (count === 0) {
            const seedItems = BASE_DEFAULT_FAQS.map((faq, idx) => ({
                ...faq,
                category: pageName,
                order: idx + 1
            }));
            await Faq.insertMany(seedItems);
        }
    }
};

// 🟢 1. GET ALL ACTIVE FAQS (Public Endpoint, Supports ?page=)
export const getAllFaqs = async (req, res) => {
    try {
        const { category, page } = req.query;
        const targetPage = String(page || category || "").trim().slice(0, 100);
        const cacheKey = `faqs:list:${targetPage.toLowerCase() || "all"}`;

        const { data: faqs, hit } = await getOrSetCache(cacheKey, CACHE_TTL.HOMEPAGE_CONTENT, async () => {
            await ensurePageFaqsSeeded();
            let query = { isActive: true };
            if (targetPage) {
                const escapedPage = targetPage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                query.category = new RegExp(`^${escapedPage}$`, "i");
            }
            return Faq.find(query).sort({ order: 1, createdAt: 1 }).lean();
        });

        res.setHeader("X-Cache", hit ? "HIT" : "MISS");
        return res.status(200).json({
            success: true,
            count: faqs.length,
            data: faqs
        });
    } catch (error) {
        console.error("Error fetching FAQs:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to load FAQs",
        });
    }
};

// 🟢 2. GET ALL FAQS FOR ADMIN (Protected Endpoint)
export const getAdminFaqs = async (req, res) => {
    try {
        await ensurePageFaqsSeeded();

        let faqs = await Faq.find().sort({ category: 1, order: 1, createdAt: 1 }).lean();

        return res.status(200).json({
            success: true,
            count: faqs.length,
            data: faqs
        });
    } catch (error) {
        console.error("Error fetching admin FAQs:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to load FAQs for admin",
        });
    }
};

// 🟢 3. CREATE NEW FAQ (Admin / SEO Admin)
export const createFaq = async (req, res) => {
    try {
        const { question, answer, category, order, isActive } = req.body;

        if (!question || !question.trim()) {
            return res.status(400).json({ success: false, message: "Question is required." });
        }
        if (!answer || !answer.trim()) {
            return res.status(400).json({ success: false, message: "Answer is required." });
        }

        const chosenCategory = category && category.trim() ? category.trim() : "Landing Page";

        let nextOrder = order;
        if (nextOrder === undefined || nextOrder === null) {
            const lastFaq = await Faq.findOne({ category: chosenCategory }).sort({ order: -1 }).lean();
            nextOrder = lastFaq ? (lastFaq.order || 0) + 1 : 1;
        }

        const newFaq = new Faq({
            question: question.trim(),
            answer: answer.trim(),
            category: chosenCategory,
            order: Number(nextOrder) || 0,
            isActive: isActive !== undefined ? Boolean(isActive) : true
        });

        await newFaq.save();
        await invalidateCachePrefix("faqs:");

        return res.status(201).json({
            success: true,
            message: "FAQ created successfully",
            data: newFaq
        });
    } catch (error) {
        console.error("Error creating FAQ:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to create FAQ",
        });
    }
};

// 🟢 4. UPDATE EXISTING FAQ (Admin / SEO Admin)
export const updateFaq = async (req, res) => {
    try {
        const { id } = req.params;
        const { question, answer, category, order, isActive } = req.body;

        const faq = await Faq.findById(id);
        if (!faq) {
            return res.status(404).json({ success: false, message: "FAQ not found." });
        }

        if (question !== undefined) faq.question = question.trim();
        if (answer !== undefined) faq.answer = answer.trim();
        if (category !== undefined) faq.category = category.trim();
        if (order !== undefined) faq.order = Number(order) || 0;
        if (isActive !== undefined) faq.isActive = Boolean(isActive);

        await faq.save();
        await invalidateCachePrefix("faqs:");

        return res.status(200).json({
            success: true,
            message: "FAQ updated successfully",
            data: faq
        });
    } catch (error) {
        console.error("Error updating FAQ:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update FAQ",
        });
    }
};

// 🟢 5. DELETE FAQ (Admin / SEO Admin)
export const deleteFaq = async (req, res) => {
    try {
        const { id } = req.params;
        const deletedFaq = await Faq.findByIdAndDelete(id);

        if (!deletedFaq) {
            return res.status(404).json({ success: false, message: "FAQ not found." });
        }

        await invalidateCachePrefix("faqs:");
        return res.status(200).json({
            success: true,
            message: "FAQ deleted successfully",
            data: deletedFaq
        });
    } catch (error) {
        console.error("Error deleting FAQ:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete FAQ",
        });
    }
};
