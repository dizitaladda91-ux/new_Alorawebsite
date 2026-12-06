import BASE_URL from "./config.js";
import { performLogout, postAuthEvent } from "./authChannel.js";

const escapeHtml = (value = "") => String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));

export function showSuccessModal(title, message, callback) {
    const existingModal = document.getElementById("custom-success-modal");
    if (existingModal) existingModal.remove();

    const normalizedTitle = String(title || "").toLowerCase();
    const isError = /\b(error|failed|fail|unauthorized|denied)\b/.test(normalizedTitle);
    const isWarning = !isError && /\b(warning|invalid|caution|notice|expired)\b/.test(normalizedTitle);

    const badgeClasses = isError
        ? "bg-rose-100 text-rose-600 border border-rose-200"
        : isWarning
            ? "bg-amber-100 text-amber-700 border border-amber-200"
            : "bg-emerald-100 text-emerald-600 border border-emerald-200";
    const boxClasses = isError
        ? "bg-rose-50/90 border border-rose-200 text-rose-900"
        : isWarning
            ? "bg-amber-50/90 border border-amber-200 text-amber-950"
            : "bg-emerald-50/80 border border-emerald-200 text-emerald-950";
    const topBarClasses = isError
        ? "bg-rose-600"
        : isWarning
            ? "bg-amber-500"
            : "bg-emerald-600";
    const iconSvg = isError
        ? `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"></path></svg>`
        : isWarning
            ? `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>`
            : `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>`;

    const modal = document.createElement("div");
    modal.id = "custom-success-modal";
    modal.className = "fixed inset-0 flex items-center justify-center z-[9999] bg-black/60 backdrop-blur-sm p-4";
    modal.innerHTML = `
        <div class="relative overflow-hidden bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-[#3B2418]/15 text-center">
            <div class="absolute top-0 left-0 right-0 h-1.5 ${topBarClasses}"></div>
            <div class="flex items-center justify-center w-12 h-12 mx-auto mt-1 mb-3 rounded-full ${badgeClasses}">
                ${iconSvg}
            </div>
            <h3 class="text-lg font-bold text-[#3B2418] mb-2">${escapeHtml(title)}</h3>
            <div class="${boxClasses} rounded-xl px-4 py-3 text-sm font-medium mb-5 leading-relaxed">
                ${escapeHtml(message)}
            </div>
            <button id="modal-ok-btn" class="w-full bg-[#3B2418] hover:bg-[#523322] text-[#F2EBDA] font-semibold py-2.5 rounded-xl transition shadow-md focus:outline-none cursor-pointer">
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

export function showVerificationWaitingModal(userEmail, pollSecret, callback, emailSent = true, emailFailureMessage = "") {
    const existingModal = document.getElementById("custom-success-modal");
    if (existingModal) existingModal.remove();

    let pollTimer = null;
    let pollingStopped = false;
    let nextPollDelay = 10000;

    const cleanup = () => {
        pollingStopped = true;
        if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
    };

    const modal = document.createElement("div");
    modal.id = "custom-success-modal";
    modal.className = "fixed inset-0 flex items-center justify-center z-[9999] bg-black/60 backdrop-blur-sm p-4";
    modal.innerHTML = `
        <div class="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl border border-amber-900/10 text-center relative overflow-hidden">
            <!-- Top Accent Bar -->
            <div class="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-amber-600 via-[#3B2418] to-amber-700"></div>

            <!-- Rotating Spinner State -->
            <div id="polling-spinner-container" class="w-16 h-16 mx-auto mb-3 bg-amber-50 text-[#3B2418] rounded-2xl border border-amber-200 flex items-center justify-center text-3xl shadow-inner">
                <i class="fa-solid fa-spinner fa-spin"></i>
            </div>

            <!-- Verified Checkmark State (Hidden initially) -->
            <div id="polling-verified-container" class="hidden w-16 h-16 mx-auto mb-3 bg-emerald-50 text-emerald-600 rounded-2xl border-2 border-emerald-200 flex items-center justify-center text-3xl shadow-inner">
                <i class="fa-solid fa-circle-check"></i>
            </div>

            <span id="polling-badge" class="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-300 mb-2">
                <span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span> Waiting for Email Verification...
            </span>

            <h3 id="polling-title" class="text-2xl font-bold text-slate-900 font-serif mb-1">Verify Your Email</h3>
            <p id="polling-desc" class="text-stone-600 text-xs sm:text-sm mb-4 leading-relaxed">
                ${emailSent
                    ? `Verification link sent to <strong class="text-slate-900 font-mono select-all">${escapeHtml(userEmail)}</strong>.`
                    : `We could not send a verification link to <strong class="text-slate-900 font-mono select-all">${escapeHtml(userEmail)}</strong>. Use the resend button to try again.${emailFailureMessage ? `<br><span class="block mt-2 text-red-700">${escapeHtml(emailFailureMessage)}</span>` : ""}`}
                <br><span class="text-[#3B2418] font-semibold mt-1 block">Verify your email, then log in to continue.</span>
            </p>

            <div id="polling-actions" class="space-y-2 pt-1">
                <button id="modal-resend-btn" type="button" class="w-full bg-[#8EC5FF] hover:bg-[#6FB3F5] text-[#3B2418] font-bold text-xs uppercase tracking-wider py-3.5 rounded-xl transition shadow-md cursor-pointer flex items-center justify-center gap-2">
                    <i class="fa-solid fa-paper-plane"></i> Resend Verification Email
                </button>
                <button id="modal-close-btn" type="button" class="w-full bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-xs uppercase tracking-wider py-2.5 rounded-xl transition border border-stone-200 cursor-pointer">
                    Cancel
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    // Bind Resend button
    const resendBtn = document.getElementById("modal-resend-btn");
    if (resendBtn) {
        resendBtn.addEventListener("click", async () => {
            const orig = resendBtn.innerHTML;
            resendBtn.disabled = true;
            resendBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Sending...`;
            try {
                const res = await fetch(`${BASE_URL}/api/auth/resend-verification`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email: userEmail })
                });
                const resData = await res.json();
                if (res.ok && resData.success) {
                    resendBtn.innerHTML = `<i class="fa-solid fa-check"></i> Email Resent!`;
                    setTimeout(() => {
                        resendBtn.innerHTML = orig;
                        resendBtn.disabled = false;
                    }, 4000);
                } else {
                    const descEl = document.getElementById("polling-desc");
                    if (descEl) descEl.textContent = resData.message || "Could not resend the verification email. Please try again.";
                    resendBtn.innerHTML = orig;
                    resendBtn.disabled = false;
                }
            } catch (e) {
                const descEl = document.getElementById("polling-desc");
                if (descEl) descEl.textContent = "Could not connect to the server. Please try again.";
                resendBtn.innerHTML = orig;
                resendBtn.disabled = false;
            }
        });
    }

    // Bind Close button
    const closeBtn = document.getElementById("modal-close-btn");
    if (closeBtn) {
        closeBtn.addEventListener("click", () => {
            cleanup();
            modal.remove();
        });
    }

    // Real-Time Polling Engine
    const checkStatus = async () => {
        try {
            const res = await fetch(`${BASE_URL}/api/auth/poll-verification`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ email: userEmail, pollSecret })
            });

            if (res.status === 429) {
                const retryAfter = Number(res.headers.get("Retry-After")) || 10;
                nextPollDelay = Math.max(10000, Math.min(retryAfter * 1000, 15 * 60 * 1000));
                return;
            }

            const data = await res.json();
            if (res.ok && data.verified === true) {
                cleanup();

                // UI Success Transition
                const spinnerEl = document.getElementById("polling-spinner-container");
                const verifiedEl = document.getElementById("polling-verified-container");
                const badgeEl = document.getElementById("polling-badge");
                const titleEl = document.getElementById("polling-title");
                const descEl = document.getElementById("polling-desc");
                const actionsEl = document.getElementById("polling-actions");

                if (spinnerEl) spinnerEl.classList.add("hidden");
                if (verifiedEl) verifiedEl.classList.remove("hidden");
                if (badgeEl) {
                    badgeEl.className = "inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-200 mb-2";
                    badgeEl.innerHTML = '<i class="fa-solid fa-circle-check text-blue-600"></i> Verified Blue Tick Active!';
                }
                if (titleEl) titleEl.innerText = "Email Verified!";
                if (descEl) descEl.innerHTML = "<span class='text-emerald-700 font-bold'>Your account is verified. Log in to continue.</span>";
                if (actionsEl) {
                    actionsEl.innerHTML = `
                        <button id="modal-continue-btn" type="button" class="w-full bg-[#8EC5FF] hover:bg-[#6FB3F5] text-[#3B2418] font-bold text-xs uppercase tracking-wider py-3.5 rounded-xl transition shadow-md cursor-pointer">
                            Continue to Login
                        </button>
                    `;
                    actionsEl.querySelector("#modal-continue-btn").addEventListener("click", () => {
                        cleanup();
                        modal.remove();
                        if (callback) callback();
                        else window.location.href = "./login.html";
                    });
                }

                if (!actionsEl) {
                    modal.remove();
                    if (callback) callback();
                }
            }
        } catch (pollErr) {
            console.warn("Poll error:", pollErr);
        } finally {
            // Schedule after the request finishes so slow networks never stack polls.
            if (!pollingStopped) {
                pollTimer = setTimeout(checkStatus, nextPollDelay);
                nextPollDelay = 10000;
            }
        }
    };

    // Check promptly, then back off to one request every 10 seconds.
    pollTimer = setTimeout(checkStatus, 2500);
}
async function runAuthGuard() {
    const currentPath = window.location.pathname.toLowerCase();
    let user = null;
    let role = "";
    try {
        const response = await fetch(`${BASE_URL}/api/auth/session`, { credentials: "include" });
        if (response.ok) {
            const data = await response.json();
            user = data.user || null;
            role = user?.role ? String(user.role).toLowerCase().trim() : "";
            if (user) localStorage.setItem("user", JSON.stringify(user));
        } else {
            localStorage.removeItem("user");
        }
    } catch (error) {
        console.warn("Could not check server session:", error);
    }
    // Auth tokens are in httpOnly cookies (cleared by logout endpoint)
    const isLoginPage = currentPath.endsWith("login.html") || 
                        currentPath.endsWith("/login") ||
                        currentPath.endsWith("register.html") || 
                        currentPath.endsWith("/register");
    if (user && isLoginPage) {
        if (role.includes("seo")) {
            window.location.replace("./seoadmin.html");
            return;
        } else if (role.includes("admin")) {
            window.location.replace("./admin.html");
            return;
        }
    }
    const isSeoPage = currentPath.includes("seoadmin") || 
                      currentPath.includes("seoallpost") || 
                      currentPath.includes("seoadminupdate") ||
                      currentPath.includes("seoproduct");
    if (isSeoPage) {
        const isSeoUser = role.includes("seo") || role.includes("admin");
        if (!user || !isSeoUser) {
            console.warn("Unauthorized access to SEO page. Redirecting...");
            localStorage.removeItem("user");
            window.location.replace("./login.html");
            return;
        }
        const welcomeText = document.querySelector("main h2");
        if (welcomeText && user.name) {
            const currentText = welcomeText.innerText.toLowerCase();
            if (currentText.includes("hello") || currentText.includes("welcome")) {
                welcomeText.innerHTML = `Hello ${user.name.toUpperCase()}`;
            }
        }
    }
    const adminPagesList = [
        "admin.html",
        "addnewproduct.html",
        "adminleadshow.html",
        "adminproduct.html",
        "adminupdateproduct.html",
        "adminuserquery.html"
    ];
    const isAdminPage = adminPagesList.some(page => currentPath.includes(page));
    if (isAdminPage) {
        if (!user || !role.includes("admin")) {
            console.warn("Unauthorized access to Admin page. Redirecting...");
            localStorage.removeItem("user");
            window.location.replace("./login.html");
            return;
        }
    }
}
// On public customer pages, defer auth session check to idle time to eliminate critical request chain
const isProtectedAdminPage = window.location.pathname.toLowerCase().includes('admin') || window.location.pathname.toLowerCase().includes('seo');
if (isProtectedAdminPage) {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", runAuthGuard);
    } else {
        runAuthGuard();
    }
} else {
    window.addEventListener("load", () => {
        if ('requestIdleCallback' in window) {
            requestIdleCallback(runAuthGuard, { timeout: 3000 });
        } else {
            setTimeout(runAuthGuard, 2000);
        }
    });
}
async function handleLogout() {
    await performLogout({ apiBaseUrl: BASE_URL, headers: getAuthHeaders() });
}
document.addEventListener("click", (e) => {
    const logoutBtn = e.target.closest("#adminLogoutBtn, #logout-btn, #seoLogoutBtn, .seo-logout-btn, .logout-btn-trigger, #sidebar-logout-btn");
    if (logoutBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleLogout();
    }
});
function initRegisterForm() {
    const registerForm = document.getElementById("registerForm") || document.getElementById("signupForm");
    if (!registerForm) return;
    const newForm = registerForm.cloneNode(true);
    registerForm.parentNode.replaceChild(newForm, registerForm);
    newForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nameEl = document.getElementById("fullName") || document.getElementById("name") || document.getElementById("regName");
        const emailEl = document.getElementById("regEmail") || document.getElementById("email");
        const passwordEl = document.getElementById("regPassword") || document.getElementById("password");
        const phoneEl = document.getElementById("phone") || document.getElementById("phoneNumber") || document.getElementById("regPhone");
        if (!nameEl || !emailEl || !passwordEl || !phoneEl) {
            showSuccessModal("Error", "Registration inputs ID missing. Check HTML input IDs!", null);
            return;
        }
        const name = nameEl.value.trim();
        const email = emailEl.value.trim();
        const password = passwordEl.value;
        const phone = phoneEl.value.trim();
        try {
            const response = await fetch(`${BASE_URL}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, email, password, phone }),
                credentials: "include"
            });
            const data = await response.json();
            if (response.ok) {
                if (data.emailVerificationRequired) {
                    showVerificationWaitingModal(email, data.pollSecret, () => {
                        window.location.href = "./login.html";
                    }, data.emailSent, data.emailSent ? "" : data.message);
                    return;
                }
                const userData = data.user || data.data || {};
                const displayName = userData.name || (userData.email ? userData.email.split('@')[0] : "User");
                const userObjToStore = {
                    ...userData,
                    name: displayName
                };
                localStorage.setItem("user", JSON.stringify(userObjToStore));
                sessionStorage.setItem("user", JSON.stringify(userObjToStore));
                sessionStorage.setItem("userRole", userData.role || "user");
                showSuccessModal("Registration Successful!", `Welcome, ${displayName}!`, () => {
                    window.location.href = "./account.html";
                });
            } else {
                showSuccessModal("Registration Failed", data.message || "Could not complete registration.", null);
            }
        } catch (error) {
            console.error("Register Error:", error);
            showSuccessModal("Error", "Unable to reach the server. Please try again shortly.", null);
        }
    });
}
let pending2FAEmail = "";
let resendCountdownTimer = null;

