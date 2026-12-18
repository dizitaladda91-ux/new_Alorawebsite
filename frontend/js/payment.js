import BASE_URL from './config.js';
import "./toast.js";
function getSafeCart() {
    try {
        const primary = JSON.parse(localStorage.getItem("glowCart") || "null");
        if (Array.isArray(primary) && primary.length) return primary;
        const legacy = JSON.parse(localStorage.getItem("glowRitualCartData") || "null");
        if (Array.isArray(legacy) && legacy.length) return legacy;
        if (Array.isArray(primary)) return primary;
        if (Array.isArray(legacy)) return legacy;
        return [];
    } catch (e) {
        console.error("Cart reading error:", e);
        return [];
    }
}
function readCookie(name) {
    const prefix = `${name}=`;
    const match = document.cookie.split(";").map((entry) => entry.trim()).find((entry) => entry.startsWith(prefix));
    return match ? decodeURIComponent(match.slice(prefix.length)) : "";
}
function clearAllCart() {
    localStorage.removeItem("glowCart");
    localStorage.removeItem("glowRitualCartData");
    sessionStorage.removeItem("aloraAppliedCoupons");
    sessionStorage.removeItem("aloraReferral");
    if (typeof window.clearAppliedCoupons === "function") {
        window.clearAppliedCoupons();
    }
    if (typeof window.updateHeaderCartCount === "function") {
        window.updateHeaderCartCount();
    }
}
const button = document.getElementById("payNow");
let signedInCustomer = false;
let savedCustomer = null;
let siteCodConfig = { enabled: false, feeInr: 0, maxOrderInr: 0 };

async function initCodUi() {
    try {
        const res = await fetch(`${BASE_URL}/api/config/site`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.cod?.enabled) {
            siteCodConfig = data.cod;
            const box = document.getElementById("payment-method-box");
            const feeLabel = document.getElementById("cod-fee-label");
            if (box) box.classList.remove("hidden");
            if (feeLabel && Number(data.cod.feeInr) > 0) {
                feeLabel.textContent = `+ ₹${Number(data.cod.feeInr)} COD fee`;
            }
            document.querySelectorAll('input[name="paymentMethod"]').forEach((radio) => {
                radio.addEventListener("change", () => {
                    if (!button) return;
                    button.innerHTML = radio.value === "cod" && radio.checked
                        ? 'Place COD Order <i class="fa-solid fa-arrow-right text-xs"></i>'
                        : 'Pay Now <i class="fa-solid fa-arrow-right text-xs"></i>';
                });
            });
        }
    } catch (_) {}
}
initCodUi();

let activeCodOrderId = "";
let activeCodPayload = null;
let activeCodSendResponse = null;
let codOtpTimer = null;

