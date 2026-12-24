import User from "../models/userAuth.models.js";
import Lead from "../models/lead.models.js";
import PendingRegistration from "../models/pendingRegistration.models.js";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import nodemailer from "nodemailer";
import { sanitizePlainText } from "../services/contentSanitizer.service.js";
import { getTokenFromRequest, verifyAuthToken } from "../middlewares/auth.middleware.js";
import { createSession, getSessionTtlSeconds, revokeAllUserSessions, revokeSession, touchSession } from "../services/session.service.js";

const authCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL),
  sameSite: "lax",
  path: "/",
  maxAge: 24 * 60 * 60 * 1000
};

const generateToken = (id, role, sid) => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  const rawExpires = process.env.JWT_EXPIRES_IN || process.env.JWT_EXPIRE || process.env.JWT_EXPIRES;
  let expiresIn = '1d';
  if (rawExpires && String(rawExpires).trim()) {
    const cleaned = String(rawExpires).trim();
    if (!isNaN(cleaned)) {
      expiresIn = Number(cleaned);
    } else if (/^\d+[smhdw]$/i.test(cleaned)) {
      expiresIn = cleaned;
    }
  }

  return jwt.sign({ id, role, ...(sid ? { sid } : {}) }, process.env.JWT_SECRET, { expiresIn, issuer: "alora-radiance", audience: "alora-web" });
};

export const requiresTwoFactor = (user) => user.role === "user";
export const requiresEmailVerification = (user) => user.role === "user";
const TWO_FACTOR_OTP_TTL_MS = 5 * 60 * 1000;

const completeLogin = async (res, user, req = null, extra = {}) => {
  const session = await createSession({
    userId: user._id,
    role: user.role,
    email: user.email,
    userAgent: req?.headers?.["user-agent"] || "",
    ip: req?.ip || "",
    ttlSeconds: getSessionTtlSeconds()
  });
  const token = generateToken(user._id, user.role, session.sid);
  res.cookie("token", token, authCookieOptions);

  return res.status(200).json({
    success: true,
    message: "Login successful!",
    ...extra,
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      address: user.address,
      role: user.role,
      isEmailVerified: user.isEmailVerified
    }
  });
};

const configuredStaffAccounts = () => [
  { email: process.env.ADMIN_EMAIL || process.env.Admin_login_mail, password: process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD_login, role: "admin", name: "Alora Admin" },
  { email: process.env.Admin_login_mail, password: process.env.ADMIN_PASSWORD_login || process.env.ADMIN_PASSWORD, role: "admin", name: "Alora Admin" },
  { email: process.env.SEO_EMAIL, password: process.env.SEO_PASSWORD, role: "seoadmin", name: "Alora SEO" }
].filter(({ email, password }) => String(email || "").trim() && String(password || "").trim());

const hasMatchingConfiguredPassword = (candidate, configured) => {
  const candidateBuffer = Buffer.from(String(candidate || ""));
  const configuredBuffer = Buffer.from(String(configured || ""));
  return candidateBuffer.length === configuredBuffer.length
    && crypto.timingSafeEqual(candidateBuffer, configuredBuffer);
};

const findConfiguredStaffUser = async (email, password) => {
  const account = configuredStaffAccounts().find(({ email: configuredEmail, password: configuredPassword }) =>
    String(configuredEmail).trim().toLowerCase() === email
    && hasMatchingConfiguredPassword(password, configuredPassword)
  );

  if (!account) return null;

  let user = await User.findOne({ email });
  if (user) {
    if (user.role !== account.role || !(await user.comparePassword(account.password))) {
      user.role = account.role;
      user.password = password;
      await user.save();
    }
    return user;
  }

  const staffPhone = `staff-${crypto.createHash("sha256").update(email).digest("hex").slice(0, 20)}`;
  user = await User.create({
    name: account.name,
    email,
    password,
    phone: staffPhone,
    role: account.role
  });
  return user;
};