function startResendCooldown(seconds = 30) {
    const resendBtn = document.getElementById("resendOtpBtn");
    const timerText = document.getElementById("resendTimerText");
    if (!resendBtn) return;

    if (resendCountdownTimer) clearInterval(resendCountdownTimer);

    let remaining = seconds;
    resendBtn.disabled = true;
    resendBtn.classList.add("opacity-50", "cursor-not-allowed");
    if (timerText) timerText.textContent = `(${remaining}s)`;

    resendCountdownTimer = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
            clearInterval(resendCountdownTimer);
            resendCountdownTimer = null;
            resendBtn.disabled = false;
            resendBtn.classList.remove("opacity-50", "cursor-not-allowed");
            if (timerText) timerText.textContent = "";
        } else {
            if (timerText) timerText.textContent = `(${remaining}s)`;
        }
    }, 1000);
}

function show2FAView(email) {
    pending2FAEmail = email;
    const loginSection = document.getElementById("loginSection");
    const forgotSection = document.getElementById("forgotSection");
    const otpSection = document.getElementById("otpSection");

    if (loginSection) loginSection.classList.add("hidden");
    if (forgotSection) forgotSection.classList.add("hidden");
    if (otpSection) {
        otpSection.classList.remove("hidden");
        const emailDisplay = document.getElementById("otpEmailDisplay");
        if (emailDisplay) emailDisplay.textContent = email;
        const otpInput = document.getElementById("otpCode");
        if (otpInput) {
            otpInput.value = "";
            otpInput.focus();
        }
    }
    startResendCooldown(30);
}

