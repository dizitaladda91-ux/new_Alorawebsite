// Ignore stock values until the inventory management workflow is ready.
export const inventoryTrackingEnabled = () =>
  String(process.env.INVENTORY_MANAGEMENT_READY || "").trim().toLowerCase() === "true"
  && String(process.env.INVENTORY_TRACKING_ENABLED || "").trim().toLowerCase() === "true";
