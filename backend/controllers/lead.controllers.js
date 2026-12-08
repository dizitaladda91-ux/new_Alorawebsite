import Lead from '../models/lead.models.js';
import { sanitizePlainText } from "../services/contentSanitizer.service.js";

// 1. New Lead Save Karna (Only Name & Email)
export const createLead = async (req, res) => {
    try {
        const name = sanitizePlainText(req.body.name, 100);
        const email = sanitizePlainText(req.body.email, 254).toLowerCase();
        const phone = sanitizePlainText(req.body.phone, 20);
        const address = sanitizePlainText(req.body.address, 500);
        const source = sanitizePlainText(req.body.source, 50) || 'website';
        const isNewsletter = source.toLowerCase() === 'newsletter';

        // Email format check
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!email || !emailRegex.test(email)) {
            return res.status(400).json({ error: "Please enter a valid email address." });
        }

        // Validation checking (name is optional for email-only newsletter signups)
        if (!isNewsletter && !name) {
            return res.status(400).json({ error: "Both name and email are required." });
        }

        if (isNewsletter) {
            await Lead.findOneAndUpdate(
                { email, source: 'newsletter' },
                { $set: { name: name || 'Subscriber', email, source: 'newsletter' } },
                { upsert: true, new: true }
            );
            return res.status(200).json({ success: true, message: "Thank you for subscribing to Alora Radiance updates." });
        }

        // Checkout details are captured before payment, so abandoned checkouts
        // are still visible to the sales team as leads.
        const newLead = new Lead({ name, email, phone, address, source });
        await newLead.save();

        res.status(201).json({ success: true, message: "Lead successfully saved!" });
    } catch (error) {
        console.error("Lead submission error:", error);
        res.status(500).json({ error: "Server error, please try again later." });
    }
};

// 2. Admin Panel par saari Leads fetch karna
export const getAllLeads = async (req, res) => {
    try {
        const leads = await Lead.find().sort({ createdAt: -1 });
        res.status(200).json({ 
            success: true, 
            data: leads 
        });
    } catch (error) {
        console.error('Lead request failed:', error);
        res.status(500).json({ success: false, message: 'Could not process the request.' });
    }
};
