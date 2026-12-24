import BASE_URL, { getImageUrl, getProductUrl } from "./config.js";
import { showCartAddedToast } from "./toast.js";
import "./wishlist.js";
let currentProductData = null;
let currentSelectedVariant = null;
function setPurchaseAvailability() {
    const cartButton = document.getElementById('cart-toggle-btn');
    // The catalogue is currently unlimited; availability/quantity checks are
    // intentionally performed only when inventory tracking is introduced.
    const available = Boolean(currentSelectedVariant);
    if (!cartButton) return;
    cartButton.disabled = !available;
    cartButton.classList.toggle('opacity-50', !available);
    cartButton.classList.toggle('cursor-not-allowed', !available);
    cartButton.innerHTML = available ? '<i class="fa-solid fa-cart-shopping text-xs"></i> Add to Cart' : '<i class="fa-solid fa-ban text-xs"></i> Out of Stock';
}
const PRIMARY_CART_KEY = "glowRitualCartData";
const REVIEWS_API_URL = `${BASE_URL}/api/reviews`;
function getOptimizedProductImageUrl(imagePath, width = 900) {
    const imageUrl = getImageUrl(imagePath, "/static/placeholder.png");
    if (imageUrl.includes('/wcjje7m6zs8f7c1mxqdn.webp')) return '/static/serum-brightening.webp';
    if (!imageUrl.includes('res.cloudinary.com/hgefnsjm/image/upload/')) return imageUrl;
    return imageUrl.replace(
        'res.cloudinary.com/hgefnsjm/image/upload/',
        `res.cloudinary.com/hgefnsjm/image/upload/f_auto,q_auto:good,w_${width},c_limit/`
    );
}
function isUserLoggedIn() {
    // Check if user data exists in storage (auth token is in httpOnly cookie)
    return !!(localStorage.getItem('user') || sessionStorage.getItem('user'));
}
document.addEventListener('DOMContentLoaded', () => {
    loadProductDetails();
    const cartBtn = document.getElementById('cart-toggle-btn');
    if (cartBtn) {
        cartBtn.addEventListener('click', (e) => {
            handleCartButtonClick(e.currentTarget);
        });
    }
    const wishBtn = document.getElementById('single-wishlist-btn');
    if (wishBtn) {
        wishBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (currentProductData?._id && window.handleCardWishlistToggle) {
                window.handleCardWishlistToggle(currentProductData._id, wishBtn, e);
            }
        });
    }
    const qtyMinusBtn = document.getElementById('qty-minus');
    const qtyPlusBtn = document.getElementById('qty-plus');
    if (qtyMinusBtn) qtyMinusBtn.addEventListener('click', () => updateQty(-1));
    if (qtyPlusBtn) qtyPlusBtn.addEventListener('click', () => updateQty(1));
    document.getElementById('quantity')?.addEventListener('change', (event) => {
        const input = event.currentTarget;
        input.value = Math.min(99, Math.max(1, Number.parseInt(input.value, 10) || 1));
    });
    initReviewsFeature();
});
async function loadProductDetails() {
    const urlParams = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/product\/([^/?#]+)\/?$/i);
    const productId = pathMatch ? decodeURIComponent(pathMatch[1]) : urlParams.get('id');
    if (!productId) {
        console.error("Product ID not found in URL.");
        return;
    }
    try {
        const response = await fetch(`${BASE_URL}/api/product/${productId}`);
        const product = await response.json();
        if (!response.ok) throw new Error(product.error || "Could not load product details.");
        currentProductData = product; 
        const viewContentPayload = {
            content_ids: [String(product._id || product.id || product.slug)],
            content_type: 'product',
            content_name: product.name,
            value: Number(product.variants?.[0]?.price ?? product.price ?? 0),
            currency: 'INR'
        };
        const viewContentEventId = `viewcontent_${String(product._id || product.id || product.slug)}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        window._aloraViewContentSentForProduct = false;
        const sendViewContent = () => {
            if (window._aloraViewContentSentForProduct) return;
            if (typeof window.trackMarketingEvent !== 'function') return;
            if (localStorage.getItem('alora_cookie_consent') !== 'granted') return;
            window._aloraViewContentSentForProduct = true;
            window.trackMarketingEvent('ViewContent', viewContentPayload, viewContentEventId);
        };
        if (typeof window.trackMarketingEvent === 'function') {
            sendViewContent();
        } else {
            window.addEventListener('aloraAnalyticsReady', sendViewContent, { once: true });
        }
        window.addEventListener('aloraAnalyticsConsentGranted', sendViewContent, { once: true });
        if (!pathMatch) window.history.replaceState({}, "", getProductUrl(product));
        console.log("Fetched Product Data:", product);

        // Sync wishlist button status for single product
        const wishBtn = document.getElementById('single-wishlist-btn');
        if (wishBtn && product._id && window.syncWishlistHeartsOnPage) {
            wishBtn.closest = () => ({ getAttribute: () => product._id, querySelector: () => wishBtn });
            window.syncWishlistHeartsOnPage();
        }
        // Setup Media Carousel & Thumbnails
        const mediaContainer = document.getElementById('main-media-container') || document.querySelector('.imagesection');
        const thumbnailsContainer = document.getElementById('thumbnails-container');
        const prevMediaBtn = document.getElementById('prev-media-btn');
        const nextMediaBtn = document.getElementById('next-media-btn');

        const mediaList = [];
        const galleryImgs = [product.imagepath, ...(product.galleryImages || [])].filter(Boolean);
        galleryImgs.forEach(img => {
            mediaList.push({
                type: 'image',
                url: getOptimizedProductImageUrl(img)
            });
        });

        if (product.videoUrl && String(product.videoUrl).trim()) {
            const rawVid = product.videoUrl.trim();
            let posterUrl = '';
            const ytMatch = rawVid.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
            if (ytMatch) {
                posterUrl = `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`;
            } else if (rawVid.includes('cloudinary.com')) {
                posterUrl = rawVid.replace(/\.(mp4|webm|mov|mkv)$/i, '.jpg');
            }
            mediaList.push({
                type: 'video',
                url: rawVid,
                poster: posterUrl
            });
        }

        let currentMediaIndex = 0;

        function updateActiveThumbnail() {
            if (!thumbnailsContainer) return;
            const buttons = thumbnailsContainer.querySelectorAll('button');
            buttons.forEach((btn, idx) => {
                if (idx === currentMediaIndex) {
                    btn.className = 'w-16 h-16 rounded-xl border-2 border-amber-600 shadow-md ring-2 ring-amber-500/30 overflow-hidden bg-white shrink-0 transition-all scale-105 relative group cursor-pointer';
                    btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                } else {
                    btn.className = 'w-16 h-16 rounded-xl border border-[#E7DFC7] hover:border-amber-500/80 overflow-hidden bg-white shrink-0 transition-all opacity-80 hover:opacity-100 relative group cursor-pointer';
                }
            });
        }

        function showMediaByIndex(index) {
            if (!mediaList.length || !mediaContainer) return;
            currentMediaIndex = (index + mediaList.length) % mediaList.length;
            const item = mediaList[currentMediaIndex];

            if (item.type === 'image') {
                mediaContainer.innerHTML = `<img id="main-product-image" src="${item.url}" alt="${product.name || 'Product Image'}" class="w-full h-full object-cover" decoding="async" fetchpriority="high" onerror="this.onerror=null; this.src='/static/placeholder.png'">`;
            } else if (item.type === 'video') {
                const vidUrl = item.url;
                if (vidUrl.includes('youtube.com') || vidUrl.includes('youtu.be')) {
                    let embedUrl = vidUrl.replace('watch?v=', 'embed/').replace('youtu.be/', 'youtube.com/embed/');
                    mediaContainer.innerHTML = `<iframe src="${embedUrl}?autoplay=1" class="w-full h-full rounded-2xl md:rounded-3xl border-0" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
                } else {
                    const fullVideoUrl = getImageUrl(vidUrl, '');
                    const fallbackPoster = getImageUrl(currentProductData?.imagepath, '/static/placeholder.png');
                    mediaContainer.innerHTML = `<video poster="${fallbackPoster}" controls preload="none" playsinline autoplay class="w-full h-full object-cover rounded-2xl md:rounded-3xl bg-black shadow-inner"><source src="${fullVideoUrl}" type="video/mp4">Your browser does not support video playback.</video>`;
                }
            }

            updateActiveThumbnail();
        }

        // Initialize First Media
        showMediaByIndex(0);

        // Render Thumbnails
        if (thumbnailsContainer && mediaList.length > 0) {
            thumbnailsContainer.innerHTML = mediaList.map((item, idx) => {
                if (item.type === 'image') {
                    return `
                        <button type="button" aria-label="View Image ${idx + 1}" class="w-16 h-16 rounded-xl border ${idx === 0 ? 'border-2 border-amber-600 shadow-md ring-2 ring-amber-500/30' : 'border-[#E7DFC7]'} overflow-hidden bg-white shrink-0 transition-all cursor-pointer hover:border-amber-500/80 relative" onclick="window.selectMediaIndex(${idx})">
                            <img src="${item.url}" alt="${product.name || 'Product'} image ${idx + 1}" loading="lazy" class="w-full h-full object-cover" onerror="this.onerror=null; this.src='/static/placeholder.png'">
                        </button>
                    `;
                } else {
                    // Video Thumbnail with Snapshot & Play Icon Overlay
                    const poster = item.poster || getImageUrl(currentProductData?.imagepath, '/static/placeholder.png');
                    return `
                        <button type="button" aria-label="Play Product Video" class="w-16 h-16 rounded-xl border ${idx === 0 ? 'border-2 border-amber-600 shadow-md ring-2 ring-amber-500/30' : 'border-[#E7DFC7]'} overflow-hidden bg-slate-900 shrink-0 transition-all cursor-pointer hover:border-amber-500/80 relative group" onclick="window.selectMediaIndex(${idx})" title="Play Product Video">
                            ${poster ? `<img src="${poster}" alt="Video preview" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition">` : `<video src="${getImageUrl(item.url, '')}#t=0.5" preload="metadata" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"></video>`}
                            <div class="absolute inset-0 bg-black/25 flex items-center justify-center group-hover:bg-black/10 transition">
                                <div class="w-7 h-7 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg transform group-hover:scale-110 transition">
                                    <i class="fa-solid fa-play text-[11px] ml-0.5"></i>
                                </div>
                            </div>
                        </button>
                    `;
                }
            }).join('');
        }

        // Configure Navigation Arrows
        if (prevMediaBtn && nextMediaBtn) {
            if (mediaList.length > 1) {
                prevMediaBtn.classList.remove('hidden');
                nextMediaBtn.classList.remove('hidden');
                prevMediaBtn.onclick = (e) => { e.preventDefault(); showMediaByIndex(currentMediaIndex - 1); };
                nextMediaBtn.onclick = (e) => { e.preventDefault(); showMediaByIndex(currentMediaIndex + 1); };
            } else {
                prevMediaBtn.classList.add('hidden');
                nextMediaBtn.classList.add('hidden');
            }
        }

        // Mobile Touch Swipe Navigation (Seamless Finger Swiping on Mobile & Tablets)
        if (mediaContainer) {
            let touchStartX = 0;
            let touchEndX = 0;
            mediaContainer.addEventListener('touchstart', (e) => {
                if (e.changedTouches && e.changedTouches.length > 0) {
                    touchStartX = e.changedTouches[0].screenX;
                }
            }, { passive: true });

            mediaContainer.addEventListener('touchend', (e) => {
                if (e.changedTouches && e.changedTouches.length > 0) {
                    touchEndX = e.changedTouches[0].screenX;
                    const diff = touchEndX - touchStartX;
                    if (Math.abs(diff) > 40) {
                        if (diff < 0) {
                            showMediaByIndex(currentMediaIndex + 1); // Swiped Left -> Next
                        } else {
                            showMediaByIndex(currentMediaIndex - 1); // Swiped Right -> Prev
                        }
                    }
                }
            }, { passive: true });
        }

        window.selectMediaIndex = function(idx) {
            showMediaByIndex(idx);
        };
        window.selectGalleryImage = function(imgUrl) {
            const foundIdx = mediaList.findIndex(m => m.type === 'image' && m.url === imgUrl);
            showMediaByIndex(foundIdx !== -1 ? foundIdx : 0);
        };
        window.selectGalleryVideo = function(videoUrl) {
            const foundIdx = mediaList.findIndex(m => m.type === 'video');
            showMediaByIndex(foundIdx !== -1 ? foundIdx : 0);
        };
        const titleEl = document.getElementById('product-title');
        if (titleEl) titleEl.innerText = product.name || "No Title Available";
        const descEl = document.getElementById('product-desc');
        if (descEl) descEl.innerText = product.description || 'No description available.';
        document.title = product.metaTitle || product.name || 'Alora Radiance';
        const metaDescription = document.querySelector('meta[name="description"]');
        if (metaDescription && product.metaDescription) metaDescription.setAttribute('content', product.metaDescription);
        const keywordsEl = document.getElementById('dynamic-keywords') || document.querySelector('meta[name="keywords"]');
        if (keywordsEl && product.keywords) {
            keywordsEl.setAttribute('content', product.keywords);
        }
        const canonicalTag = document.getElementById('dynamic-canonical') || document.querySelector('link[rel="canonical"]');
        if (canonicalTag) {
            canonicalTag.setAttribute('href', `https://www.aloraradiance.com/product/${encodeURIComponent(product.slug || product._id)}`);
        }
        const detailsEl = document.getElementById('product-details');
        if (detailsEl) {
            const details = String(product.details || "").trim();
            const description = String(product.description || "").trim();
            const overview = detailsEl.closest("details");
            const isRepeated = details && description && details.replace(/\s+/g, " ").toLowerCase() === description.replace(/\s+/g, " ").toLowerCase();
            if (!details || isRepeated) {
                if (overview) overview.hidden = true;
            } else {
                detailsEl.innerText = details;
                if (overview) overview.hidden = false;
            }
        }
        const benefitsEl = document.getElementById('product-benefits');
        if (benefitsEl) benefitsEl.innerText = product.benefits || 'Benefits information is not available.';
        const usageEl = document.getElementById('product-usage');
        if (usageEl) usageEl.innerText = product.usageInstructions || 'Usage instructions are not available.';
        const ingredientsEl = document.getElementById('product-ingredients');
        if (ingredientsEl) ingredientsEl.innerText = product.ingredients || "Ingredients info not specified.";
        const reviewsCount = Number(product.reviewsCount) || 0;
        const avgRating = reviewsCount > 0 ? Number(product.averageReviewRating || 0) : 0;
        const starsContainer = document.getElementById('product-review-stars') || document.querySelector('.text-gold.text-sm');
        const reviewCountEl = document.getElementById('reviews-count');
        const reviewAvgEl = document.getElementById('product-review-average');
        if (reviewCountEl) reviewCountEl.textContent = String(reviewsCount);
        if (reviewAvgEl) reviewAvgEl.textContent = reviewsCount > 0 ? avgRating.toFixed(1) : '';
        if (starsContainer) {
            if (reviewsCount > 0 && avgRating > 0) {
                let starsHTML = '';
                for (let i = 1; i <= 5; i++) {
                    if (i <= Math.floor(avgRating)) {
                        starsHTML += `<i class="fa-solid fa-star"></i>`;
                    } else if (i - 0.5 <= avgRating) {
                        starsHTML += `<i class="fa-solid fa-star-half-stroke"></i>`;
                    } else {
                        starsHTML += `<i class="fa-regular fa-star text-[#D9D2BC]"></i>`;
                    }
                }
                starsContainer.innerHTML = starsHTML;
                starsContainer.classList.remove('hidden');
            } else {
                starsContainer.innerHTML = '';
                starsContainer.classList.add('hidden');
            }
        }
        const priceEl = document.getElementById('product-price');
        const mrpEl = document.getElementById('product-mrp');
        const variantsContainer = document.getElementById('variants-container');
        if (product.variants && product.variants.length > 0) {
            currentSelectedVariant = product.variants[0];
            if (priceEl) priceEl.innerText = `₹ ${currentSelectedVariant.price}`;
            if (mrpEl) mrpEl.innerText = currentSelectedVariant.comparePrice ? `₹ ${currentSelectedVariant.comparePrice}` : '';
            if (variantsContainer) {
                variantsContainer.innerHTML = product.variants.map((v) => {
                    const inStock = true;
                    const isActive = v.volume === currentSelectedVariant.volume;
                    const activeClasses = isActive 
                        ? 'border-2 border-ink bg-ink text-parchment font-semibold' 
                        : 'border border-[#DCD3BA] text-ash font-semibold hover:border-ink';
                    return `
                        <button 
                            onclick="selectSize('${v.volume}', ${v.price}, ${v.comparePrice || 0}, ${v.stock || 0}, this)"
                            class="size-btn text-sm px-4 py-2 rounded-full transition ${inStock ? activeClasses : 'border border-gray-200 text-gray-400 line-through cursor-not-allowed'}"
                            ${inStock ? '' : 'disabled'}
                        >
                            ${v.volume}${inStock ? '' : ' (Out)'}
                        </button>
                    `;
                }).join('');
            }
        } else {
            currentSelectedVariant = {
                volume: 'Standard',
                price: product.price || 0,
                comparePrice: product.comparePrice || 0,
                stock: product.stock ?? 999
            };
            if (priceEl) priceEl.innerText = `₹ ${product.price || 0}`;
            if (mrpEl) mrpEl.innerText = product.comparePrice ? `₹ ${product.comparePrice}` : '';
            if (variantsContainer) variantsContainer.innerHTML = `<p class="text-xs text-ash">No variants available</p>`;
        }
        setPurchaseAvailability();
        renderGoodToKnowFaqs(product);
        const reviewsSection = document.getElementById('reviews-list-container');
        const loadReviews = () => fetchAndRenderReviews(product.slug || product._id || productId);
        if ('IntersectionObserver' in window && reviewsSection) {
            const reviewsObserver = new IntersectionObserver((entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                reviewsObserver.disconnect();
                loadReviews();
            }, { rootMargin: '600px 0px' });
            reviewsObserver.observe(reviewsSection);
        } else {
            window.setTimeout(loadReviews, 1500);
        }
    } catch (error) {
        console.error("Error loading product details:", error);
    }
}
window.selectSize = function(volume, price, comparePrice, stock, buttonElement) {
    if (!buttonElement) return;
    document.querySelectorAll('.size-btn').forEach(btn => {
        btn.className = "size-btn text-sm px-4 py-2 rounded-full transition border border-[#DCD3BA] text-ash font-semibold hover:border-ink";
    });
    buttonElement.className = "size-btn text-sm px-4 py-2 rounded-full transition border-2 border-ink bg-ink text-parchment font-semibold";
    currentSelectedVariant = { volume, price, comparePrice, stock };
    const priceEl = document.getElementById('product-price');
    const mrpEl = document.getElementById('product-mrp');
    if (priceEl) priceEl.innerText = `₹ ${price}`;
    if (mrpEl) mrpEl.innerText = comparePrice ? `₹ ${comparePrice}` : '';
}
window.selectGalleryImage = function(imageUrl) {
    const mainImage = document.getElementById('main-product-image');
    if (mainImage) mainImage.src = imageUrl;
};
function handleCartButtonClick(btnElement) {
    if (!currentProductData || !currentSelectedVariant) {
        window.showToast("Please wait for the product to load.", "warning");
        return;
    }
    const qtyInput = document.getElementById('quantity');
    const quantity = qtyInput ? Math.min(99, Math.max(1, parseInt(qtyInput.value, 10) || 1)) : 1;
    let cart = [];
    try {
        const currentCart = JSON.parse(localStorage.getItem("glowCart") || 'null');
        const legacyCart = JSON.parse(localStorage.getItem(PRIMARY_CART_KEY) || 'null');
        cart = Array.isArray(currentCart) ? currentCart : (Array.isArray(legacyCart) ? legacyCart : []);
    } catch (error) {
        console.warn('Invalid saved cart data was reset before adding an item.', error);
    }
    const productId = currentProductData._id || currentProductData.id;
    const targetVolumeText = currentSelectedVariant.volume || "Standard";
    const compositeCartUniqueIdKeyString = `${productId}__${targetVolumeText}`;
    const targetProductImageSrc = getImageUrl(currentProductData.imagepath, "/static/placeholder.png");
    const existingItem = cart.find(item => item.id === compositeCartUniqueIdKeyString || item.uniqueCartItemKeyId === compositeCartUniqueIdKeyString);
    if (existingItem) {
        existingItem.qty = (existingItem.qty || existingItem.qtyCountOrderMetric || 0) + quantity;
        existingItem.qtyCountOrderMetric = existingItem.qty;
    } else {
        cart.push({
            id: compositeCartUniqueIdKeyString,
            uniqueCartItemKeyId: compositeCartUniqueIdKeyString,
            productId: productId,
            name: currentProductData.name,
            productName: currentProductData.name,
            productDescription: currentProductData.description || 'Luxury Formulation',
            size: targetVolumeText,
            activeSelectedSizeConfig: targetVolumeText,
            price: Number(currentSelectedVariant.price) || 0,
            unitPriceItemConfig: Number(currentSelectedVariant.price) || 0,
            mrp: Number(currentSelectedVariant.comparePrice) || Number(currentSelectedVariant.price) || 0,
            qty: quantity,
            qtyCountOrderMetric: quantity,
            img: targetProductImageSrc,
            baseImg: targetProductImageSrc
        });
    }
    localStorage.setItem("glowCart", JSON.stringify(cart));
    localStorage.setItem("glowRitualCartData", JSON.stringify(cart));
    window.trackMarketingEvent?.('AddToCart', {
        content_ids: [String(productId)],
        content_type: 'product',
        contents: [{ id: String(productId), quantity, item_price: Number(currentSelectedVariant.price) || 0 }],
        value: (Number(currentSelectedVariant.price) || 0) * quantity,
        currency: 'INR'
    }, `add_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
    document.dispatchEvent(new Event('cartUpdated'));
    console.log("Cart localstorage successfully synchronized:", cart);
    if (typeof window.updateHeaderCartCount === 'function') {
        window.updateHeaderCartCount();
    }
    const mainImgEl = document.getElementById("main-product-image");
    if (mainImgEl && typeof window.flyToCartAnimation === "function") {
        window.flyToCartAnimation(mainImgEl);
    }
    const originalText = btnElement.innerHTML;
    btnElement.innerHTML = `<i class="fa-solid fa-circle-check"></i> Added!`;
    btnElement.disabled = true;
    showCartAddedToast(`Added '${currentProductData.name}' to your cart.`);
    setTimeout(() => {
        btnElement.innerHTML = originalText;
        btnElement.disabled = false;
        if (qtyInput) qtyInput.value = 1;
    }, 1200);
}
function updateQty(change) {
    const qtyInput = document.getElementById('quantity');
    if (!qtyInput) return;
    let currentQty = parseInt(qtyInput.value) || 1;
    currentQty = Math.min(99, Math.max(1, currentQty + change));
    qtyInput.value = currentQty;
}
function getProductIdFromURL() {
    if (currentProductData?._id || currentProductData?.slug) {
        return currentProductData._id || currentProductData.slug;
    }
    const urlParams = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/product\/([^/?#]+)\/?$/i);
    return urlParams.get('id') || (pathMatch ? decodeURIComponent(pathMatch[1]) : null);
}
function initReviewsFeature() {
    const starButtons = document.querySelectorAll('.star-btn');
    const ratingInput = document.getElementById('review-rating-value');
    const reviewForm = document.getElementById('review-form');
    starButtons.forEach(button => {
        button.addEventListener('click', () => {
            const selectedValue = parseInt(button.getAttribute('data-value'));
            if (ratingInput) ratingInput.value = selectedValue;
            starButtons.forEach(star => {
                const starValue = parseInt(star.getAttribute('data-value'));
                if (starValue <= selectedValue) {
                    star.classList.remove('fa-regular');
                    star.classList.add('fa-solid');
                } else {
                    star.classList.remove('fa-solid');
                    star.classList.add('fa-regular');
                }
            });
        });
    });
    if (reviewForm) {
        reviewForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!isUserLoggedIn()) {
                window.location.href = './login.html';
                return;
            }
            const usernameInput = document.getElementById('review-username');
            const commentInput = document.getElementById('review-comment');
            const ratingValue = parseInt(ratingInput ? ratingInput.value : 0);
            const productId = getProductIdFromURL();
            let reviewErrorEl = document.getElementById('review-form-error');
            if (!reviewErrorEl) {
                reviewErrorEl = document.createElement('p');
                reviewErrorEl.id = 'review-form-error';
                reviewErrorEl.className = 'hidden text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2';
                reviewErrorEl.setAttribute('role', 'alert');
                reviewForm.prepend(reviewErrorEl);
            }
            const showReviewInlineError = (msg) => {
                reviewErrorEl.textContent = msg;
                reviewErrorEl.classList.remove('hidden');
                window.showToast?.(msg, "warning");
            };
            reviewErrorEl.classList.add('hidden');

            if (!productId) {
                showReviewInlineError("Product is still loading. Please try again.");
                return;
            }
            if (ratingValue === 0) {
                showReviewInlineError("Please select a star rating (1 to 5) before submitting your review.");
                return;
            }
            if (!commentInput?.value.trim()) {
                showReviewInlineError("Please write a short review comment before submitting.");
                commentInput?.focus();
                return;
            }
            const reviewPayload = {
                productId: productId,
                username: usernameInput.value.trim(),
                rating: ratingValue,
                comment: commentInput.value.trim()
            };
            try {
                const response = await fetch(REVIEWS_API_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify(reviewPayload)
                });
                const result = await response.json();
                if (response.ok && result.success) {
                    window.showToast("Review submitted successfully! Thank you.", "success");
                    reviewForm.reset();
                    if (ratingInput) ratingInput.value = 0;
                    starButtons.forEach(star => {
                        star.classList.remove('fa-solid');
                        star.classList.add('fa-regular');
                    });
                    fetchAndRenderReviews(productId);
                } else {
                    window.showToast(`Failed to save review: ${result.message}`, "error");
                }
            } catch (error) {
                console.error('Error posting review payload:', error);
                window.showToast("Backend submission communication failure. Check your server logs.", "error");
            }
        });
    }
}
async function fetchAndRenderReviews(productId) {
    const reviewsListContainer = document.getElementById('reviews-list-container');
    const noReviewsMsg = document.getElementById('no-reviews-msg');
    if (!reviewsListContainer) return;
    try {
        const response = await fetch(`${REVIEWS_API_URL}/${productId}`);
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.message || "Unable to load reviews for this product.");
        }
        const staticHeading = reviewsListContainer.querySelector('h3');
        reviewsListContainer.innerHTML = '';
        if (staticHeading) reviewsListContainer.appendChild(staticHeading);
        const reviewCount = document.getElementById('reviews-count');
        if (reviewCount) reviewCount.textContent = String(result.data.length);
        const reviewSource = document.getElementById('product-review-source');
        if (reviewSource) reviewSource.textContent = '';
        document.getElementById('demo-reviews-disclosure')?.classList.toggle('hidden', result.isSample !== true);
        const averageRating = Number(result.averageReviewRating) || (result.data.length
            ? result.data.reduce((total, review) => total + Number(review.rating || 0), 0) / result.data.length
            : 0);
        const ratingStars = document.getElementById('product-review-stars');
        const ratingAverage = document.getElementById('product-review-average');
        if (ratingStars) {
            ratingStars.innerHTML = Array.from({ length: 5 }, (_, index) => {
                const star = index + 1;
                const icon = star <= Math.floor(averageRating)
                    ? 'fa-solid fa-star'
                    : star - 0.5 <= averageRating
                        ? 'fa-solid fa-star-half-stroke'
                        : 'fa-regular fa-star';
                return `<i class="${icon}"></i>`;
            }).join('');
            ratingStars.classList.toggle('hidden', !result.count);
        }
        if (ratingAverage) {
            ratingAverage.textContent = result.count ? averageRating.toFixed(1) : '';
        }
        if (result.data.length > 0) {
            if (noReviewsMsg) noReviewsMsg.style.display = 'none';
            const REVIEWS_PER_PAGE = 3;
            const totalPages = Math.ceil(result.data.length / REVIEWS_PER_PAGE);
            let currentPage = 1;

            const listItemsWrapper = document.createElement('div');
            listItemsWrapper.id = 'reviews-paginated-items';
            reviewsListContainer.appendChild(listItemsWrapper);

            const paginationNav = document.createElement('div');
            paginationNav.id = 'reviews-pagination';
            paginationNav.className = 'flex items-center justify-between pt-3 border-t border-[#F2EBDA]';
            if (totalPages > 1) reviewsListContainer.appendChild(paginationNav);

            const renderReviewsPage = (page) => {
                currentPage = Math.max(1, Math.min(totalPages, page));
                listItemsWrapper.innerHTML = '';
                const start = (currentPage - 1) * REVIEWS_PER_PAGE;
                const pageItems = result.data.slice(start, start + REVIEWS_PER_PAGE);

                pageItems.forEach(review => {
                    const reviewElement = document.createElement('div');
                    reviewElement.className = 'border-b border-[#F2EBDA] pb-4 mb-4 last:border-0';
                    let starsHTML = '';
                    for (let i = 1; i <= 5; i++) {
                        starsHTML += i <= review.rating
                            ? '<i class="fa-solid fa-star mr-0.5 text-[#F59E0B]"></i>'
                            : '<i class="fa-regular fa-star mr-0.5 text-[#D9D2BC]"></i>';
                    }
                    reviewElement.innerHTML = `
                        <div class="mb-1">
                            <span class="font-medium text-ink text-sm">${escapeHTML(review.username)}</span>
                        </div>
                        <div class="flex text-[#F59E0B] text-xs mb-2">
                            ${starsHTML}
                        </div>
                        <p class="text-xs text-[#5C594E] leading-relaxed">${escapeHTML(review.comment)}</p>
                    `;
                    listItemsWrapper.appendChild(reviewElement);
                });

                if (totalPages > 1) {
                    paginationNav.innerHTML = `
                        <button type="button" id="reviews-prev-btn" class="px-3 py-1.5 rounded-lg border border-[#DCD3BA] text-xs font-semibold text-ink hover:bg-[#FAF7F0] disabled:opacity-40 cursor-pointer" ${currentPage === 1 ? 'disabled' : ''}>&larr; Previous</button>
                        <span class="text-xs font-medium text-ash">Page ${currentPage} of ${totalPages}</span>
                        <button type="button" id="reviews-next-btn" class="px-3 py-1.5 rounded-lg border border-[#DCD3BA] text-xs font-semibold text-ink hover:bg-[#FAF7F0] disabled:opacity-40 cursor-pointer" ${currentPage === totalPages ? 'disabled' : ''}>Next &rarr;</button>
                    `;
                    document.getElementById('reviews-prev-btn')?.addEventListener('click', () => renderReviewsPage(currentPage - 1));
                    document.getElementById('reviews-next-btn')?.addEventListener('click', () => renderReviewsPage(currentPage + 1));
                }
            };

            renderReviewsPage(1);
        } else {
            if (noReviewsMsg) {
                reviewsListContainer.appendChild(noReviewsMsg);
                noReviewsMsg.style.display = 'block';
            }
        }
    } catch (error) {
        console.error('Error fetching/rendering reviews dataset:', error);
        const reviewCount = document.getElementById('reviews-count');
        if (reviewCount) reviewCount.textContent = '—';
        const staticHeading = reviewsListContainer.querySelector('h3');
        reviewsListContainer.innerHTML = '';
        if (staticHeading) reviewsListContainer.appendChild(staticHeading);
        const errorMessage = document.createElement('p');
        errorMessage.className = 'text-sm text-ash italic';
        errorMessage.textContent = 'Reviews could not be loaded. Please try again later.';
        reviewsListContainer.appendChild(errorMessage);
    }
}
function escapeHTML(str) {
    if (!str) return '';
    return String(str).replace(/[&<>'"]/g, 
        tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
}
function renderGoodToKnowFaqs(product) {
    const faqList = document.getElementById('product-faq-list');
    if (!faqList) return;
    let faqsToRender = Array.isArray(product?.faqs) && product.faqs.length > 0
        ? product.faqs
        : [
            {
                question: `Can I use the ${product?.name || 'Alora Radiance'} product every day?`,
                answer: "Yes! Our products are dermatologist-formulated to be gentle enough for daily use, morning and night, to remove impurities without stripping skin moisture."
            },
            {
                question: "Can I use the Face Serum every day?",
                answer: "Yes. Apply 3-4 drops daily after cleansing and before your face cream. If you are new to active Retinol, start with alternate nights."
            },
            {
                question: "When should I apply the Face Cream?",
                answer: "Apply the Face Cream right after your serum, morning and night, to lock in active ingredients and seal 24-hour hydration."
            },
            {
                question: "Can I use the Body Lotion every day?",
                answer: "Yes! Apply daily right after a bath/shower when skin is damp for maximum absorption and long-lasting velvety softness."
            },
            {
                question: "How often should I use the Face Scrub?",
                answer: "Use the Face Scrub 2–3 times a week to gently exfoliate dead skin cells, unclog pores, and restore skin smoothness."
            },
            {
                question: "Are Alora Radiance products safe and 48-hour patch tested?",
                answer: "Yes, all Alora Radiance formulations are 100% 48-hour patch tested, paraben-free, cruelty-free, and formulated with clean, high-grade ingredients safe for all skin types."
            },
            {
                question: "What is the difference between a face serum and a toner?",
                answer: "A toner re-balances your skin's natural pH and preps pores after cleansing. A face serum is a high-potency treatment with smaller molecules that penetrate deeper into the dermis to deliver active botanicals."
            },
            {
                question: "Does Alora Radiance offer skincare kits or bundles?",
                answer: "Yes! We offer curated value sets including our Saffron Glow Day & Night Kit and Daily Radiance Trio — designed to work in synergy for visible results with exclusive savings."
            },
            {
                question: "How long does it take to see visible results?",
                answer: "Most customers notice softer, more hydrated skin within 3 to 7 days. Significant improvements in radiance and skin texture typically appear within 3 to 4 weeks of consistent routine."
            },
            {
                question: "How can I track my order?",
                answer: "You can easily track your order in real-time by visiting our Track Order page and entering your Order ID and phone number."
            }
        ];

    const renderCard = (faq, idx) => `
        <details class="group bg-white p-4 sm:p-5 rounded-2xl border border-[#3B2418]/12 shadow-[0_2px_10px_rgba(59, 36, 24,0.04)] hover:border-[#D98E2B]/50 transition-all duration-300 open:shadow-md" ${idx === 0 ? 'open' : ''}>
            <summary class="flex justify-between items-center gap-3 font-heading font-bold text-[#3B2418] text-[14px] sm:text-[15px] cursor-pointer list-none select-none">
                <span class="leading-snug">${escapeHTML(faq.question)}</span>
                <span class="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#E8DEC8] text-[#205D96] flex items-center justify-center text-xs shrink-0 group-open:rotate-45 transition-transform duration-200">
                    <i class="fa-solid fa-plus"></i>
                </span>
            </summary>
            <p class="text-xs sm:text-[13px] text-[#3B2418]/75 mt-3 pl-3.5 border-l-2 border-[#D98E2B] leading-relaxed font-body">
                ${escapeHTML(faq.answer)}
            </p>
        </details>
    `;

    faqList.className = "faq-list-collapsible flex flex-col gap-3.5 sm:gap-4 text-left";
    faqList.innerHTML = faqsToRender.map((faq, idx) => renderCard(faq, idx)).join('');
    if (typeof window.setupFaqToggle === 'function') {
        window.setupFaqToggle(faqList, document.getElementById('product-faq-toggle'));
    }
}
