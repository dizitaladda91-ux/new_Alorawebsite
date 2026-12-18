import Review from '../models/review.models.js';
import { readFile } from 'node:fs/promises';

export const sampleStatsByProductId = new Map([
    ['purifying-glow-face-wash', { count: 45, rating: 4.4 }],
    ['brightening-hydrating-face-serum', { count: 51, rating: 4.8 }],
    ['soothing-face-scrub', { count: 50, rating: 4.5 }],
    ['face-cream-sunscreen-spf-30', { count: 47, rating: 4.9 }],
    ['soothing-body-lotion', { count: 55, rating: 4.6 }],
    ['daily-glow-duo', { count: 59, rating: 4.7 }],
    ['cleanse-protect-duo', { count: 55, rating: 4.5 }],
    ['hydration-duo', { count: 39, rating: 4.9 }],
    ['alora-radiance-travel-essentials-kit', { count: 42, rating: 4.4 }],
    ['radiance-ritual-trio', { count: 47, rating: 4.8 }]
]);

const demoNames = [
    'Aarav Joshi', 'Ananya Verma', 'Aditi Mehta', 'Arjun Kapoor', 'Aisha Khan',
    'Bhavna Rao', 'Dev Patel', 'Diya Nair', 'Esha Malhotra', 'Farhan Ali',
    'Gauri Shah', 'Harsh Vohra', 'Ira Banerjee', 'Ishaan Das', 'Jaya Menon',
    'Kabir Sethi', 'Kavya Iyer', 'Kiran Reddy', 'Kriti Anand', 'Leena Dutta',
    'Maya Kulkarni', 'Meera Bhat', 'Mihir Shah', 'Naina Kapoor', 'Neel Joshi',
    'Nisha Gupta', 'Omkar Patil', 'Pallavi Sen', 'Parth Khanna', 'Pooja Nair',
    'Pranav Rao', 'Priya Sharma', 'Rhea Bose', 'Ritwik Ghosh', 'Rohan Malhotra',
    'Sana Mirza', 'Sanjay Menon', 'Shreya Das', 'Siddharth Jain', 'Simran Kaur',
    'Sneha Patel', 'Tanvi Shah', 'Tara Iyer', 'Uday Sinha', 'Varun Nair',
    'Veda Kulkarni', 'Vihaan Mehta', 'Yash Arora', 'Zara Khan', 'Aman Bansal',
    'Charu Bhatia', 'Divya Sood', 'Ishita Roy', 'Manav Desai', 'Riya Thomas'
];

const demoProductDetails = {
    'purifying-glow-face-wash': ['the face wash', 'gentle cleansing and a fresh, non-stripped feel', 'it rinses clean and fits easily into my morning routine'],
    'brightening-hydrating-face-serum': ['the face serum', 'lightweight hydration and a smooth texture', 'it layers well under moisturizer without feeling sticky'],
    'soothing-face-scrub': ['the face scrub', 'a mild exfoliating feel without a rough finish', 'my skin feels soft after rinsing, so I use it gently as part of my routine'],
    'face-cream-sunscreen-spf-30': ['the SPF 30 face cream', 'daily moisture with convenient sun protection', 'it feels comfortable for daytime wear and sits well under makeup'],
    'soothing-body-lotion': ['the body lotion', 'easy-spreading moisture and a comfortable finish', 'it absorbs nicely after a shower and leaves my skin feeling soft'],
    'daily-glow-duo': ['the Daily Glow Duo', 'having two glow-focused essentials together', 'the products are easy to work into my regular routine'],
    'cleanse-protect-duo': ['the Cleanse & Protect Duo', 'a simple cleanse-and-protect pairing', 'the steps feel straightforward for everyday use'],
    'hydration-duo': ['the Hydration Duo', 'a convenient pairing for adding moisture', 'the products layer comfortably and leave my skin feeling hydrated'],
    'alora-radiance-travel-essentials-kit': ['the travel essentials kit', 'having skincare minis together in one convenient set', 'it is easy to pack and useful for keeping my routine while travelling'],
    'radiance-ritual-trio': ['the Radiance Ritual Trio', 'having a few coordinated skincare steps in one set', 'the routine is easy to follow and the products work well together']
};

const demoOpeners = [
    'I have been trying', 'I added', 'I picked up', 'I recently started using', 'I wanted to try',
    'This week I tried', 'I have used', 'I bought', 'I was curious about', 'I started with',
    'I have been reaching for'
];
const demoClosers = [
    'Overall, a pleasant addition to my routine.', 'The experience has been comfortable so far.',
    'It has been easy to use consistently.', 'A nice option for my usual routine.',
    'I like how simple it is to fit into my day.', 'The texture and feel work well for me.',
    'So far, I am happy with how it fits my routine.', 'It feels thoughtfully put together.',
    'I would keep it in my regular rotation.', 'A straightforward product that does what I need.',
    'My first impression has been positive.'
];

let sampleReviewsPromise;