function initLoginForm() {
    const loginForm = document.getElementById("loginForm");
    if (!loginForm) return;
    const newForm = loginForm.cloneNode(true);
    loginForm.parentNode.replaceChild(newForm, loginForm);
    newForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const emailEl = document.getElementById("email");
        const passwordEl = document.getElementById("password");
        const loginBtn = document.getElementById("loginSubmitBtn");
        if (!emailEl || !passwordEl) return;
        const email = emailEl.value.trim();
        const password = passwordEl.value;

        const origBtnText = loginBtn ? loginBtn.innerHTML : "";
        if (loginBtn) {
            loginBtn.disabled = true;
            loginBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying...';
        }

        try {
            const response = await fetch(`${BASE_URL}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, password }),
                credentials: "include" 
            });
            const data = await response.json();
            if (response.ok && data.success !== false) {
                if (data.require2FA) {
                    show2FAView(data.email || email);
                    return;
                }
                const userData = data.user || data.data || {};
                const displayName = userData.name || userData.username || (userData.email ? userData.email.split('@')[0] : "User");
                const userObjToStore = {
                    ...userData,
                    name: displayName
                };
                const role = userData.role ? userData.role.toLowerCase().trim() : "user";
                sessionStorage.setItem("tabAuthActive", "true");
                sessionStorage.setItem("userRole", role);
                sessionStorage.setItem("user", JSON.stringify(userObjToStore));
                localStorage.setItem("userRole", role);
                localStorage.setItem("user", JSON.stringify(userObjToStore));
                let targetUrl = "./account.html"; 
                if (role === "admin") {
                    targetUrl = "./admin.html";
                } else if (role === "seoadmin") {
                    targetUrl = "./seoadmin.html";
                } else if (role === "affiliate") {
                    targetUrl = "./affiliate.html";
                }
                postAuthEvent("LOGIN", { role, targetUrl });
                showSuccessModal("Login Successful!", `Welcome back, ${displayName}!`, () => {
                    window.location.href = targetUrl;
                });
            } else {
                showSuccessModal("Login Failed", data.message || "Invalid Email or Password.", null);
            }
        } catch (error) {
            console.error("Login Error:", error);
            showSuccessModal("Error", "Unable to reach the server. Please try again shortly.", null);
        } finally {
            if (loginBtn) {
                loginBtn.disabled = false;
                loginBtn.innerHTML = origBtnText;
            }
        }
    });
}

function initOtpForm() {
    const otpForm = document.getElementById("otpForm");
    if (!otpForm) return;

    const newOtpForm = otpForm.cloneNode(true);
    otpForm.parentNode.replaceChild(newOtpForm, otpForm);

    newOtpForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopPropagation();

        const otpCodeEl = document.getElementById("otpCode");
        const verifyBtn = document.getElementById("verifyOtpBtn");
        if (!otpCodeEl) return;

        const otp = otpCodeEl.value.trim();
        if (!otp || otp.length !== 6) {
            showSuccessModal("Invalid Code", "Please enter the 6-digit verification code.", null);
            return;
        }

        const origBtnText = verifyBtn ? verifyBtn.innerHTML : "";
        if (verifyBtn) {
            verifyBtn.disabled = true;
            verifyBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying...';
        }

        try {
            const response = await fetch(`${BASE_URL}/api/auth/verify-2fa`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: pending2FAEmail, otp }),
                credentials: "include"
            });
            const data = await response.json();

            if (response.ok && data.success !== false) {
                const userData = data.user || data.data || {};
                const displayName = userData.name || userData.username || (userData.email ? userData.email.split('@')[0] : "User");
                const userObjToStore = {
                    ...userData,
                    name: displayName
                };
                const role = userData.role ? userData.role.toLowerCase().trim() : "user";
                sessionStorage.setItem("tabAuthActive", "true");
                sessionStorage.setItem("userRole", role);
                sessionStorage.setItem("user", JSON.stringify(userObjToStore));
                localStorage.setItem("userRole", role);
                localStorage.setItem("user", JSON.stringify(userObjToStore));

                let targetUrl = "./account.html";
                if (role === "admin") {
                    targetUrl = "./admin.html";
                } else if (role === "seoadmin") {
                    targetUrl = "./seoadmin.html";
                } else if (role === "affiliate") {
                    targetUrl = "./affiliate.html";
                }

                postAuthEvent("LOGIN", { role, targetUrl });
                showSuccessModal("Login Successful!", `Welcome, ${displayName}!`, () => {
                    window.location.href = targetUrl;
                });
            } else {
                showSuccessModal("Verification Failed", data.message || "Invalid or expired verification code.", null);
            }
        } catch (error) {
            console.error("2FA Verify Error:", error);
            showSuccessModal("Error", "Could not connect to the server.", null);
        } finally {
            if (verifyBtn) {
                verifyBtn.disabled = false;
                verifyBtn.innerHTML = origBtnText;
            }
        }
    });

    const resendBtn = document.getElementById("resendOtpBtn");
    if (resendBtn) {
        resendBtn.addEventListener("click", async () => {
            if (resendBtn.disabled) return;
            try {
                const response = await fetch(`${BASE_URL}/api/auth/resend-2fa`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email: pending2FAEmail }),
                    credentials: "include"
                });
                const data = await response.json();
                if (response.ok && data.success !== false) {
                    startResendCooldown(30);
                    showSuccessModal("Code Sent", "A new 6-digit verification code has been sent to your email.", null);
                } else {
                    showSuccessModal("Failed", data.message || "Could not resend verification code.", null);
                }
            } catch (err) {
                showSuccessModal("Error", "Server error while requesting new code.", null);
            }
        });
    }

    const backBtn = document.getElementById("backToLoginFromOtpBtn");
    if (backBtn) {
        backBtn.addEventListener("click", () => {
            const loginSection = document.getElementById("loginSection");
            const otpSection = document.getElementById("otpSection");
            if (otpSection) otpSection.classList.add("hidden");
            if (loginSection) loginSection.classList.remove("hidden");
        });
    }
}
function initForgotForm() {
    const forgotForm = document.getElementById("forgotForm");
    if (!forgotForm) return;
    const newForgotForm = forgotForm.cloneNode(true);
    forgotForm.parentNode.replaceChild(newForgotForm, forgotForm);
    newForgotForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const forgotEmailEl = document.getElementById("forgotEmail") || document.getElementById("email");
        const deliveryEmailEl = document.getElementById("deliveryEmail");

        if (!forgotEmailEl) return;
        const email = forgotEmailEl.value.trim();
        const deliveryEmail = deliveryEmailEl ? deliveryEmailEl.value.trim() : "";

        if (!email) {
            showSuccessModal("Warning", "Please enter your account email address.", null);
            return;
        }
        try {
            const response = await fetch(`${BASE_URL}/api/auth/forgot-password`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, deliveryEmail }),
                credentials: "include"
            });
            const data = await response.json();
            if (response.ok) {
                showSuccessModal("Reset Link Sent", data.message || "A password reset link has been sent to your email.", () => {
                    const loginSection = document.getElementById('loginSection');
                    const forgotSection = document.getElementById('forgotSection');
                    if(loginSection && forgotSection) {
                        forgotSection.classList.add('hidden');
                        loginSection.classList.remove('hidden');
                    }
                });
            } else {
                showSuccessModal("Failed", data.message || "Unable to send the reset email. Please try again.", null);
            }
        } catch (error) {
            console.error("Forgot Password Error:", error);
            showSuccessModal("Error", "Unable to connect to the server. Please try again later.", null);
        }
    });
}
function initAuthForms() {
    initRegisterForm();
    initLoginForm();
    initOtpForm();
    initForgotForm();
}
if (document.readyState === "complete" || document.readyState === "interactive") {
    initAuthForms();
} else {
    document.addEventListener("DOMContentLoaded", initAuthForms);
}
export function renderNavbarState() {
    const storedUserStr = localStorage.getItem("user") || sessionStorage.getItem("user");
    const updateUI = (authContainer) => {
        if (!storedUserStr) {
            authContainer.innerHTML = `
                <a href="./login.html" aria-label="User Account Login" title="User Account Login" class="p-2 text-[#3B2418] hover:text-[#205D96] transition flex items-center justify-center"><svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg><span class="sr-only">User Account Login</span></a>
            `;
            return;
        }
        try {
            const user = JSON.parse(storedUserStr);
            const role = user.role || sessionStorage.getItem("userRole") || localStorage.getItem("userRole");
            if (role === "admin" || role === "seoadmin") {
                authContainer.innerHTML = `
                    <a href="${role === 'admin' ? './admin.html' : './seoadmin.html'}" aria-label="Admin Portal" title="Admin Portal" class="text-base text-black hover:text-gold transition">
                        <svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                        <span class="sr-only">Admin Portal</span>
                    </a>
                `;
            } else {
                const userName = user.name || user.username || (user.email ? user.email.split('@')[0] : "User");
                authContainer.innerHTML = `
                    <!-- Desktop View: Full Controls -->
                    <div class="hidden md:flex items-center gap-2.5 text-sm font-medium text-black normal-case">
                        <a href="./account.html" class="hover:text-[#A0522D] transition flex items-center gap-1">
                            <span class="whitespace-nowrap">Hi, <b class="text-[#3B2418] font-bold uppercase">${userName}</b></span>
                        </a>
                        <a href="./account.html" class="bg-[#E3F1FF] hover:bg-[#E3F1FF] text-[#3B2418] text-[11px] px-2.5 py-1.5 rounded-lg transition uppercase tracking-wider font-extrabold shadow-xs flex items-center gap-1.5 border border-amber-300">
                            <i class="fa-solid fa-user-circle text-xs"></i> My Account
                        </a>
                        <button type="button" class="logout-btn-trigger bg-black hover:bg-orange-600 text-white text-[10px] px-2.5 py-1.5 rounded-lg transition uppercase tracking-wider font-bold shadow-sm cursor-pointer">
                            Logout
                        </button>
                    </div>
                    <!-- Mobile View: Compact Sleek User Profile Icon -->
                    <div class="flex md:hidden items-center">
                        <a href="./account.html" class="relative text-[#152219] hover:text-[#3B2418] transition p-1.5 flex items-center justify-center rounded-full bg-[#E3F1FF] border border-amber-200/80 shadow-2xs" title="My Account (${userName})">
                            <i class="fa-solid fa-user text-sm text-[#3B2418]"></i>
                            <span class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white"></span>
                        </a>
                    </div>
                `;
                // Also update Mobile Drawer Auth Section if present
                const mobileDrawerAuth = document.querySelector('#mobile-menu-drawer .pt-6.border-t');
                if (mobileDrawerAuth) {
                    mobileDrawerAuth.innerHTML = `
                        <div class="p-3 bg-amber-50/90 rounded-2xl border border-amber-200/80 shadow-2xs mb-1">
                            <div class="flex items-center gap-2 mb-2">
                                <div class="w-8 h-8 rounded-full bg-[#3B2418] text-white flex items-center justify-center text-xs font-bold uppercase shrink-0">
                                    ${userName.charAt(0)}
                                </div>
                                <div class="min-w-0 flex-1">
                                    <p class="text-xs font-bold text-slate-900 truncate">Hi, ${userName}</p>
                                    <p class="text-[10px] text-emerald-700 font-semibold flex items-center gap-1">
                                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block"></span> Logged In
                                    </p>
                                </div>
                            </div>
                            <div class="grid grid-cols-2 gap-2 mt-2">
                                <a href="./account.html" class="bg-[#E3F1FF] hover:bg-[#E3F1FF] text-[#3B2418] text-[11px] py-1.5 px-2 rounded-lg text-center font-bold flex items-center justify-center gap-1 border border-amber-300">
                                    <i class="fa-solid fa-user-circle text-[10px]"></i> My Account
                                </a>
                                <button type="button" class="logout-btn-trigger bg-slate-900 text-white text-[11px] py-1.5 px-2 rounded-lg text-center font-bold cursor-pointer">
                                    Logout
                                </button>
                            </div>
                        </div>
                    `;
                }
                document.querySelectorAll('.logout-btn-trigger').forEach((btn) => {
                    if (!btn.dataset.bound) {
                        btn.dataset.bound = "true";
                        btn.addEventListener("click", (e) => {
                            e.preventDefault();
                            handleLogout();
                        });
                    }
                });
            }
        } catch (err) {
            console.error("Error parsing user from storage:", err);
            localStorage.removeItem("user");
        }
    };
    const checkAndRender = () => {
        let authActions = document.getElementById("auth-actions");
        if (!authActions) {
            const navAuthContainer = document.getElementById("nav-auth-container");
            if (navAuthContainer) {
                authActions = navAuthContainer.querySelector('#auth-actions');
                if (!authActions) {
                    authActions = document.createElement('div');
                    authActions.id = 'auth-actions';
                    authActions.className = 'flex items-center gap-4';
                    navAuthContainer.appendChild(authActions);
                }
            }
        }
        if (authActions) {
            updateUI(authActions);
            return true;
        }
        return false;
    };
    if (checkAndRender()) return;
    let attempts = 0;
    const interval = setInterval(() => {
        attempts++;
        if (checkAndRender() || attempts > 30) {
            clearInterval(interval);
        }
    }, 100);
}
document.addEventListener("partialsLoaded", renderNavbarState);
document.addEventListener("DOMContentLoaded", renderNavbarState);
window.addEventListener("load", renderNavbarState);
renderNavbarState();
