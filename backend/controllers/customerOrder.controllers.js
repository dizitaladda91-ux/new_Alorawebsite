import Order from "../models/order.models.js";
import User from "../models/userAuth.models.js";
import SimpleProduct from "../models/product.models.js";
import RepeatOrderOffer from "../models/repeatOrderOffer.models.js";
import { normalizeOfferEmail } from "../services/repeatOrderOffer.service.js";

export const getMyRepeatOrderOffer = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("email").lean();
    if (!user?.email) {
      return res.status(200).json({ success: true, data: null });
    }

    const offer = await RepeatOrderOffer.findOne({ email: normalizeOfferEmail(user.email) })
      .select("code email claimedAt usedAt redeemedOrderId reservedOrderId reservationExpiresAt createdAt")
      .lean();
    if (!offer) return res.status(200).json({ success: true, data: null });

    const isReserved = Boolean(
      offer.reservedOrderId
      && offer.reservationExpiresAt
      && new Date(offer.reservationExpiresAt) > new Date()
    );
    const redeemedOrder = !offer.usedAt
      ? await Order.findOne({ "customer.email": normalizeOfferEmail(user.email), appliedCoupons: offer.code }).select("_id createdAt").lean()
      : null;
    return res.status(200).json({
      success: true,
      data: {
        code: offer.claimedAt ? offer.code : null,
        status: offer.usedAt || redeemedOrder ? "used" : isReserved ? "reserved" : "available",
        claimed: Boolean(offer.claimedAt),
        issuedAt: offer.createdAt,
        usedAt: offer.usedAt || redeemedOrder?.createdAt || null
      }
    });
  } catch (error) {
    console.error("GET_MY_REPEAT_ORDER_OFFER_ERROR:", error);
    return res.status(500).json({ success: false, message: "Could not load your offers." });
  }
};

export const claimMyRepeatOrderOffer = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("email").lean();
    if (!user?.email) return res.status(404).json({ success: false, message: "No offer is available for this account." });

    const email = normalizeOfferEmail(user.email);
    let offer = await RepeatOrderOffer.findOneAndUpdate(
      { email, claimedAt: null },
      { $set: { claimedAt: new Date() } },
      { new: true }
    ).select("code usedAt reservedOrderId reservationExpiresAt createdAt");

    if (!offer) {
      offer = await RepeatOrderOffer.findOne({ email })
        .select("code usedAt reservedOrderId reservationExpiresAt createdAt");
    }
    if (!offer) return res.status(404).json({ success: false, message: "No offer is available for this account." });

    const isReserved = Boolean(
      offer.reservedOrderId
      && offer.reservationExpiresAt
      && new Date(offer.reservationExpiresAt) > new Date()
    );
    return res.status(200).json({
      success: true,
      data: {
        code: offer.code,
        status: offer.usedAt ? "used" : isReserved ? "reserved" : "available",
        claimed: true,
        issuedAt: offer.createdAt,
        usedAt: offer.usedAt
      }
    });
  } catch (error) {
    console.error("CLAIM_MY_REPEAT_ORDER_OFFER_ERROR:", error);
    return res.status(500).json({ success: false, message: "Could not claim your offer." });
  }
};