const loadSampleReviews = () => {
    if (!sampleReviewsPromise) {
        sampleReviewsPromise = readFile(new URL('../../reviews_seed.json', import.meta.url), 'utf8')
            .then((contents) => JSON.parse(contents));
    }
    return sampleReviewsPromise;
};

export const isLocalReviewPreview = () => String(process.env.ENABLE_SAMPLE_REVIEWS || '').trim().toLowerCase() === 'true';

const buildSampleReviews = (normalizedProductId, seedReviews) => {
    const productReviews = seedReviews.filter((review) => review.productId === normalizedProductId);
    const [productName, productBenefit, productExperience] = demoProductDetails[normalizedProductId] || ['this product', 'its everyday skincare benefits', 'it is easy to fit into my routine'];
    const stats = sampleStatsByProductId.get(normalizedProductId);
    const handWritten = productReviews.slice(0, Math.min(productReviews.length, 5));
    const handWrittenRatingTotal = handWritten.reduce((sum, review) => sum + Number(review.rating || 0), 0);
    const generatedCount = Math.max(0, (stats?.count || 55) - handWritten.length);
    const targetRatingTotal = Math.round((stats?.rating || 4.5) * (stats?.count || 55));
    const generatedFiveStarCount = Math.max(0, Math.min(generatedCount, targetRatingTotal - handWrittenRatingTotal - generatedCount * 4));
    const generated = demoNames.map((username, index) => {
        const comment = `${demoOpeners[index % demoOpeners.length]} ${productName} for ${productBenefit}. ${productExperience}. ${demoClosers[Math.floor(index / demoOpeners.length)]}`;
        return { productId: normalizedProductId, username, comment, createdAt: new Date(Date.UTC(2026, 10, 28 - (index % 28))).toISOString() };
    });

    // Keep a few hand-written seed examples in the preview and fill the rest with
    // clearly disclosed generated demo content. Names stay unique per product.
    const sampleCount = stats?.count || 55;
    const usedNames = new Set(handWritten.map((review) => review.username));
    const generatedUnique = generated
        .filter((review) => !usedNames.has(review.username))
        .map((review, index) => ({ ...review, rating: index < generatedFiveStarCount ? 5 : 4 }));
    return [...handWritten, ...generatedUnique].slice(0, sampleCount).map((review, index) => ({
        ...review,
        _id: `sample-${normalizedProductId}-${index + 1}`,
        createdAt: review.createdAt?.$date || review.createdAt,
        isSample: true
    }));
};

export const getSampleReviews = async (productIds) => {
    const productId = productIds
        .map((id) => String(id || '').trim().toLowerCase())
        .find((id) => sampleStatsByProductId.has(id));
    if (!productId) return [];
    return buildSampleReviews(productId, await loadSampleReviews());
};

export const addSampleReviewSummaries = async (products) => {
    const seedReviews = await loadSampleReviews();
    return products.map((product) => {
        const productId = [product.slug, product._id].filter(Boolean).map(String).find((id) => sampleStatsByProductId.has(id));
        if (!productId) {
            return { ...product, reviewsCount: 0, averageReviewRating: null, isSampleReviews: false };
        }
        const sampleReviews = buildSampleReviews(productId, seedReviews);
        const total = sampleReviews.reduce((sum, review) => sum + Number(review.rating || 0), 0);
        return {
            ...product,
            reviewsCount: sampleReviews.length,
            averageReviewRating: Math.round((total / sampleReviews.length) * 10) / 10,
            isSampleReviews: true
        };
    });
};

export const applyReviewAggregates = (products, aggregates) => {
    const aggregatesByProductId = new Map(
        aggregates.map((aggregate) => [String(aggregate._id), aggregate])
    );

    return products.map((product) => {
        const productIds = [...new Set(
            [product._id, product.slug].filter(Boolean).map(String)
        )];
        const matchedAggregates = productIds
            .map((productId) => aggregatesByProductId.get(productId))
            .filter(Boolean);
        const realReviewsCount = matchedAggregates.reduce(
            (total, aggregate) => total + aggregate.count,
            0
        );
        const realRatingTotal = matchedAggregates.reduce(
            (total, aggregate) => total + aggregate.ratingTotal,
            0
        );

        if (realReviewsCount > 0) {
            return {
                ...product,
                reviewsCount: realReviewsCount,
                averageReviewRating: Math.round((realRatingTotal / realReviewsCount) * 10) / 10,
                isSampleReviews: false
            };
        }

        return {
            ...product,
            reviewsCount: 0,
            averageReviewRating: null,
            isSampleReviews: false
        };
    });
};

export const addReviewSummaries = async (products, { useSampleReviews = false } = {}) => {
    if (products.length === 0) return products;
    if (useSampleReviews) return addSampleReviewSummaries(products);

    const productIds = [...new Set(
        products.flatMap((product) => [product._id, product.slug].filter(Boolean).map(String))
    )];
    const aggregates = await Review.aggregate([
        { $match: { productId: { $in: productIds } } },
        {
            $group: {
                _id: '$productId',
                count: { $sum: 1 },
                ratingTotal: { $sum: '$rating' }
            }
        }
    ]);

    return applyReviewAggregates(products, aggregates);
};