let cachedTransporter = null;
const getTransporter = () => {
  const user = String(process.env.EMAIL_USER || "").trim();
  const smtpHost = String(process.env.SMTP_HOST || "").trim();
  const pass = smtpHost
    ? String(process.env.EMAIL_PASS || "").trim()
    : String(process.env.EMAIL_PASS || "").replace(/\s+/g, "").trim();
  if (!user || !pass) return null;
  if (!cachedTransporter) {
    if (smtpHost) {
      const port = Number.parseInt(process.env.SMTP_PORT || "587", 10) || 587;
      const secure = String(process.env.SMTP_SECURE || (port === 465 ? "true" : "false")).trim().toLowerCase() === "true";
      cachedTransporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure,
        pool: true,
        maxConnections: 3,
        auth: { user, pass }
      });
    } else {
      cachedTransporter = nodemailer.createTransport({
        service: "gmail",
        pool: true,
        maxConnections: 3,
        auth: { user, pass }
      });
    }
  }
  return cachedTransporter;
};

const getAuthFromHeader = () => {
  const smtpHost = String(process.env.SMTP_HOST || "").trim();
  const fromAddr = String(process.env.EMAIL_FROM || (smtpHost ? "no-reply@aloraradiance.com" : process.env.EMAIL_USER) || "").trim();
  return `"Alora Radiance" <${fromAddr}>`;
};

const getAuthReplyTo = () => String(process.env.EMAIL_REPLY_TO || "info@aloraradiance.com").trim();

export const getPasswordResetRecipient = (user) => String(user?.email || "").trim().toLowerCase();

export const generateVerificationToken = () => {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return { rawToken, hashedToken, expiresAt };
};

export const generate6DigitOtp = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

export const buildVerificationUrl = (rawToken, req, clientUrl = process.env.CLIENT_URL) => {
  const reqBase = req && typeof req.get === "function" ? `${req.protocol || "https"}://${req.get("host")}` : "";
  const configuredUrl = String(clientUrl || reqBase || "").trim().replace(/\/+$/, "");
  const baseUrl = configuredUrl || "https://www.aloraradiance.com";
  return `${baseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
};

export const getVerificationEmailFailureMessage = (error) => {
  if (error?.code === "EAUTH" || error?.responseCode === 535) {
    return "Gmail rejected the sender login. Set EMAIL_PASS to a Google App Password generated for that same account, then redeploy the backend.";
  }
  if (error?.code === "EMAIL_CONFIG_MISSING") {
    return "Email delivery is not configured. Set EMAIL_USER and EMAIL_PASS in the backend deployment settings, then redeploy.";
  }
  return "Verification email could not be sent right now. Please try again later.";
};

export const send2FAOtpEmail = async (userEmail, userName, otpCode) => {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn("EMAIL_USER or EMAIL_PASS not configured. Skipping 2FA OTP email.");
    return false;
  }

  const mailOptions = {
    from: getAuthFromHeader(),
    replyTo: getAuthReplyTo(),
    to: userEmail,
    subject: `Your Login Code: ${otpCode} - Alora Radiance`,
    text: `Hi ${userName || "Customer"},\n\nYour Alora Radiance login OTP is: ${otpCode}\nValid for 10 minutes.\n\nIf you did not request this login, please ignore this email.\n\nAlora Radiance`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #F2EBDA; color: #3B2418; margin: 0; padding: 20px; }
          .container { max-width: 520px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E8DEC8; border-radius: 16px; overflow: hidden; }
          .header { background: #3B2418; padding: 24px 20px; text-align: center; }
          .header h1 { margin: 0; font-size: 20px; letter-spacing: 2px; text-transform: uppercase; font-weight: 700; color: #F2EBDA; }
          .header p { margin: 4px 0 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #D98E2B; }
          .content { padding: 30px 24px; text-align: center; line-height: 1.6; }
          .content h2 { color: #3B2418; font-size: 19px; margin: 0 0 10px 0; font-weight: 600; }
          .content p { color: #555550; font-size: 14px; margin: 0 0 20px 0; }
          .otp-code { background: #F2EBDA; border: 2px dashed #3B2418; border-radius: 12px; padding: 16px 24px; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #3B2418; font-family: monospace; display: inline-block; margin: 0 auto 20px auto; }
          .footer { background: #F2EBDA; padding: 16px; text-align: center; font-size: 11px; color: #3B2418; border-top: 1px solid #E8DEC8; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>ALORA RADIANCE</h1>
            <p>Two-Factor Authentication</p>
          </div>
          <div class="content">
            <h2>Your Login Verification Code</h2>
            <p>Hello ${userName || "User"},<br>Enter this 6-digit one-time code to complete your login to your Alora Radiance account:</p>
            <div class="otp-code">${otpCode}</div>
            <p style="font-size: 13px; color: #666; margin: 0;">This code is valid for <strong>5 minutes</strong> and can only be used once. Never share this code with anyone.</p>
          </div>
          <div class="footer">
            <p style="margin: 0;">&copy; ${new Date().getFullYear()} Alora Radiance. All rights reserved.</p>
          </div>
        </div>
      </body>
      </html>
    `
  };

  const info = await transporter.sendMail(mailOptions);
  return Boolean(info?.messageId);
};