export const getMyOrders = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    
    const user = await User.findById(req.user.id).select("email isEmailVerified").lean();
    
    const queryConditions = [{ userId: req.user.id }];
    
    if (user?.isEmailVerified && user.email && user.email.trim()) {
      const cleanEmail = user.email.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      queryConditions.push({ "customer.email": new RegExp(`^${cleanEmail}$`, "i") });
    }
    
    const filter = { $or: queryConditions };

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter)
    ]);

    // Order items keep an image snapshot, but replacing a product image can
    // remove that Cloudinary asset. Prefer the current catalogue image so old
    // orders still show their product photo in the account delivery details.
    const productIds = [...new Set(orders.flatMap(order => (order.items || [])
      .map(item => String(item.productId || "").split("__")[0])
      .filter(id => /^[a-f\d]{24}$/i.test(id))))];
    const products = productIds.length
      ? await SimpleProduct.find({ _id: { $in: productIds } }).select("_id name imagepath").lean()
      : [];
    const productsById = new Map(products.map(product => [String(product._id), product]));
    const productsByName = new Map(products.map(product => [String(product.name || "").trim().toLowerCase(), product]));
    const ordersWithCurrentImages = orders.map(order => ({
      ...order,
      items: (order.items || []).map(item => {
        const productId = String(item.productId || "").split("__")[0];
        const product = productsById.get(productId)
          || productsByName.get(String(item.name || "").trim().toLowerCase());
        return product?.imagepath ? { ...item, image: product.imagepath } : item;
      })
    }));

    return res.status(200).json({ 
      success: true, 
      data: ordersWithCurrentImages, 
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } 
    });
  } catch (error) {
    console.error("GET_MY_ORDERS_ERROR:", error);
    return res.status(500).json({ success: false, message: "Could not load your orders." });
  }
};

// Public lookup by Razorpay Order/Payment ID or COD Order reference — both are long random
// tokens, so an exact match on either is safe without requiring a second secret.
export const isValidTrackingIdentifier = (identifier) =>
  /^(?:order|pay|cod|cod_pay_cod)_[A-Za-z0-9_]+$/.test(String(identifier || "").trim());

export const trackOrder = async (req, res) => {
  try {
    const rawIdentifier = req.query.orderId || req.query.trackingId || req.query.query || req.params.query || "";
    const identifier = String(rawIdentifier).trim();
    if (!isValidTrackingIdentifier(identifier)) {
      return res.status(400).json({ success: false, message: "Enter a valid Order ID or Payment ID." });
    }

    const searchConditions = [
      { razorpayOrderId: identifier },
      { razorpayPaymentId: identifier }
    ];

    const order = await Order.findOne({ $or: searchConditions })
      .select("razorpayOrderId orderStatus paymentStatus trackingNumber courierLink expectedDeliveryDate createdAt")
      .lean();

    if (!order) {
      return res.status(404).json({ success: false, message: "No active order found matching this Tracking ID or Order ID." });
    }

    return res.status(200).json({ success: true, data: order });
  } catch {
    return res.status(500).json({ success: false, message: "Could not look up this order." });
  }
};

export const getBuyAgainProducts = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("email isEmailVerified").lean();
    const queryConditions = [{ userId: req.user.id }];
    
    if (user?.isEmailVerified && user.email && user.email.trim()) {
      const cleanEmail = user.email.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      queryConditions.push({ "customer.email": new RegExp(`^${cleanEmail}$`, "i") });
    }

    const filter = {
      $or: queryConditions,
      paymentStatus: { $in: ["paid", "delivered", "processing", "packed", "shipped"] }
    };

    const orders = await Order.find(filter).sort({ createdAt: -1 }).lean();

    const productMap = new Map();
    for (const order of orders) {
      for (const item of (order.items || [])) {
        const pId = String(item.productId || item.id || "").split("__")[0];
        const key = pId || item.name;
        if (key && !productMap.has(key)) {
          productMap.set(key, {
            productId: pId,
            name: item.name,
            variant: item.variant || item.size || "Standard",
            price: item.price || item.unitPrice || 0,
            image: item.image || item.imageUrl || "/static/placeholder.png",
            lastOrderedAt: order.createdAt
          });
        }
      }
    }

    const purchasedList = Array.from(productMap.values());
    const catalogProducts = await SimpleProduct.find({}).lean();
    
    const result = purchasedList.map(item => {
      const match = catalogProducts.find(p => String(p._id) === item.productId || String(p.name || "").toLowerCase() === String(item.name || "").toLowerCase());
      if (match) {
        return {
          ...match,
          lastOrderedAt: item.lastOrderedAt,
          preferredVariant: item.variant
        };
      }
      return item;
    });

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("GET_BUY_AGAIN_ERROR:", error);
    return res.status(500).json({ success: false, message: "Could not load buy again items." });
  }
};
