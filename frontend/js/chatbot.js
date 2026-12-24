(function () {
    const pathname = window.location.pathname.toLowerCase();
    const isCheckoutPath = /\/(cart|checkout|payment)(\.html)?\/?$/.test(pathname);
    const wrapper = document.getElementById("alora-chatbot-wrapper");
    if (wrapper && isCheckoutPath) {
        wrapper.style.display = "none";
        return;
    }
    if (wrapper && /\/product\//.test(pathname)) {
        wrapper.classList.remove("bottom-5");
        wrapper.classList.add("bottom-20", "sm:bottom-5");
    }

    let isChatOpen = false;
    let isWaitingForResponse = false;
    let selectedLanguage = "english";
    let chatHistory = [];

    const BENE_COPY = {
        english: {
            welcome: "Hi, I'm <strong>BENÉ</strong>, your skincare guide at Alora Radiance. What is your skin type — oily, dry, combination, sensitive, or normal?",
            placeholder: "Type your skincare question...",
            quick: {
                oily: "I have oily skin and acne",
                dry: "What is best for dry skin?",
                combos: "Tell me about combo packs and offers",
                shipping: "What is your shipping and return policy?"
            }
        },
        hindi: {
            welcome: "नमस्ते, मैं <strong>BENÉ</strong> हूँ, Alora Radiance की स्किनकेयर गाइड। आपकी स्किन टाइप क्या है — ऑयली, ड्राई, कॉम्बिनेशन, सेंसिटिव या नॉर्मल?",
            placeholder: "अपना सवाल लिखें...",
            quick: {
                oily: "मेरी स्किन ऑयली है और पिंपल्स आते हैं",
                dry: "ड्राई स्किन के लिए क्या अच्छा रहेगा?",
                combos: "कॉम्बो पैक्स और ऑफर्स बताएं",
                shipping: "शिपिंग और रिटर्न पॉलिसी क्या है?"
            }
        },
        hinglish: {
            welcome: "Hi, main <strong>BENÉ</strong> hoon, Alora Radiance ki skincare guide. Aapki skin type kya hai? Oily, dry, combination, sensitive ya normal?",
            placeholder: "Apna sawal likhein...",
            quick: {
                oily: "Meri skin oily hai aur acne hai",
                dry: "Dry skin ke liye kya best hai?",
                combos: "Combo packs aur offers batao",
                shipping: "Shipping aur return policy kya hai?"
            }
        }
    };

    function getAvatarUrl() {
        return location.protocol === "file:" ? "./static/bene-avatar.jpg" : "/static/bene-avatar.jpg";
    }

    function getApiBaseUrl() {
        if (typeof window.BASE_URL !== "undefined" && window.BASE_URL) {
            return window.BASE_URL;
        }
        const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:";
        return isLocal ? "http://localhost:5000" : "";
    }

    window.getBeneQuickText = function (key) {
        return (BENE_COPY[selectedLanguage] || BENE_COPY.english).quick[key] || "";
    };

    window.setBeneLanguage = function (lang) {
        if (!BENE_COPY[lang]) return;
        selectedLanguage = lang;

        document.querySelectorAll(".bene-lang-btn").forEach((btn) => {
            const isActive = btn.getAttribute("data-lang") === lang;
            btn.classList.toggle("bg-[#E8A33D]", isActive);
            btn.classList.toggle("text-[#2B1E16]", isActive);
            btn.classList.toggle("text-[#3B2418]", !isActive);
        });

        const input = document.getElementById("alora-chat-input");
        if (input) {
            input.placeholder = BENE_COPY[lang].placeholder;
        }

        const welcomeEl = document.getElementById("bene-welcome-text");
        if (welcomeEl) {
            welcomeEl.innerHTML = BENE_COPY[lang].welcome;
        }
    };

    window.toggleAloraChat = function () {
        const modal = document.getElementById("alora-chat-modal");
        const iconOpen = document.getElementById("alora-chat-icon-open");
        const iconClose = document.getElementById("alora-chat-icon-close");
        const badge = document.getElementById("alora-chat-badge");
        const input = document.getElementById("alora-chat-input");
        if (!modal) return;
        isChatOpen = !isChatOpen;
        if (isChatOpen) {
            modal.classList.remove("hidden");
            setTimeout(() => {
                modal.classList.remove("scale-95", "opacity-0");
                modal.classList.add("scale-100", "opacity-100", "flex");
            }, 10);
            if (iconOpen) iconOpen.classList.add("hidden");
            if (iconClose) iconClose.classList.remove("hidden");
            if (badge) badge.classList.add("hidden");
            if (input) input.focus();
            scrollToBottom();
        } else {
            modal.classList.remove("scale-100", "opacity-100");
            modal.classList.add("scale-95", "opacity-0");
            setTimeout(() => {
                modal.classList.add("hidden");
                modal.classList.remove("flex");
            }, 200);
            if (iconOpen) iconOpen.classList.remove("hidden");
            if (iconClose) iconClose.classList.add("hidden");
        }
    };

    function scrollToBottom() {
        const container = document.getElementById("alora-chat-messages");
        if (container) {
            container.scrollTop = container.scrollHeight;
        }
    }

    function formatMessageText(text) {
        if (!text) return "";
        let formatted = text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        formatted = formatted.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        formatted = formatted.replace(/`(.*?)`/g, '<code class="bg-amber-100 text-amber-900 px-1 py-0.5 rounded text-[11px] font-mono">$1</code>');
        formatted = formatted.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener" class="text-[#3B2418] font-semibold underline hover:text-amber-800">$1</a>');
        formatted = formatted.replace(/(?:^|\n)[•-]\s*(.*?)(?=\n|$)/g, '<li class="ml-3 list-disc text-[#3B2418] my-0.5">$1</li>');
        formatted = formatted.replace(/\n/g, '<br>');
        return formatted;
    }

    function appendUserMessage(text) {
        const container = document.getElementById("alora-chat-messages");
        if (!container) return;
        const msgDiv = document.createElement("div");
        msgDiv.className = "flex items-end justify-end space-x-2 animate-fadeIn";
        msgDiv.innerHTML = `
            <div class="bg-[#3B2418] text-[#FAF7F2] p-3 rounded-2xl rounded-br-none shadow-sm max-w-[85%] text-xs sm:text-sm">
                ${formatMessageText(text)}
            </div>
        `;
        container.appendChild(msgDiv);
        scrollToBottom();
    }

    function appendAssistantMessage(htmlContent, products = []) {
        const container = document.getElementById("alora-chat-messages");
        if (!container) return;
        const msgDiv = document.createElement("div");
        msgDiv.className = "flex items-start space-x-2.5 animate-fadeIn";
        let productCardsHtml = "";
        if (products && products.length > 0) {
            productCardsHtml = `
                <div class="mt-2.5 space-y-2">
                    ${products.map(p => {
                        const isFile = location.protocol === "file:";
                        const pUrl = isFile ? `./product.html?id=${p.id}` : (p.slug ? `/product/${p.slug}` : `/product.html?id=${p.id}`);
                        const img = p.imagepath || '/static/images/placeholder.jpg';
                        return `
                            <div class="flex items-center space-x-3 bg-[#FAF7F2] p-2 border border-[#3B2418]/15 rounded-xl shadow-2xs hover:shadow-md transition-all">
                                <img src="${img}" alt="${p.name}" class="w-12 h-12 object-cover rounded-lg flex-shrink-0 bg-white">
                                <div class="flex-1 min-w-0">
                                    <h4 class="text-xs font-bold text-[#3B2418] truncate">${p.name}</h4>
                                    <p class="text-[11px] text-[#3B2418]/80 font-semibold mt-0.5">₹${p.price} ${p.comparePrice ? `<span class="line-through text-slate-400 font-normal text-[10px] ml-1">₹${p.comparePrice}</span>` : ''}</p>
                                </div>
                                <a href="${pUrl}" class="px-2.5 py-1 text-[11px] bg-[#E8A33D] text-[#2B1E16] rounded-lg font-bold hover:bg-[#D48D2A] transition-colors flex-shrink-0">
                                    View
                                </a>
                            </div>
                        `;
                    }).join("")}
                </div>
            `;
        }
        msgDiv.innerHTML = `
            <img src="${getAvatarUrl()}" alt="BENÉ" class="w-8 h-8 rounded-full object-cover border border-[#E8A33D] flex-shrink-0 mt-0.5 shadow-sm">
            <div class="bg-white border border-[#3B2418]/10 p-3.5 rounded-2xl rounded-tl-none shadow-sm max-w-[85%] text-xs sm:text-sm text-[#3B2418] leading-relaxed">
                <div>${htmlContent}</div>
                ${productCardsHtml}
            </div>
        `;
        container.appendChild(msgDiv);
        scrollToBottom();
    }

    function showTypingIndicator() {
        const container = document.getElementById("alora-chat-messages");
        if (!container) return null;
        const typingDiv = document.createElement("div");
        typingDiv.id = "alora-chat-typing";
        typingDiv.className = "flex items-start space-x-2.5 animate-pulse";
        typingDiv.innerHTML = `
            <img src="${getAvatarUrl()}" alt="BENÉ" class="w-8 h-8 rounded-full object-cover border border-[#E8A33D] flex-shrink-0 mt-0.5 shadow-sm">
            <div class="bg-white border border-[#3B2418]/10 px-3.5 py-2.5 rounded-2xl rounded-tl-none shadow-sm flex items-center space-x-1.5">
                <span class="w-1.5 h-1.5 bg-[#E8A33D] rounded-full animate-bounce"></span>
                <span class="w-1.5 h-1.5 bg-[#E8A33D] rounded-full animate-bounce [animation-delay:0.2s]"></span>
                <span class="w-1.5 h-1.5 bg-[#E8A33D] rounded-full animate-bounce [animation-delay:0.4s]"></span>
            </div>
        `;
        container.appendChild(typingDiv);
        scrollToBottom();
        return typingDiv;
    }

    function removeTypingIndicator() {
        const typingDiv = document.getElementById("alora-chat-typing");
        if (typingDiv) typingDiv.remove();
    }

    window.sendAloraQuickQuery = function (queryText) {
        if (isWaitingForResponse) return;
        const input = document.getElementById("alora-chat-input");
        if (input) input.value = queryText;
        window.handleAloraChatSubmit(new Event('submit'));
    };

    window.handleAloraChatSubmit = async function (e) {
        if (e && e.preventDefault) e.preventDefault();
        const input = document.getElementById("alora-chat-input");
        const sendBtn = document.getElementById("alora-chat-send-btn");
        if (!input) return;
        const userMsg = input.value.trim();
        if (!userMsg || isWaitingForResponse) return;
        input.value = "";
        isWaitingForResponse = true;
        if (sendBtn) sendBtn.disabled = true;
        appendUserMessage(userMsg);
        showTypingIndicator();
        try {
            const baseUrl = getApiBaseUrl();
            const response = await fetch(`${baseUrl}/api/chatbot/message`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: userMsg, language: selectedLanguage, history: chatHistory.slice(-8) })
            });
            removeTypingIndicator();
            if (!response.ok) {
                appendAssistantMessage("⚠️ Sorry, I'm having trouble connecting to the server. Please try again shortly.");
                return;
            }
            const data = await response.json();
            if (data && data.reply) {
                chatHistory.push({ role: "user", text: userMsg }, { role: "assistant", text: data.reply });
                if (chatHistory.length > 16) chatHistory = chatHistory.slice(-16);
                appendAssistantMessage(formatMessageText(data.reply), data.products || []);
            } else {
                appendAssistantMessage("Thank you for your message. How else can I assist you with Alora Radiance?");
            }
        } catch (err) {
            console.error("Alora Chatbot fetch error:", err);
            removeTypingIndicator();
            appendAssistantMessage("⚠️ Network issue detected. Please check your internet connection and try again.");
        } finally {
            isWaitingForResponse = false;
            if (sendBtn) sendBtn.disabled = false;
            if (input) input.focus();
        }
    };

    window.clearAloraChat = function () {
        chatHistory = [];
        const container = document.getElementById("alora-chat-messages");
        if (!container) return;
        const copy = BENE_COPY[selectedLanguage] || BENE_COPY.english;
        container.innerHTML = `
            <div class="flex items-start space-x-2.5">
                <img src="${getAvatarUrl()}" alt="BENÉ" class="w-8 h-8 rounded-full object-cover border border-[#E8A33D] flex-shrink-0 mt-0.5 shadow-sm">
                <div class="bg-white border border-[#3B2418]/10 p-3.5 rounded-2xl rounded-tl-none shadow-sm max-w-[85%]">
                    <p id="bene-welcome-text" class="text-[#3B2418] text-xs sm:text-sm leading-relaxed">
                        ${copy.welcome}
                    </p>
                </div>
            </div>
        `;
    };
})();