export const sendVerificationEmail = async (user, rawToken, req) => {
  const transporter = getTransporter();
  if (!transporter) {
    const error = new Error("EMAIL_USER or EMAIL_PASS not configured.");
    error.code = "EMAIL_CONFIG_MISSING";
    throw error;
  }

  const verifyUrl = buildVerificationUrl(rawToken, req);
  const userName = user.name || "Valued Customer";

  const mailOptions = {
    from: getAuthFromHeader(),
    replyTo: getAuthReplyTo(),
    to: user.email,
    subject: `Verify Your Email Address - Alora Radiance`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #F2EBDA; color: #3B2418; margin: 0; padding: 20px; }
          .container { max-width: 580px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E8DEC8; border-radius: 16px; overflow: hidden; }
          .header { background: #3B2418; padding: 30px 20px; text-align: center; color: #F2EBDA; }
          .header h1 { margin: 0; font-size: 24px; letter-spacing: 2px; text-transform: uppercase; font-weight: 700; color: #F2EBDA; }
          .header p { margin: 5px 0 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #D98E2B; }
          .content { padding: 35px 30px; line-height: 1.6; }
          .content h2 { color: #3B2418; font-size: 20px; margin-top: 0; font-weight: 600; }
          .content p { color: #555550; font-size: 14px; margin-bottom: 20px; }
          .btn-container { text-align: center; margin: 30px 0; }
          .btn { background-color: #E8A33D; color: #2B1E16 !important; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 13px; letter-spacing: 1px; text-transform: uppercase; display: inline-block; }
          .footer { background: #F2EBDA; padding: 20px; text-align: center; font-size: 11px; color: #3B2418; border-top: 1px solid #E8DEC8; }
          .note { font-size: 12px; color: #3B2418; margin-top: 25px; border-top: 1px dashed #E8DEC8; padding-top: 15px; word-break: break-all; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>ALORA RADIANCE</h1>
            <p>Luxury Ayurvedic & Botanical Skincare</p>
          </div>
          <div class="content">
            <h2>Welcome, ${userName}!</h2>
            <p>Thank you for creating an account with Alora Radiance. Please verify your email address to confirm your account and receive your verified member badge.</p>
            <div class="btn-container">
              <a href="${verifyUrl}" class="btn" target="_blank">Verify Email Address</a>
            </div>
            <p style="font-size: 13px; color: #666;">This verification link will remain valid for the next <strong>24 hours</strong>.</p>
            <div class="note">
              <p style="margin: 0 0 5px 0;">If the button above does not work, copy and paste this link into your browser:</p>
              <a href="${verifyUrl}" style="color: #205D96; text-decoration: underline;">${verifyUrl}</a>
            </div>
          </div>
          <div class="footer">
            <p style="margin: 0;">&copy; ${new Date().getFullYear()} Alora Radiance. All rights reserved.</p>
          </div>
        </div>
      </body>
      </html>
    `
  };

  const info = await transporter.sendMail(mailOptions);
  return Boolean(info?.messageId);
};

export const register = async (req, res) => {
  try {
    const { name, email, password, phone, address, title, dob, gender } = req.body;

    if (!name || !email || !password || !phone) {
      return res.status(400).json({ message: 'Name, email, password, and phone number are required.' });
    }

    const cleanName = sanitizePlainText(name, 100);
    if (!cleanName) {
      return res.status(400).json({ message: 'Name, email, password, and phone number are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanPhone = phone.trim();

    const existingUser = await User.findOne({
      $or: [{ email: cleanEmail }, { phone: cleanPhone }]
    });

    if (existingUser) {
      if (existingUser.email === cleanEmail) {
        return res.status(400).json({ message: 'User with this email already exists!' });
      }
      if (existingUser.phone === cleanPhone) {
        return res.status(400).json({ message: 'User with this phone number already exists!' });
      }
    }

    const pollSecret = crypto.randomBytes(32).toString("hex");
    const user = await User.create({
      title: title || '',
      name: cleanName,
      email: cleanEmail,
      password,
      phone: cleanPhone,
      address: address || '',
      dob: dob || '',
      gender: gender || '',
      role: 'user',
      isEmailVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
      verificationPollSecretHash: crypto.createHash("sha256").update(pollSecret).digest("hex")
    });
    try {
      await PendingRegistration.deleteOne({ $or: [{ email: cleanEmail }, { phone: cleanPhone }] });
    } catch (pendingCleanupError) {
      console.warn("Could not remove old pending registration:", pendingCleanupError.message);
    }

    try {
      await Lead.findOneAndUpdate(
        { email: cleanEmail },
        { name: cleanName, email: cleanEmail, phone: cleanPhone, source: 'Website Registration', status: 'Contacted' },
        { upsert: true, new: true }
      );
    } catch (leadError) {
      console.warn("Could not sync registered user to leads collection:", leadError.message);
    }

    return completeLogin(res, user, req, { pollSecret });
  } catch (error) {
    console.error("REGISTER_ERROR:", error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
};

export const verifyEmail = async (req, res) => {
  try {
    const token = String(req.query.token || req.body?.token || "").trim();
    if (!token) {
      return res.status(400).json({ success: false, message: "Verification token is required." });
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
    let user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: Date.now() }
    });

    if (user) {
      user.isEmailVerified = true;
      user.emailVerificationToken = null;
      user.emailVerificationExpires = null;
      await user.save();
    } else {
      const pendingRegistration = await PendingRegistration.findOne({
        emailVerificationToken: hashedToken,
        emailVerificationExpires: { $gt: Date.now() }
      });
      if (!pendingRegistration) {
        return res.status(400).json({
          success: false,
          message: "This email verification link is invalid or has expired. Please request a new verification link."
        });
      }

      const cleanName = sanitizePlainText(pendingRegistration.name, 100);
      if (!cleanName) {
        return res.status(400).json({
          success: false,
          message: "Registration name is invalid. Please register again."
        });
      }

      user = new User({
        title: pendingRegistration.title,
        name: cleanName,
        email: pendingRegistration.email,
        password: pendingRegistration.passwordHash,
        phone: pendingRegistration.phone,
        address: pendingRegistration.address,
        dob: pendingRegistration.dob,
        gender: pendingRegistration.gender,
        role: "user",
        isEmailVerified: true
      });
      user.$locals.passwordAlreadyHashed = true;
      await user.save();
      await PendingRegistration.deleteOne({ _id: pendingRegistration._id });

      try {
        await Lead.findOneAndUpdate(
          { email: user.email },
          { name: cleanName, email: user.email, phone: user.phone, source: "Website Registration", status: "Contacted" },
          { upsert: true, new: true }
        );
      } catch (leadError) {
        console.warn("Could not sync verified user to leads collection:", leadError.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Email verified successfully! Your account now has a verified blue tick badge.",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        isEmailVerified: true
      }
    });
  } catch (error) {
    console.error("VERIFY_EMAIL_ERROR:", error);
    return res.status(500).json({ success: false, message: "Server error during verification." });
  }
};

export const resendVerificationEmail = async (req, res) => {
  try {
    const targetEmail = req.user?.id
      ? null 
      : String(req.body?.email || "").toLowerCase().trim();

    let user;
    let pendingRegistration;
    if (req.user?.id) {
      user = await User.findOne({ _id: req.user.id, role: "user" });
    } else if (targetEmail) {
      user = await User.findOne({ email: targetEmail, role: "user" });
    }

    if (!user && targetEmail) {
      pendingRegistration = await PendingRegistration.findOne({ email: targetEmail });
    }

    if (!user && !pendingRegistration) {
      return res.status(404).json({ success: false, message: "User account not found." });
    }

    if (user?.isEmailVerified) {
      return res.status(400).json({ success: false, message: "Your email is already verified." });
    }

    const { rawToken, hashedToken, expiresAt } = generateVerificationToken();
    const verificationTarget = user || pendingRegistration;
    verificationTarget.emailVerificationToken = hashedToken;
    verificationTarget.emailVerificationExpires = expiresAt;
    await verificationTarget.save();

    try {
      const emailSent = await sendVerificationEmail(verificationTarget, rawToken, req);
      if (!emailSent) {
        return res.status(503).json({
          success: false,
          message: "Verification email could not be sent right now. Please try again later."
        });
      }
    } catch (mailErr) {
      console.warn("Could not send verification email on resend:", {
        message: mailErr.message,
        code: mailErr.code,
        responseCode: mailErr.responseCode,
        command: mailErr.command
      });
      return res.status(503).json({
        success: false,
        message: getVerificationEmailFailureMessage(mailErr)
      });
    }

    return res.status(200).json({
      success: true,
      message: "Verification email has been sent! Please check your inbox."
    });
  } catch (error) {
    console.error("RESEND_VERIFICATION_ERROR:", error);
    return res.status(500).json({ success: false, message: "Could not send verification email." });
  }
};

export const pollVerificationStatus = async (req, res) => {
  try {
    const email = String(req.body?.email || req.query?.email || "").toLowerCase().trim();
    const pollSecret = String(req.body?.pollSecret || "");
    if (!email) {
      return res.status(400).json({ success: false, verified: false, message: "Email is required." });
    }
    if (!/^[a-f0-9]{64}$/i.test(pollSecret)) {
      return res.status(401).json({ success: false, verified: false, message: "Verification session is invalid." });
    }

    const user = await User.findOne({ email, role: "user" }).select("isEmailVerified +verificationPollSecretHash");
    if (!user) {
      return res.status(404).json({ success: false, verified: false, message: "Account not found." });
    }

    const providedHash = crypto.createHash("sha256").update(pollSecret).digest();
    const storedHash = /^[a-f0-9]{64}$/i.test(user.verificationPollSecretHash || "")
      ? Buffer.from(user.verificationPollSecretHash, "hex")
      : Buffer.alloc(0);
    if (storedHash.length !== providedHash.length || !crypto.timingSafeEqual(providedHash, storedHash)) {
      return res.status(401).json({ success: false, verified: false, message: "Verification session is invalid." });
    }

    if (!user.isEmailVerified) {
      return res.status(200).json({ success: true, verified: false, message: "Waiting for email verification." });
    }

    return res.status(200).json({
      success: true,
      verified: true,
      message: "Email verified successfully. You can now log in."
    });
  } catch (error) {
    console.error("POLL_VERIFICATION_ERROR:", error);
    return res.status(500).json({ success: false, verified: false, message: "Server error during verification polling." });
  }
};

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();

    let user = await findConfiguredStaffUser(cleanEmail, password);
    if (!user) {
      user = await User.findOne({ email: cleanEmail });
      if (!user || !(await user.comparePassword(password))) {
        user = null;
      }
    }

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (requiresTwoFactor(user) && !user.isEmailVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email address before logging in.'
      });
    }

    if (!requiresTwoFactor(user)) {
      return await completeLogin(res, user, req);
    }

    const otp = generate6DigitOtp();
    const hashedOtp = crypto.createHash("sha256").update(otp).digest("hex");
    user.twoFactorOtp = hashedOtp;
    user.twoFactorOtpExpires = new Date(Date.now() + TWO_FACTOR_OTP_TTL_MS);
    await user.save();

    try {
      await send2FAOtpEmail(user.email, user.name, otp);
    } catch (mailErr) {
      console.error("2FA OTP Email send error:", mailErr.message);
    }

    return res.status(200).json({
      success: true,
      require2FA: true,
      email: cleanEmail,
      message: 'A 6-digit verification code has been sent to your email.'
    });
  } catch (error) {
    console.error("LOGIN_ERROR:", error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
};

export const verify2FA = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and verification code are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanOtp = String(otp).trim();

    const hashedOtp = crypto.createHash("sha256").update(cleanOtp).digest("hex");

    const user = await User.findOneAndUpdate({
      email: cleanEmail,
      role: "user",
      isEmailVerified: true,
      twoFactorOtp: hashedOtp,
      twoFactorOtpExpires: { $gt: new Date() }
    }, {
      $set: { twoFactorOtp: null, twoFactorOtpExpires: null }
    }, { new: true });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification code. Please check your code or request a new one.'
      });
    }

    return await completeLogin(res, user, req);
  } catch (error) {
    console.error("VERIFY_2FA_ERROR:", error);
    return res.status(500).json({ success: false, message: 'Server error during 2FA verification.' });
  }
};

export const resend2FAOtp = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail, role: "user" });

    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }

    const otp = generate6DigitOtp();
    const hashedOtp = crypto.createHash("sha256").update(otp).digest("hex");

    user.twoFactorOtp = hashedOtp;
    user.twoFactorOtpExpires = new Date(Date.now() + TWO_FACTOR_OTP_TTL_MS);
    await user.save();

    try {
      await send2FAOtpEmail(user.email, user.name, otp);
    } catch (mailErr) {
      console.error("Resend 2FA Email error:", mailErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'A new 6-digit verification code has been sent to your email.'
    });
  } catch (error) {
    console.error("RESEND_2FA_ERROR:", error);
    return res.status(500).json({ success: false, message: 'Could not resend verification code.' });
  }
};

export const logout = async (req, res) => {
  try {
    const token = getTokenFromRequest(req);
    if (token && process.env.JWT_SECRET) {
      const claims = verifyAuthToken(token);
      if (claims?.sid) {
        await revokeSession(claims.sid);
      }
    }
  } catch {
    // Clear cookie even if token is already expired/malformed
  }
  res.clearCookie("token", {
    httpOnly: true,
    secure: authCookieOptions.secure,
    sameSite: authCookieOptions.sameSite,
    path: "/"
  });
  res.clearCookie("token");
  res.status(200).json({ success: true, message: "Logged out successfully" });
};

export const getSession = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(200).json({ success: true, authenticated: false, user: null });
    }

    const { id, sid } = req.user;
    if (sid) {
      await touchSession(sid);
    }

    const user = await User.findById(id).select("name email phone address role title dob gender wishlist isEmailVerified createdAt").lean();
    if (!user) {
      res.clearCookie("token");
      return res.status(200).json({ success: true, authenticated: false, user: null });
    }
    if (user.role !== req.user.role) {
      res.clearCookie("token");
      return res.status(200).json({ success: true, authenticated: false, user: null });
    }

    return res.status(200).json({ success: true, authenticated: true, user });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not load session." });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const updateData = {};
    if (body.title !== undefined) updateData.title = String(body.title || '').trim();
    if (body.name !== undefined && String(body.name).trim()) updateData.name = String(body.name).trim();
    if (body.phone !== undefined && String(body.phone).trim()) updateData.phone = String(body.phone).trim();
    if (body.dob !== undefined) updateData.dob = String(body.dob || '').trim();
    if (body.gender !== undefined) updateData.gender = String(body.gender || '').trim();
    if (body.address !== undefined) updateData.address = String(body.address || '').trim();

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ success: false, message: "No profile details were provided." });
    }

    if (updateData.phone) {
      const existingPhone = await User.findOne({ phone: updateData.phone, _id: { $ne: req.user.id } });
      if (existingPhone) {
        return res.status(400).json({ success: false, message: "Phone number already registered with another account." });
      }
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updateData },
      { returnDocument: 'after', runValidators: true }
    ).select("name email phone address role title dob gender wishlist isEmailVerified createdAt").lean();

    if (!user) {
      return res.status(404).json({ success: false, message: "Account not found." });
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      user
    });
  } catch (error) {
    console.error("UPDATE_PROFILE_ERROR:", error);
    res.status(500).json({ success: false, message: 'Could not update profile.' });
  }
};

export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const accountEmail = String(email || req.body.accountEmail || "").trim().toLowerCase();

    if (!accountEmail) return res.status(400).json({ message: "Please enter your account email address." });

    const transporter = getTransporter();
    if (!transporter) {
      const error = new Error("Email sender credentials are not configured.");
      error.code = "EMAIL_CONFIG_MISSING";
      return res.status(503).json({ message: getVerificationEmailFailureMessage(error) });
    }

    const user = await User.findOne({ email: accountEmail });
    if (!user) {
      return res.status(200).json({ message: "If an account with this email is registered, a password reset link has been sent." });
    }

    const resetTokenRaw = crypto.randomBytes(32).toString("hex");

    user.resetToken = crypto.createHash("sha256").update(resetTokenRaw).digest("hex");
    user.resetTokenExpiry = Date.now() + 15 * 60 * 1000;

    await user.save();

    const clientUrl = String(process.env.CLIENT_URL || "https://www.aloraradiance.com").replace(/\/+$/, "");
    const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(resetTokenRaw)}`;

    const mailOptions = {
      from: getAuthFromHeader(),
      replyTo: getAuthReplyTo(),
      to: getPasswordResetRecipient(user),
      subject: `Password Reset Request for Account (${accountEmail}) - Alora Radiance`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #3B2418; background-color: #F2EBDA;">
          <h2 style="color: #3B2418;">Password Reset Request</h2>
          <p>A password reset link was requested for account email: <strong>${accountEmail}</strong>.</p>
          <p>Click the button below to set a new password:</p>
          <a href="${resetUrl}" style="background-color: #E8A33D; color: #2B1E16; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin: 15px 0;">Reset Password</a>
          <p style="font-size: 12px; color: #3B2418;">This link is valid for 15 minutes only.</p>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    res.status(200).json({ 
      success: true, 
      message: "If an account with this email is registered, a password reset link has been sent."
    });

  } catch (error) {
    console.error("FORGOT_PASSWORD_ERROR:", {
      code: error?.code,
      responseCode: error?.responseCode,
      command: error?.command
    });
    const authRejected = error?.code === "EAUTH" || error?.responseCode === 535;
    const configMissing = error?.code === "EMAIL_CONFIG_MISSING";
    const message = authRejected || configMissing
      ? getVerificationEmailFailureMessage(error)
      : "Password reset email could not be sent right now. Please try again later.";
    res.status(configMissing ? 503 : authRejected ? 502 : 500).json({ message });
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res.status(400).json({ message: "Reset token and new password are required." });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters long." });
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const user = await User.findOne({
      resetToken: hashedToken,
      resetTokenExpiry: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({ message: "This reset link is invalid or has expired." });
    }

    user.password = newPassword;
    user.resetToken = null;
    user.resetTokenExpiry = null;

    await user.save();
    await revokeAllUserSessions(user._id);

    res.status(200).json({ success: true, message: "Your password has been updated successfully. You can now sign in." });

  } catch (error) {
    console.error("RESET_PASSWORD_ERROR:", error);
    res.status(500).json({ success: false, message: "Server error." });
  }
};
