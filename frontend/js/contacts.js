import BASE_URL from "./config.js";
export function showSuccessModal(title, message, callback) {
    const existingModal = document.getElementById("custom-success-modal");
    if (existingModal) existingModal.remove();
    const modal = document.createElement("div");
    modal.id = "custom-success-modal";
    modal.className = "fixed inset-0 flex items-center justify-center z-[9999] bg-black/60 backdrop-blur-sm";
    modal.innerHTML = `
        <div class="bg-white rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl border border-gold/20 text-center">
            <div class="flex items-center justify-center w-12 h-12 mx-auto mb-4 bg-green-100 rounded-full">
                <svg class="w-6 h-6 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
                </svg>
            </div>
            <h3 class="text-lg font-bold text-gray-900 mb-1">${title}</h3>
            <p class="text-gray-500 text-sm mb-6">${message}</p>
            <button id="modal-ok-btn" class="w-full bg-[#8EC5FF] hover:bg-[#6FB3F5] text-[#3B2418] font-semibold py-2.5 rounded-xl transition shadow-md focus:outline-none">
                OK
            </button>
        </div>
    `;
    document.body.appendChild(modal);
    document.getElementById("modal-ok-btn").addEventListener("click", () => {
        modal.remove();
        if (callback) callback();
    });
}
export function renderNavbarState() {
    const authActions = document.getElementById("auth-actions");
    const storedUser = localStorage.getItem("user");
    if (!authActions) {
        console.warn("Auth placeholder (#auth-actions) abhi DOM me nahi mila. Wait kar rahe hain...");
        return;
    }
    if (storedUser) {
        try {
            const user = JSON.parse(storedUser);
            const role = user.role || sessionStorage.getItem("userRole");
            if (role === "admin" || role === "seoadmin") {
                authActions.innerHTML = `
                    <a href="${role === 'admin' ? './admin.html' : './seoadmin.html'}" class="text-base text-black hover:text-gold transition" title="Account Login">
                        <svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                    </a>
                `;
            } else {
                const displayName = user.name || "User";
                authActions.innerHTML = `
                    <div class="flex items-center gap-3 text-sm font-medium text-black normal-case">
                        <span>Hi, <b class="text-[#3B2418] font-bold uppercase">${displayName}</b></span>
                        <button id="logout-btn" class="bg-black hover:bg-orange-600 text-white text-[10px] px-2.5 py-1.5 rounded-lg transition uppercase tracking-wider font-bold shadow-sm">
                            Logout
                        </button>
                    </div>
                `;
                document.getElementById("logout-btn")?.addEventListener("click", () => {
                    sessionStorage.clear();
                    localStorage.removeItem("user");
                    window.location.href = "./index.html";
                });
            }
        } catch (err) {
            console.error("Localstorage data read error:", err);
            localStorage.removeItem("user");
        }
    } else {
        authActions.innerHTML = `
            <a href="./login.html" aria-label="User Account Login" title="User Account Login" class="p-2 text-[#3B2418] hover:text-[#205D96] transition flex items-center justify-center"><svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg><span class="sr-only">User Account Login</span></a>
        `;
    }
}
document.addEventListener("partialsLoaded", () => {
    console.log("Navbar successfully injected! Applying states...");
    renderNavbarState();
});
if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(renderNavbarState, 150);
}
let isSubmitting = false; 
document.addEventListener("submit", async (e) => {
    if (e.target && e.target.id === "contactForm") {
        e.preventDefault();
        if (isSubmitting) return;
        const form = e.target;
        const submitBtn = form.querySelector('button[type="submit"]');
        const name = document.getElementById("name").value;
        const email = document.getElementById("email").value;
        const message = document.getElementById("message").value;
        try {
            isSubmitting = true;
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerText = "Submitting...";
            }
            console.log("Form submit caught! Sending data:", { name, email, message });
            const response = await fetch(`${BASE_URL}/api/queries`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, email, message })
            });
            const data = await response.json();
            console.log("Response:", data);
            if (response.ok) {
                showSuccessModal(
                    "Success!", 
                    "Your message has been received. Our team will get back to you shortly.", 
                    () => {
                        form.reset(); 
                    }
                );
            } else {
            showSuccessModal("Error", data.message || "Something went wrong. Please try again.", null);
        }
    } catch (error) {
        console.error("Fetch Error:", error);
        showSuccessModal("Error", "Unable to reach the server. Please try again later.", null);
        } finally {
            isSubmitting = false;
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerText = "Submit";
            }
        }
    }
});