async function requestCodOtp(payload, orderId = "") {
    const response = await fetch(`${BASE_URL}/api/cod/send-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
            ...payload,
            ...(orderId ? { orderId } : {})
        })
    });
    const data = await response.json();
    if (data.orderId) activeCodOrderId = data.orderId;
    if (!response.ok || !data.success) {
        const error = new Error(data.error || data.message || "Could not send the verification code.");
        error.retryAfterSeconds = Number(data.retryAfterSeconds) || 0;
        throw error;
    }
    activeCodSendResponse = data;
    return data;
}

async function startCodOtpVerification(basePayload) {
    const modal = document.getElementById("cod-otp-modal");
    const otpInput = document.getElementById("cod-otp-input");
    const errorEl = document.getElementById("cod-otp-error");
    const verifyBtn = document.getElementById("cod-otp-verify-btn");
    const resendBtn = document.getElementById("cod-otp-resend-btn");

    activeCodOrderId = "";
    activeCodPayload = basePayload;
    activeCodSendResponse = null;
    if (!modal || !otpInput || !verifyBtn) {
        throw new Error("COD email verification is unavailable. Please refresh and try again.");
    }

    if (errorEl) {
        errorEl.textContent = "";
        errorEl.classList.add("hidden");
    }

    try {
        const result = await requestCodOtp(basePayload);
        window.showToast(result.message || "Verification code sent to your email.", "success");
        showCodOtpModal(modal, otpInput);
        startCodOtpResendTimer(resendBtn, 60);
        bindCodOtpActions({ modal, otpInput, errorEl, verifyBtn, resendBtn });
    } catch (error) {
        if (!activeCodOrderId) {
            window.showToast(error.message || "Could not send the COD verification code.", "error");
            return;
        }
        if (errorEl) {
            errorEl.textContent = error.message || "Could not send the verification code.";
            errorEl.classList.remove("hidden");
        }
        showCodOtpModal(modal, otpInput);
        startCodOtpResendTimer(resendBtn, Math.max(60, error.retryAfterSeconds || 0));
        bindCodOtpActions({ modal, otpInput, errorEl, verifyBtn, resendBtn });
    }
}

function showCodOtpModal(modal, otpInput) {
    const phoneEl = document.getElementById("cod-otp-email");
    const maskedPhone = activeCodSendResponse?.phone || activeCodPayload?.customer?.phone || "";
    if (phoneEl) phoneEl.textContent = maskedPhone;
    const boxes = Array.from(document.querySelectorAll(".cod-otp-box"));
    boxes.forEach((b) => { b.value = ""; });
    if (otpInput) otpInput.value = "";
    const successEl = document.getElementById("cod-otp-success");
    if (successEl) successEl.classList.add("hidden");
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    if (boxes[0]) boxes[0].focus();
    else otpInput?.focus();
}

function startCodOtpResendTimer(buttonEl, seconds) {
    if (!buttonEl) return;
    window.clearInterval(codOtpTimer);
    let remaining = Math.max(1, Number(seconds) || 60);
    buttonEl.disabled = true;
    buttonEl.textContent = `Resend code in ${remaining}s`;
    codOtpTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
            window.clearInterval(codOtpTimer);
            buttonEl.disabled = false;
            buttonEl.textContent = "Resend code";
            return;
        }
        buttonEl.textContent = `Resend code in ${remaining}s`;
    }, 1000);
}

function bindCodOtpActions({ modal, otpInput, errorEl, verifyBtn, resendBtn }) {
    const closeModal = () => {
        modal.classList.add("hidden");
        modal.classList.remove("flex");
        window.clearInterval(codOtpTimer);
    };
    document.getElementById("cod-otp-close").onclick = closeModal;
    document.getElementById("cod-otp-cancel-btn").onclick = closeModal;
    const boxes = Array.from(document.querySelectorAll(".cod-otp-box"));
    const syncBoxesToInput = () => {
        otpInput.value = boxes.map((b) => b.value.replace(/\D/g, "").slice(0, 1)).join("");
    };
    boxes.forEach((box, idx) => {
        box.oninput = () => {
            box.value = box.value.replace(/\D/g, "").slice(0, 1);
            syncBoxesToInput();
            if (box.value && boxes[idx + 1]) boxes[idx + 1].focus();
        };
        box.onkeydown = (e) => {
            if (e.key === "Backspace" && !box.value && boxes[idx - 1]) {
                boxes[idx - 1].focus();
            }
        };
        box.onpaste = (e) => {
            const pasted = (e.clipboardData || window.clipboardData)?.getData("text")?.replace(/\D/g, "").slice(0, 6) || "";
            if (!pasted) return;
            e.preventDefault();
            boxes.forEach((b, i) => { b.value = pasted[i] || ""; });
            syncBoxesToInput();
            const nextEmpty = boxes.find((b) => !b.value) || boxes[boxes.length - 1];
            nextEmpty?.focus();
        };
    });
    otpInput.oninput = () => {
        otpInput.value = otpInput.value.replace(/\D/g, "").slice(0, 6);
    };

    resendBtn.onclick = async () => {
        resendBtn.disabled = true;
        if (errorEl) errorEl.classList.add("hidden");
        try {
            const result = await requestCodOtp(
                { customer: { phone: activeCodPayload.customer.phone, email: activeCodPayload.customer.email } },
                activeCodOrderId
            );
            window.showToast(result.message || "A new code has been emailed to you.", "success");
            startCodOtpResendTimer(resendBtn, 60);
        } catch (error) {
            if (errorEl) {
                errorEl.textContent = error.message || "Could not resend the verification code.";
                errorEl.classList.remove("hidden");
            }
            startCodOtpResendTimer(resendBtn, Math.max(60, error.retryAfterSeconds || 0));
        }
    };

    verifyBtn.onclick = async () => {
        const otp = String(otpInput.value || "").trim();
        if (!/^\d{6}$/.test(otp)) {
            if (errorEl) {
                errorEl.textContent = "Enter the 6-digit code sent to your email.";
                errorEl.classList.remove("hidden");
            }
            return;
        }

        verifyBtn.disabled = true;
        verifyBtn.textContent = "Verifying...";
        if (errorEl) errorEl.classList.add("hidden");
        try {
            const response = await fetch(`${BASE_URL}/api/cod/verify-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ orderId: activeCodOrderId, otp })
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                if (errorEl) {
                    errorEl.textContent = result.error || result.message || "Email OTP verification failed.";
                    errorEl.classList.remove("hidden");
                }
                return;
            }

            const skippedCouponDetails = activeCodSendResponse?.skippedCouponDetails || [];
            if (skippedCouponDetails.length > 0) {
                const couponMsgEl = document.getElementById("coupon-message");
                const messages = skippedCouponDetails.map((item) => item.message || `Coupon '${item.code}' could not be applied.`);
                if (couponMsgEl) {
                    couponMsgEl.innerText = messages.join(" ");
                    couponMsgEl.className = "text-xs font-semibold mt-2 text-red-600 block";
                }
            }
            const orderData = result.orderData || {};
            const confirmedOrderId = result.orderId || orderData.orderId || activeCodOrderId;
            const serverItems = Array.isArray(orderData.cart) ? orderData.cart : activeCodPayload.cart;
            const codAmount = Number(orderData.amount ?? 0);
            const receiptCart = serverItems.map((item) => ({
                name: item.name,
                size: item.variant || item.size || "Std",
                qty: Number(item.quantity ?? item.qty ?? 1),
                price: Number(item.unitPrice ?? item.price ?? 0)
            }));
            window.trackPurchaseOnce?.(confirmedOrderId, {
                value: codAmount,
                currency: 'INR',
                content_type: 'product',
                content_ids: serverItems.map((item) => String(item.productId || item.id || item._id || item.name || '')),
                contents: serverItems.map((item) => ({
                    id: String(item.productId || item.id || item._id || item.name || ''),
                    quantity: Number(item.quantity ?? item.qty ?? 1),
                    item_price: Number(item.unitPrice ?? item.price ?? 0)
                })),
                num_items: serverItems.reduce((sum, item) => sum + (Number(item.quantity ?? item.qty ?? 1) || 0), 0),
                payment_method: 'cod'
            }, `order_${confirmedOrderId}`);
            closeModal();
            clearAllCart();
            window.showToast(`COD Order confirmed! Order ID: ${confirmedOrderId}`, "success", 5000);
            showPaymentSuccessPopup({
                order_id: confirmedOrderId,
                paymentMethod: "cod",
                amount: Number(orderData.amount ?? 0),
                subtotal: Number(orderData.subtotal ?? 0),
                affiliateDiscount: Number(orderData.affiliateDiscount ?? 0),
                deliveryCharge: Number(orderData.deliveryCharge ?? 0),
                customer: orderData.customer || activeCodPayload.customer,
                cart: receiptCart,
                date: new Date().toLocaleDateString("en-IN")
            });
        } catch {
            if (errorEl) {
                errorEl.textContent = "Network error while verifying the code. Please try again.";
                errorEl.classList.remove("hidden");
            }
        } finally {
            verifyBtn.disabled = false;
            verifyBtn.textContent = "Verify & Confirm COD Order";
        }
    };
}
function fillSignedInCustomer(user) {
    document.getElementById("custName").value = user.name || "";
    document.getElementById("custEmail").value = user.email || "";
    document.getElementById("custPhone").value = user.phone || "";
    document.getElementById("custAddress").value = user.address || "";
    const legacyPincode = String(user.address || "").match(/(?:^|\D)(\d{6})(?:\D|$)/)?.[1] || "";
    document.getElementById("custPincode").value = user.pincode || legacyPincode;
    document.getElementById("custCity").value = user.city || "";
    document.getElementById("custState").value = user.state || "";
    savedCustomer = user;
    const hasSavedAddress = Boolean(String(user.address || "").trim());
    document.getElementById("checkout-name-field")?.classList.add("hidden");
    document.getElementById("checkout-phone-field")?.classList.add("hidden");
    document.getElementById("checkout-email-field")?.classList.add("hidden");
    document.getElementById("saved-customer-phone").textContent = user.phone || "—";
    document.getElementById("saved-customer-email").textContent = user.email || "—";
    document.getElementById("saved-customer-address").textContent = user.address || "Add your delivery address below.";
    document.getElementById("saved-customer-address-row")?.classList.toggle("hidden", !hasSavedAddress);
    document.getElementById("saved-customer-summary")?.classList.remove("hidden");
    document.getElementById("checkout-details-title").innerHTML = '<i class="fa-solid fa-truck text-clay"></i> Delivery Details';
    const signedInNote = document.getElementById("checkout-signed-in-note");
    signedInNote?.classList.remove("hidden");
    if (signedInNote) signedInNote.textContent = hasSavedAddress
        ? "Your contact details are filled in. Confirm your delivery pincode, city, state and address before payment."
        : "Your contact details are filled in. Add your delivery details before payment.";
    signedInCustomer = true;
}
async function saveMissingDeliveryAddress(address) {
    if (!signedInCustomer || String(savedCustomer?.address || "").trim()) return;
    const response = await fetch(`${BASE_URL}/api/auth/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ address })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Could not save the delivery address.");
    savedCustomer = data.user;
}
async function restoreSignedInCustomer() {
    try {
        const response = await fetch(`${BASE_URL}/api/auth/session`, { credentials: "include" });
        if (!response.ok) return;
        const { user } = await response.json();
        if (!user || user.role !== "user") return;
        fillSignedInCustomer(user);
    } catch (error) {
        console.warn("Could not restore checkout account.", error);
    }
}
restoreSignedInCustomer();
const pincodeInput = document.getElementById("custPincode");
pincodeInput?.addEventListener("input", async () => {
    const pincode = pincodeInput.value.replace(/\D/g, "").slice(0, 6);
    pincodeInput.value = pincode;
    const status = document.getElementById("pincode-status");
    if (pincode.length !== 6) {
        if (status) status.textContent = "Enter a 6-digit Indian pincode.";
        return;
    }
    if (status) status.textContent = "Looking up city and state…";
    try {
        const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`);
        const result = await response.json();
        const office = result?.[0]?.Status === "Success" ? result[0].PostOffice?.[0] : null;
        if (!office) throw new Error("Pincode not found.");
        document.getElementById("custCity").value = office.District || office.Block || "";
        document.getElementById("custState").value = office.State || "";
        if (status) status.textContent = "City and state filled from the pincode.";
    } catch {
        if (status) status.textContent = "Could not look up this pincode. Enter city and state manually.";
    }
});
button?.addEventListener("click", async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById("custName");
    const phoneInput = document.getElementById("custPhone");
    const emailInput = document.getElementById("custEmail");
    const addressInput = document.getElementById("custAddress");
    const name = nameInput?.value.trim();
    const phone = phoneInput?.value.trim();
    const email = emailInput?.value.trim().toLowerCase();
    const pincode = document.getElementById("custPincode")?.value.trim() || "";
    const city = document.getElementById("custCity")?.value.trim() || "";
    const state = document.getElementById("custState")?.value.trim() || "";
    const streetAddress = addressInput?.value.trim() || "";
    const address = [streetAddress, city, state, pincode].filter(Boolean).join(", ");
    if (!name || !phone || !email || !streetAddress || !city || !state || !pincode) {
        window.showToast("Please complete your name, contact and delivery details first.", "warning");
        if (!name && nameInput) nameInput.focus();
        else if (!phone && phoneInput) phoneInput.focus();
        else if (!email && emailInput) emailInput.focus();
        else if (!pincode) document.getElementById("custPincode")?.focus();
        else if (!city) document.getElementById("custCity")?.focus();
        else if (!state) document.getElementById("custState")?.focus();
        else if (!streetAddress && addressInput) addressInput.focus();
        return;
    }
    if (!/^\d{6}$/.test(pincode)) {
        window.showToast("Enter a valid 6-digit Indian pincode.", "warning");
        document.getElementById("custPincode")?.focus();
        return;
    }
    if (phone.length !== 10 || isNaN(phone)) {
        window.showToast("Please enter a valid 10-digit mobile number.", "warning");
        phoneInput.focus();
        return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
        window.showToast("Please enter a valid email address.", "warning");
        emailInput.focus();
        return;
    }
    const cartItems = getSafeCart();
    if (cartItems.length === 0) {
        window.showToast("Your cart is empty! Please add a product first.", "warning");
        return;
    }
    try {
        button.disabled = true;
        await saveMissingDeliveryAddress(address);
        let couponCode = null;
        const inputCoupon = document.getElementById("coupon-input")?.value?.trim()?.toUpperCase();
        let couponCodes = [];
        try {
            couponCodes = JSON.parse(sessionStorage.getItem("aloraAppliedCoupons") || "[]")
                .map((coupon) => coupon.code)
                .filter(Boolean);
        } catch (error) {
            console.warn("Applied coupons could not be read.", error);
        }
        if (inputCoupon) {
            couponCodes.push(inputCoupon);
            couponCode = inputCoupon;
        }
        const selectedMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || "prepaid";
        const isCodOrder = selectedMethod === "cod" && siteCodConfig.enabled;
        const basePayload = {
            cart: cartItems,
            customer: { name, email, phone, address, pincode, city, state },
            referral: null,
            couponCode,
            couponCodes,
            marketingConsent: localStorage.getItem("alora_cookie_consent") === "granted",
            fbp: readCookie("_fbp"),
            fbc: readCookie("_fbc"),
            deliveryOption: {}
        };

        if (isCodOrder) {
            await startCodOtpVerification(basePayload);
            return;
        }

        const response = await fetch(`${BASE_URL}/api/payments/create-order`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify(basePayload)
        });
        const orderData = await response.json();
        if (!response.ok || !orderData.order || !orderData.order.id) {
            window.showToast(orderData.error || "Order could not be created. Please try again.", "error");
            return;
        }
        if (Array.isArray(orderData.skippedCouponDetails) && orderData.skippedCouponDetails.length > 0) {
            const couponMsgEl = document.getElementById("coupon-message");
            const messages = orderData.skippedCouponDetails.map((item) => item.message || `Coupon '${item.code}' could not be applied.`);
            if (couponMsgEl) {
                couponMsgEl.innerText = messages.join(" ");
                couponMsgEl.className = "text-xs font-semibold mt-2 text-red-600 block";
            }
            window.showToast(messages[0], "warning", 6000);
            const proceed = window.confirm(`${messages.join(" ")}\n\nYour updated payable total is ₹${Number(orderData.amount).toFixed(2)}. Do you want to continue to payment?`);
            if (!proceed) return;
        } else if (Array.isArray(orderData.skippedCoupons) && orderData.skippedCoupons.length > 0) {
            const fallbackMsg = orderData.skippedCoupons.map((code) => `Coupon '${code}' could not be applied.`).join(" ");
            window.showToast(fallbackMsg, "warning", 5000);
            const proceed = window.confirm(`${fallbackMsg}\n\nYour updated payable total is ₹${Number(orderData.amount).toFixed(2)}. Do you want to continue to payment?`);
            if (!proceed) return;
        }
        window.trackMarketingEvent?.('InitiateCheckout', {
            value: Number(orderData.amount) || 0,
            currency: 'INR',
            content_type: 'product',
            content_ids: cartItems.map((item) => String(item.productId || item.id || item._id || '')),
            num_items: cartItems.reduce((sum, item) => sum + (Number(item.qty || item.quantity) || 0), 0)
        });
        if (Number(orderData.affiliateDiscount) > 0) {
            window.showToast(`Referral discount applied: ₹${Number(orderData.affiliateDiscount).toFixed(2)}`, "success");
        }
        const options = {
            "key": orderData.razorpay_key_id,
            "amount": orderData.order.amount,
            "currency": orderData.order.currency,
            "name": "Alora Radiance",
            "description": "Product Purchase",
            "order_id": orderData.order.id,
            "config": {
                "display": {
                    "blocks": {
                        "upi": {
                            "name": "Pay via UPI (GPay, PhonePe, Paytm)",
                            "instruments": [{ "method": "upi" }]
                        }
                    },
                    "sequence": ["block.upi"],
                    "preferences": {
                        "show_default_blocks": true
                    }
                }
            },
            "notes": {
                "shipping_address": address,
                "customer_phone": phone,
                "customer_name": name,
                "customer_email": email
            },
            "handler": async function (response) {
                console.log("Razorpay Response:", response);
                const delaySupportMsg = `Your payment has been captured. Order confirmation may take a moment. Please contact support with Payment ID: ${response.razorpay_payment_id} if needed.`;
                try {
                    const verifyResponse = await fetch(`${BASE_URL}/api/payments/verify-payment`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                            customer: { name, email, phone, address, pincode, city, state }
                        })
                    });
                    const verificationResult = await verifyResponse.json();
                    if (verifyResponse.ok && verificationResult.status === "success") {
                        const orderEventKey = verificationResult.orderData?.order_id || response.razorpay_order_id || response.razorpay_payment_id;
                        window.trackPurchaseOnce?.(orderEventKey, {
                            value: Number(verificationResult.orderData?.amount) || 0,
                            currency: 'INR',
                            content_type: 'product',
                            content_ids: (verificationResult.orderData?.cart || []).map((item) => String(item.productId || item.name || '')),
                            contents: (verificationResult.orderData?.cart || []).map((item) => ({ id: String(item.productId || item.name || ''), quantity: Number(item.qty) || 1, item_price: Number(item.price) || 0 })),
                            num_items: (verificationResult.orderData?.cart || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
                            razorpay_payment_id: response.razorpay_payment_id
                        }, `order_${orderEventKey}`);
                        clearAllCart();
                        showPaymentSuccessPopup(verificationResult.orderData);
                    } else {
                        window.showToast(delaySupportMsg, "error", 12000);
                    }
                } catch (error) {
                    console.error("Verification Error:", error);
                    window.showToast(delaySupportMsg, "error", 12000);
                }
            },
            "prefill": {
                "name": name,
                "contact": phone
            },
            "theme": {
                "color": "#A0522D"
            }
        };
        const rzp = new window.Razorpay(options);
        rzp.open();
    } catch (error) {
        console.error("Error creating order:", error);
        window.showToast(error.message || "Connection failed! The server may be offline.", "error");
    } finally {
        button.disabled = false;
        const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "prepaid";
        button.innerHTML = method === "cod"
            ? 'Place COD Order <i class="fa-solid fa-arrow-right text-xs"></i>'
            : 'Pay Now <i class="fa-solid fa-arrow-right text-xs"></i>';
    }
});
function showPaymentSuccessPopup(orderInfo) {
    const isDiwaliCampaignActive = window.isFestivalDateActive?.() === true;
    const modal = document.createElement('div');
    modal.id = 'payment-success-modal';
    modal.innerHTML = `
        <div style="
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center;
            z-index: 9999; font-family: sans-serif;
        ">
            <div style="
                background: #ffffff; padding: 30px; border-radius: 12px;
                text-align: center; max-width: 380px; width: 85%; box-shadow: 0 10px 25px rgba(0,0,0,0.2);
            ">
                <div style="font-size: 48px; margin-bottom: 12px;">${isDiwaliCampaignActive ? "🪔" : "🎉"}</div>
                <h2 style="margin: 0 0 8px 0; color: ${isDiwaliCampaignActive ? "#A0522D" : "#2e7d32"}; font-size: 22px;">${isDiwaliCampaignActive ? "Happy Diwali!" : (orderInfo?.paymentMethod === "cod" ? "COD Order Confirmed!" : "Payment Successful!")}</h2>
                <p style="color: #555; margin: 0 0 20px 0; font-size: 14px; line-height: 1.4;">
                    ${isDiwaliCampaignActive ? "Thank you for placing your order with Alora Radiance. Your order is confirmed." : (orderInfo?.paymentMethod === "cod" ? `Your Cash on Delivery order (${orderInfo.order_id}) is confirmed. Download your bill below or track it anytime.` : "Your order has been placed successfully. Download your bill below.")}
                </p>
                ${isDiwaliCampaignActive ? `
                <div style="background: #fff8eb; border: 1px solid #f0d7a4; border-radius: 10px; padding: 14px; margin-bottom: 18px; text-align: left; color: #5c3928; font-size: 13px; line-height: 1.6;">
                    <p style="margin: 0 0 8px;">Dear Customer,</p>
                    <p style="margin: 0 0 8px;">Thank you for choosing Alora Radiance. May this Diwali bring you and your family light, joy, and beautiful moments.</p>
                    <p style="margin: 0;">With gratitude,<br><strong>Team Alora Radiance</strong></p>
                </div>` : ""}
                <button id="download-receipt-btn" style="
                    background-color: #2e7d32; color: white; border: none;
                    padding: 10px 20px; font-size: 14px; border-radius: 6px; cursor: pointer;
                    width: 100%; font-weight: 600; margin-bottom: 10px;
                ">📄 Print / Download Receipt</button>
                <button id="success-ok-btn" style="
                    background-color: #A0522D; color: white; border: none;
                    padding: 12px 24px; font-size: 14px; border-radius: 6px; cursor: pointer;
                    width: 100%; font-weight: 600;
                ">Back to Store</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    if (isDiwaliCampaignActive) window.triggerDiwaliFireworks?.({ orderSuccess: true });
    document.getElementById('download-receipt-btn')?.addEventListener('click', function() {
        printReceipt(orderInfo);
    });
    document.getElementById('success-ok-btn')?.addEventListener('click', function() {
        window.location.href = "/";
    });
}
function printReceipt(info) {
    if (!info) return;
    const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
    const itemsRows = (info.cart || []).map((item, idx) => `
        <tr>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">${idx + 1}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(item.name)} (${escapeHtml(item.size || 'Std')})</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${item.qty}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">₹${item.price}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">₹${item.price * item.qty}</td>
        </tr>
    `).join('');
    const win = window.open('', '_blank');
    if (!win) {
        window.showToast?.("Please allow pop-ups to print or download your receipt.", "warning");
        return;
    }
    win.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Order Receipt - ${escapeHtml(info.order_id)}</title>
            <style>
                body { font-family: Arial, sans-serif; padding: 20px; color: #333; }
                .box { max-width: 600px; margin: auto; border: 1px solid #ccc; padding: 20px; border-radius: 8px; }
                .hdr { border-bottom: 2px solid #A0522D; padding-bottom: 10px; display: flex; justify-content: space-between; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; }
                th { background: #f5f5f5; text-align: left; padding: 8px; }
            </style>
        </head>
        <body>
            <div class="box">
                <div class="hdr">
                    <div>
                        <h2 style="margin:0; color:#16233A;">Alora Radiance</h2>
                        <small>Order Receipt &amp; Bill</small>
                    </div>
                    <div style="text-align:right;">
                        <p style="margin:0;"><strong>Date:</strong> ${escapeHtml(info.date || new Date().toLocaleDateString("en-IN"))}</p>
                        <p style="margin:0;"><small>Order ID: ${escapeHtml(info.order_id)}</small></p>
                        <p style="margin:0;"><small>Payment: ${info.paymentMethod === "cod" ? "Cash on Delivery" : "Online Payment (Paid)"}</small></p>
                    </div>
                </div>
                <div style="margin-top: 15px;">
                    <p style="margin: 3px 0;"><strong>Customer:</strong> ${escapeHtml(info.customer?.name)}</p>
                    <p style="margin: 3px 0;"><strong>Phone:</strong> ${escapeHtml(info.customer?.phone)}</p>
                    <p style="margin: 3px 0;"><strong>Address:</strong> ${escapeHtml(info.customer?.address)}${info.customer?.city ? `, ${escapeHtml(info.customer.city)}` : ""}${info.customer?.state ? `, ${escapeHtml(info.customer.state)}` : ""}${info.customer?.pincode ? ` - ${escapeHtml(info.customer.pincode)}` : ""}</p>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th>#</th><th>Product</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Price</th><th style="text-align:right;">Total</th>
                        </tr>
                    </thead>
                    <tbody>${itemsRows}</tbody>
                </table>
                <div style="margin-top: 14px; text-align:right; font-size: 14px;">
                    ${Number(info.affiliateDiscount) > 0 ? `<p style="margin: 4px 0;">Discount: -₹${Number(info.affiliateDiscount).toFixed(2)}</p>` : ""}
                    ${info.deliveryCharge !== undefined ? `<p style="margin: 4px 0;">Delivery / COD Charges: ₹${Number(info.deliveryCharge).toFixed(2)}</p>` : ""}
                    <h3 style="margin: 8px 0 0;">${info.paymentMethod === "cod" ? "Amount Payable on Delivery" : "Total Paid"}: ₹${Number(info.amount || 0).toFixed(2)}</h3>
                </div>
            </div>
            <script>window.onload = function() { window.print(); }</script>
        </body>
        </html>
    `);
    win.document.close();
}
