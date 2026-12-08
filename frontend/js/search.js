import { getProductUrl } from "./config.js";
document.addEventListener('DOMContentLoaded', () => {
    const searchOpenBtn = document.getElementById('search-open-btn');
    const searchCloseBtn = document.getElementById('search-close-btn');
    const searchContainer = document.getElementById('search-container');
    const searchInput = document.getElementById('search-input');
    const searchResults = document.getElementById('search-results');
    const RUPEE_SYMBOL = '\u20B9';
    if (searchOpenBtn && searchContainer) {
        searchOpenBtn.addEventListener('click', () => {
            searchContainer.classList.remove('hidden');
            searchInput.focus();
        });
    }
    if (searchCloseBtn && searchContainer) {
        searchCloseBtn.addEventListener('click', () => {
            searchContainer.classList.add('hidden');
            searchResults.classList.add('hidden');
            searchInput.value = '';
        });
    }
    let debounceTimer;
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            const query = e.target.value.trim();
            clearTimeout(debounceTimer);
            if (query.length < 2) {
                searchResults.classList.add('hidden');
                searchResults.innerHTML = '';
                return;
            }
            debounceTimer = setTimeout(async () => {
                try {
                    const response = await fetch(`${BASE_URL}/api/product/search?q=${encodeURIComponent(query)}`);
                    const data = await response.json();
                    if (data.success && data.products.length > 0) {
                        renderSuggestions(data.products);
                    } else {
                        searchResults.innerHTML = `
                            <div class="p-4 text-sm text-[#3B2418] space-y-2">
                                <p class="font-semibold">No products found for "${query.replace(/[<>&"']/g, '')}"</p>
                                <p class="text-xs text-stone-500">Try searching for <a href="/products?q=face%20wash" class="underline font-medium">Face Wash</a>, <a href="/products?q=serum" class="underline font-medium">Face Serum</a>, <a href="/products?q=sunscreen" class="underline font-medium">Sunscreen</a>, or <a href="/products" class="underline font-semibold text-[#1F4E8C]">browse all products</a>.</p>
                            </div>
                        `;
                        searchResults.classList.remove('hidden');
                    }
                } catch (err) {
                    console.error('Error fetching search results:', err);
                }
            }, 300);
        });
    }
    function renderSuggestions(products) {
        searchResults.innerHTML = products.map(product => {
            const rawPrice = (product.variants && product.variants.length > 0 && product.variants[0] && product.variants[0].price != null)
                ? product.variants[0].price
                : (product.price ?? product.discountprice ?? product.productPrice ?? 'N/A');
            const cleanedPrice = (rawPrice === 'N/A' || rawPrice == null) ? '' : String(rawPrice).replace(/[^\d.]/g, '').trim();
            const displayPrice = cleanedPrice ? `${RUPEE_SYMBOL} ${cleanedPrice}` : '';
            return `
                <a href="/product/${encodeURIComponent(product._id)}" class="flex items-center gap-3 p-2 hover:bg-gray-100 transition border-b border-gray-100 last:border-0">
                    <img src="${product.imagepath || product.image || './static/logo2.png'}" alt="${product.name || product.title}" class="w-10 h-10 object-cover rounded">
                    <div>
                        <h4 class="text-sm font-medium text-black">${product.name || product.title}</h4>
                        ${displayPrice ? `<p class="text-xs text-gold font-sans font-semibold">${displayPrice}</p>` : ''}
                    </div>
                </a>
            `;
        }).join('');
        searchResults.classList.remove('hidden');
    }
    document.addEventListener('click', (e) => {
        if (!searchContainer.contains(e.target)) {
            searchResults.classList.add('hidden');
        }
    });
});