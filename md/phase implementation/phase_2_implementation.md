# Phase 2 Implementation Guide: OTP Verification, Welcome Emails, Google OAuth & Profile

> **Scope:** Implements **Phase 2** of [backend_v2_roadmap.md](../backend_v2_roadmap.md) across `packages/db` and `apps/backend`.  
> Every file includes **why it exists**, **what it changes**, and **complete TypeScript code** compatible with `strict: true`, `verbatimModuleSyntax: true`, `noUncheckedIndexedAccess: true`, and **Express 5**.

---

## Table of Contents
1. [What Phase 2 Adds & Why](#1-what-phase-2-adds--why)
2. [Packages & Environment Setup](#2-packages--environment-setup)
3. [File Map (Created vs. Edited)](#3-file-map-created-vs-edited)
4. [Step 1 — Database Updates (`packages/db`)](#4-step-1--database-updates-packagesdb)
   - [EDIT: `packages/db/prisma/schema.prisma`](#edit-packagesdbprismaschemaprisma)
5. [Step 2 — Config, Mailer, OTP & Schemas (`apps/backend/src/`)](#5-step-2--config-mailer-otp--schemas-appsbackendsrc)
   - [EDIT: `apps/backend/src/config/env.ts`](#edit-appsbackendsrcconfigenvts)
   - [EDIT: `apps/backend/src/middleware/rateLimiter.ts`](#edit-appsbackendsrcmiddlewareratelimiterts)
   - [CREATE: `apps/backend/src/lib/mailer.ts`](#create-appsbackendsrclibmailerts)
   - [CREATE: `apps/backend/src/lib/otp.ts`](#create-appsbackendsrclibotpts)
   - [EDIT: `apps/backend/src/schemas/index.ts`](#edit-appsbackendsrcschemasindexts)
6. [Step 3 — Auth, Google OAuth & Profile Routes (`apps/backend`)](#6-step-3--auth-google-oauth--profile-routes-appsbackend)
   - [EDIT: `apps/backend/src/routes/auth.ts`](#edit-appsbackendsrcroutesauthts)
   - [CREATE: `apps/backend/src/routes/profile.ts`](#create-appsbackendsrcroutesprofilets)
   - [EDIT: `apps/backend/index.ts`](#edit-appsbackendindexts)
7. [Verification Checklist](#7-verification-checklist)

---

## 1. What Phase 2 Adds & Why

| Feature | How It Works |
| :--- | :--- |
| **Email + OTP Signup** | `POST /signup` creates an unverified user, hashes & stores a 6-digit OTP (`10m` expiry), and emails it—blocking login until `POST /verify-otp` succeeds. |
| **Welcome Emails** | Automatically sent once when a user verifies their signup OTP **or** signs in with Google for the very first time. |
| **Dev-Friendly Mailer** | Uses **Nodemailer (SMTP)** (e.g., Gmail App Password / Brevo / Mailtrap), and gracefully prints the OTP + email content to the console in local dev if `SMTP_USER` / `SMTP_PASS` aren't configured yet. |
| **Google OAuth (`POST /auth/google`)** | Verifies Google ID tokens via `google-auth-library`, links existing email accounts or creates a verified `User` (with optional `password: null`), and issues Access + Refresh tokens. |
| **Forgot / Reset Password** | Reuses `OtpCode` (`PASSWORD_RESET`), enforces max 5 attempts, updates password hash, and revokes all active `RefreshToken` sessions. |
| **User Profile (`GET /me`, `PATCH /me`)** | Lets the logged-in user fetch their profile (`name`, `email`, `avatarUrl`, `isVerified`) and update display details. |

---

## 2. Packages & Environment Setup

Install `nodemailer`, `@types/nodemailer`, and `google-auth-library` inside `apps/backend`:

```bash
cd apps/backend
bun add nodemailer google-auth-library
bun add -d @types/nodemailer
```

Add the Phase 2 environment variables to `apps/backend/.env`:

```env
# Email via SMTP (Leave SMTP_USER/SMTP_PASS empty in local dev to print OTPs to terminal)
# Example for Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_PASS=<16-char Google App Password>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
EMAIL_FROM=FlowBoard <noreply@flowboard.local>

# Google OAuth (From Google Cloud Console -> OAuth 2.0 Client ID)
GOOGLE_CLIENT_ID=your_google_client_id.apps.googleusercontent.com
```

---

## 3. File Map (Created vs. Edited)

```text
packages/db/
└── prisma/schema.prisma                  [EDIT] User OAuth/verified fields + OtpCode model + OtpPurpose enum

apps/backend/
├── index.ts                              [EDIT] Ensure Phase 1 middleware is active + mount profileRoutes
└── src/
    ├── config/env.ts                     [EDIT] Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, GOOGLE_CLIENT_ID
    ├── middleware/rateLimiter.ts         [EDIT] Add strict otpLimiter (5 requests / 15m)
    ├── lib/
    │   ├── mailer.ts                     [CREATE] Nodemailer SMTP sender + console fallback in dev + HTML templates
    │   └── otp.ts                        [CREATE] 6-digit OTP generator, hashing, attempt limits, expiry check
    ├── schemas/index.ts                  [EDIT] Add OTP, Google OAuth, password reset & profile Zod schemas
    └── routes/
        ├── auth.ts                       [EDIT] Upgrade /signup, /signin + add /verify-otp, /resend-otp, /auth/google, /forgot-password, /reset-password
        └── profile.ts                    [CREATE] GET /me and PATCH /me
```

---

## 4. Step 1 — Database Updates (`packages/db`)

### EDIT: `packages/db/prisma/schema.prisma`

**Why:**
- `User.password` becomes optional (`String?`) so Google OAuth users don't require a password.
- Adds `googleId`, `avatarUrl`, and `isVerified` on `User`.
- Adds `OtpCode` to store SHA-256 hashed 6-digit OTPs with expiration and brute-force attempt tracking.

Update `model User` and add `enum OtpPurpose` + `model OtpCode`:

```prisma
enum OtpPurpose {
  SIGNUP_VERIFY
  PASSWORD_RESET
}

model User {
  id            String         @id @default(cuid())
  email         String         @unique
  name          String?
  password      String?
  googleId      String?        @unique
  avatarUrl     String?
  isVerified    Boolean        @default(false)
  memberships   Membership[]
  comments      Comment[]
  refreshTokens RefreshToken[]
  createdAt     DateTime       @default(now())
  updatedAt     DateTime       @updatedAt
}

// ... keep Organization, Membership, Board, Section, Issue, Comment, RefreshToken ...

model OtpCode {
  id        String     @id @default(cuid())
  email     String
  codeHash  String
  purpose   OtpPurpose
  attempts  Int        @default(0)
  expiresAt DateTime
  createdAt DateTime   @default(now())

  @@index([email, purpose])
}
```

Apply the migration and regenerate Prisma Client:

```bash
bun run --cwd packages/db migrate --name add_oauth_and_otp
```

> [!NOTE]
> If you already created test users during Phase 1, they will have `isVerified = false` by default after this migration. Either test with a fresh signup + OTP or verify old test users once in Neon SQL Editor: `UPDATE "User" SET "isVerified" = true;`.

---

## 5. Step 2 — Config, Mailer, OTP & Schemas (`apps/backend/src/`)

### EDIT: `apps/backend/src/config/env.ts`

**Why:** Adds SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`) and `GOOGLE_CLIENT_ID` cleanly to your central config.

```typescript
function getRequiredSecret(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value && value.length > 0) {
    return value;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return devFallback;
}

export const env = {
  PORT: Number(process.env.PORT) || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  IS_PROD: process.env.NODE_ENV === "production",
  FRONTEND_URL: process.env.FRONTEND_URL || "http://localhost:5173",
  JWT_SECRET: getRequiredSecret("JWT_SECRET", "flowboard_jwt_secret_dev_123"),
  REFRESH_SECRET: getRequiredSecret(
    "REFRESH_SECRET",
    "flowboard_refresh_secret_dev_123"
  ),

  // Phase 2 additions (SMTP + Google OAuth)
  SMTP_HOST: process.env.SMTP_HOST || "smtp.gmail.com",
  SMTP_PORT: Number(process.env.SMTP_PORT) || 587,
  SMTP_USER: process.env.SMTP_USER || "",
  SMTP_PASS: process.env.SMTP_PASS || "",
  EMAIL_FROM:
    process.env.EMAIL_FROM ||
    (process.env.SMTP_USER ? `FlowBoard <${process.env.SMTP_USER}>` : "FlowBoard <noreply@flowboard.local>"),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
};
```

---

### EDIT: `apps/backend/src/middleware/rateLimiter.ts`

**Why:** Adds a tighter `otpLimiter` (max 5 OTP requests per 15 minutes per IP) so bots cannot spam your email quota.

```typescript
import rateLimit from "express-rate-limit";

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many auth attempts, please try again later" },
});

// Phase 2: Tighter limit for endpoints that trigger outbound emails
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many OTP requests, please wait 15 minutes" },
});

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests, please slow down" },
});
```

---

### CREATE: `apps/backend/src/lib/mailer.ts`

**Why:** Wraps Nodemailer SMTP transport in clean functions (`sendOtpEmail`, `sendWelcomeEmail`). Works directly with Gmail App Passwords (no domain verification required), and in local dev without `SMTP_USER` / `SMTP_PASS`, logs the email & OTP directly to your terminal.

```typescript
import nodemailer from "nodemailer";
import type { OtpPurpose } from "db";
import { env } from "../config/env";

const hasSmtpConfig = Boolean(env.SMTP_USER && env.SMTP_PASS);

const transporter = hasSmtpConfig
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465, // true for port 465, false for STARTTLS (587)
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    })
  : null;

async function sendEmail(to: string, subject: string, html: string, devNote: string) {
  if (!transporter) {
    if (env.IS_PROD) {
      throw new Error("SMTP_USER and SMTP_PASS are required in production");
    }
    console.log(`\n[DEV MAILER] To: ${to} | Subject: ${subject}\n${devNote}\n`);
    return;
  }

  try {
    await transporter.sendMail({
      from: env.EMAIL_FROM,
      to,
      subject,
      html,
    });
  } catch (err) {
    console.error("SMTP email error:", err);
    throw new Error("Failed to send email");
  }
}

export async function sendOtpEmail(
  to: string,
  otp: string,
  purpose: OtpPurpose
): Promise<void> {
  const isReset = purpose === "PASSWORD_RESET";
  const subject = isReset
    ? "Reset your FlowBoard password"
    : "Verify your FlowBoard email";

  const heading = isReset ? "Password Reset Code" : "Verify Your Email";
  const actionText = isReset
    ? "Use this 6-digit code to reset your FlowBoard password:"
    : "Use this 6-digit code to verify your FlowBoard account:";

  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>${heading}</h2>
      <p>${actionText}</p>
      <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #f4f4f5; border-radius: 8px; display: inline-block;">
        ${otp}
      </div>
      <p style="color: #71717a; font-size: 13px; margin-top: 16px;">
        This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.
      </p>
    </div>
  `;

  await sendEmail(to, subject, html, `OTP Code (${purpose}): ${otp}`);
}

export async function sendWelcomeEmail(
  to: string,
  name?: string | null
): Promise<void> {
  const greeting = name ? `Hi ${name},` : "Welcome to FlowBoard,";

  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Welcome to FlowBoard</h2>
      <p>${greeting}</p>
      <p>Your account is ready. Create an organization, invite your teammates, and start organizing tasks on real-time Kanban boards.</p>
      <p style="margin-top: 20px;">
        <a href="${env.FRONTEND_URL}" style="background: #18181b; color: #fff; padding: 10px 18px; text-decoration: none; border-radius: 6px;">
          Open FlowBoard
        </a>
      </p>
    </div>
  `;

  await sendEmail(
    to,
    "Welcome to FlowBoard!",
    html,
    `Welcome email triggered for ${to}`
  );
}
```

---

### CREATE: `apps/backend/src/lib/otp.ts`

**Why:** Keeps OTP generation (`crypto.randomInt`), SHA-256 hashing (`hashToken`), 10-minute expiration, and brute-force attempt locking (`MAX_OTP_ATTEMPTS = 5`) cleanly isolated from route handlers.

```typescript
import crypto from "node:crypto";
import { prisma, type OtpPurpose } from "db";
import { AppError } from "../middleware/errorHandler";
import { sendOtpEmail } from "./mailer";
import { hashToken } from "./tokens";

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTP_ATTEMPTS = 5;

export async function createAndSendOtp(
  email: string,
  purpose: OtpPurpose
): Promise<void> {
  const code = crypto.randomInt(100000, 1000000).toString();
  const codeHash = hashToken(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  // Replace any older unused OTP for this email + purpose
  await prisma.otpCode.deleteMany({ where: { email, purpose } });

  await prisma.otpCode.create({
    data: { email, codeHash, purpose, expiresAt },
  });

  await sendOtpEmail(email, code, purpose);
}

export async function verifyOtpRecord(
  email: string,
  code: string,
  purpose: OtpPurpose
): Promise<void> {
  const record = await prisma.otpCode.findFirst({
    where: { email, purpose },
    orderBy: { createdAt: "desc" },
  });

  if (!record) {
    throw new AppError(400, "No active OTP found. Please request a new code.");
  }

  if (record.expiresAt < new Date()) {
    await prisma.otpCode.delete({ where: { id: record.id } });
    throw new AppError(400, "OTP has expired. Please request a new code.");
  }

  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    await prisma.otpCode.delete({ where: { id: record.id } });
    throw new AppError(429, "Too many wrong attempts. Please request a new OTP.");
  }

  const submittedHash = hashToken(code);
  if (submittedHash !== record.codeHash) {
    await prisma.otpCode.update({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
    });
    throw new AppError(400, "Invalid OTP code");
  }

  // One-time use: delete OTP immediately after verification
  await prisma.otpCode.delete({ where: { id: record.id } });
}
```

---

### EDIT: `apps/backend/src/schemas/index.ts`

**Why:** Adds Zod validation schemas for OTP verification, Google OAuth, password reset, and user profile updates while keeping all Phase 1 schemas intact.

Append these schemas (or place them under `// Auth` in `apps/backend/src/schemas/index.ts`):

```typescript
// Phase 2: OTP, Google OAuth, Password Reset & Profile
export const verifyOtpSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  code: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
});

export const resendOtpSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
});

export const googleAuthSchema = z.object({
  idToken: z.string().min(1, "Google idToken is required"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  code: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
  newPassword: z.string().min(6, "Password must be at least 6 characters"),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty").max(80).optional(),
  avatarUrl: z.string().url("Valid URL is required").nullable().optional(),
});
```

---

## 6. Step 3 — Auth, Google OAuth & Profile Routes (`apps/backend`)

### EDIT: `apps/backend/src/routes/auth.ts`

**Why:**
- Removes old `try/catch` blocks so Express 5 forwards `ZodError` and `AppError` cleanly to `errorHandler`.
- `/signup` now sends an OTP instead of logging the user in immediately (and handles re-signup cleanly if the user never finished verifying!).
- Adds `/verify-otp` (sends Welcome Email + issues tokens), `/resend-otp`, `/auth/google` (Google OAuth + account linking + Welcome Email for new users), `/forgot-password`, and `/reset-password`.
- `/signin` blocks unverified users (`403`) and handles Google-only users (`password === null`).

```typescript
import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { prisma } from "db";
import { env } from "../config/env";
import { sendWelcomeEmail } from "../lib/mailer";
import { createAndSendOtp, verifyOtpRecord } from "../lib/otp";
import {
  clearRefreshCookie,
  hashToken,
  issueSessionTokens,
  REFRESH_COOKIE_NAME,
} from "../lib/tokens";
import { AppError } from "../middleware/errorHandler";
import { authLimiter, otpLimiter } from "../middleware/rateLimiter";
import {
  forgotPasswordSchema,
  googleAuthSchema,
  parseInput,
  resendOtpSchema,
  resetPasswordSchema,
  signinSchema,
  signupSchema,
  verifyOtpSchema,
} from "../schemas";

const router = Router();
const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined);

// POST /signup - Create unverified user & send 6-digit OTP email
router.post("/signup", otpLimiter, async (req, res) => {
  const { email, password, name } = parseInput(signupSchema, req.body);

  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser && existingUser.isVerified) {
    throw new AppError(409, "User with this email already exists");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  // If an unverified signup already exists, refresh its password/name & resend OTP
  const user = existingUser
    ? await prisma.user.update({
        where: { id: existingUser.id },
        data: { password: hashedPassword, ...(name && { name }) },
        select: { id: true, email: true, name: true },
      })
    : await prisma.user.create({
        data: { email, name, password: hashedPassword, isVerified: false },
        select: { id: true, email: true, name: true },
      });

  await createAndSendOtp(user.email, "SIGNUP_VERIFY");

  return res.status(201).json({
    message: "Verification OTP sent to your email",
    needsVerification: true,
    email: user.email,
  });
});

// POST /verify-otp - Verify signup OTP, send Welcome email, issue session tokens
router.post("/verify-otp", authLimiter, async (req, res) => {
  const { email, code } = parseInput(verifyOtpSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError(404, "Account not found");
  }
  if (user.isVerified) {
    throw new AppError(400, "Email is already verified");
  }

  await verifyOtpRecord(email, code, "SIGNUP_VERIFY");

  const verifiedUser = await prisma.user.update({
    where: { id: user.id },
    data: { isVerified: true },
    select: { id: true, email: true, name: true, avatarUrl: true },
  });

  // Non-blocking welcome email so transient email lag doesn't break signup
  void sendWelcomeEmail(verifiedUser.email, verifiedUser.name).catch((err) =>
    console.error("Welcome email failed:", err)
  );

  const token = await issueSessionTokens(verifiedUser.id, res);

  return res.status(200).json({
    message: "Email verified successfully",
    user: verifiedUser,
    token,
  });
});

// POST /resend-otp - Re-send signup verification code
router.post("/resend-otp", otpLimiter, async (req, res) => {
  const { email } = parseInput(resendOtpSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError(404, "Account not found");
  }
  if (user.isVerified) {
    throw new AppError(400, "Account is already verified");
  }

  await createAndSendOtp(email, "SIGNUP_VERIFY");
  return res.status(200).json({ message: "New OTP sent to your email" });
});

// POST /signin - Verify password & check isVerified
router.post("/signin", authLimiter, async (req, res) => {
  const { email, password } = parseInput(signinSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError(401, "Invalid email or password");
  }

  if (!user.password) {
    throw new AppError(
      400,
      "This account uses Google Sign-In. Continue with Google or reset your password."
    );
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    throw new AppError(401, "Invalid email or password");
  }

  if (!user.isVerified) {
    return res.status(403).json({
      error: "Please verify your email before signing in",
      needsVerification: true,
      email: user.email,
    });
  }

  const token = await issueSessionTokens(user.id, res);

  return res.status(200).json({
    message: "Sign in successful",
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
    },
  });
});

// POST /auth/google - Verify Google ID token, link/create user, issue session tokens
router.post("/auth/google", authLimiter, async (req, res) => {
  const { idToken } = parseInput(googleAuthSchema, req.body);

  if (!env.GOOGLE_CLIENT_ID) {
    throw new AppError(500, "Google OAuth is not configured on the server");
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    throw new AppError(401, "Invalid Google token");
  }

  if (!payload?.email || !payload.email_verified) {
    throw new AppError(401, "Google account email is not verified");
  }

  const email = payload.email;
  const googleId = payload.sub;
  const name = payload.name || null;
  const avatarUrl = payload.picture || null;

  let user = await prisma.user.findUnique({ where: { email } });
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    user = await prisma.user.create({
      data: {
        email,
        googleId,
        name,
        avatarUrl,
        isVerified: true,
      },
    });
  } else {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        googleId: user.googleId ?? googleId,
        name: user.name ?? name,
        avatarUrl: user.avatarUrl ?? avatarUrl,
        isVerified: true,
      },
    });
  }

  if (isNewUser) {
    void sendWelcomeEmail(user.email, user.name).catch((err) =>
      console.error("Welcome email failed:", err)
    );
  }

  const token = await issueSessionTokens(user.id, res);

  return res.status(200).json({
    message: "Google sign in successful",
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
    },
  });
});

// POST /forgot-password - Send password reset OTP (generic response prevents user enumeration)
router.post("/forgot-password", otpLimiter, async (req, res) => {
  const { email } = parseInput(forgotPasswordSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    await createAndSendOtp(email, "PASSWORD_RESET");
  }

  return res.status(200).json({
    message: "If an account exists for that email, a reset OTP has been sent",
  });
});

// POST /reset-password - Verify reset OTP, update password & revoke old sessions
router.post("/reset-password", authLimiter, async (req, res) => {
  const { email, code, newPassword } = parseInput(resetPasswordSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError(404, "Account not found");
  }

  await verifyOtpRecord(email, code, "PASSWORD_RESET");

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword, isVerified: true },
    }),
    // Force re-login on all devices after a password reset
    prisma.refreshToken.deleteMany({ where: { userId: user.id } }),
  ]);

  clearRefreshCookie(res);
  return res.status(200).json({ message: "Password reset successful. Please sign in." });
});

// POST /refresh - Rotate refresh token & issue fresh short-lived access token
router.post("/refresh", async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    throw new AppError(401, "Missing refresh token");
  }

  let decoded: { userId?: string };
  try {
    decoded = jwt.verify(rawToken, env.REFRESH_SECRET) as { userId?: string };
  } catch {
    clearRefreshCookie(res);
    throw new AppError(401, "Invalid or expired refresh token");
  }

  const tokenHash = hashToken(rawToken);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });

  if (!stored || stored.expiresAt < new Date() || stored.userId !== decoded.userId) {
    if (stored) {
      await prisma.refreshToken.delete({ where: { id: stored.id } });
    }
    clearRefreshCookie(res);
    throw new AppError(401, "Refresh token revoked or expired");
  }

  await prisma.refreshToken.delete({ where: { id: stored.id } });
  const accessToken = await issueSessionTokens(stored.userId, res);

  return res.status(200).json({ token: accessToken });
});

// POST /logout - Revoke refresh token and clear cookie
router.post("/logout", async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (rawToken) {
    await prisma.refreshToken
      .deleteMany({ where: { tokenHash: hashToken(rawToken) } })
      .catch(() => {});
  }
  clearRefreshCookie(res);
  return res.status(200).json({ message: "Logged out successfully" });
});

export default router;
```

---

### CREATE: `apps/backend/src/routes/profile.ts`

**Why:** Lets authenticated users read their own profile (`GET /me`, e.g., to check avatar/name/verified state on refresh) and update `name` or `avatarUrl` (`PATCH /me`).

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId } from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import { parseInput, updateProfileSchema } from "../schemas";

const router = Router();
router.use(authMiddleware);

// GET /me - Fetch logged-in user's profile
router.get("/me", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      isVerified: true,
      password: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new AppError(404, "User not found");
  }

  return res.status(200).json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      isVerified: user.isVerified,
      hasPassword: Boolean(user.password),
      createdAt: user.createdAt,
    },
  });
});

// PATCH /me - Update name or avatarUrl
router.patch("/me", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { name, avatarUrl } = parseInput(updateProfileSchema, req.body);

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(name !== undefined && { name }),
      ...(avatarUrl !== undefined && { avatarUrl }),
    },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      isVerified: true,
    },
  });

  return res.status(200).json({ message: "Profile updated", user: updated });
});

export default router;
```

---

### EDIT: `apps/backend/index.ts`

**Why:** Mounts `profileRoutes` alongside your Phase 1 middleware (`helmet`, strict `cors`, `cookieParser`, `apiLimiter`, and `errorHandler` at the end).  
*(Note: your current `apps/backend/index.ts` still hasn't wired the Phase 1 middleware yet—applying this completes both Phase 1 & Phase 2 entrypoint wiring.)*

```typescript
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./src/config/env";
import { errorHandler } from "./src/middleware/errorHandler";
import { apiLimiter } from "./src/middleware/rateLimiter";

import authRoutes from "./src/routes/auth";
import profileRoutes from "./src/routes/profile";
import orgRoutes from "./src/routes/organization";
import boardRoutes from "./src/routes/board";
import sectionRoutes from "./src/routes/section";
import issueRoutes from "./src/routes/issue";
import commentRoutes from "./src/routes/comments";

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
  })
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(apiLimiter);

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/", authRoutes);
app.use("/", profileRoutes);
app.use("/", orgRoutes);
app.use("/", boardRoutes);
app.use("/", sectionRoutes);
app.use("/", issueRoutes);
app.use("/", commentRoutes);

// Global error handler (must be registered last)
app.use(errorHandler);

app.listen(env.PORT, () => {
  console.log(`FlowBoard REST API listening on port ${env.PORT}`);
});
```

---

## 7. Verification Checklist

1. **Typecheck after Phase 2:**
   ```bash
   bunx tsc --noEmit -p packages/db/tsconfig.json
   bunx tsc --noEmit -p apps/backend/tsconfig.json
   ```
2. **Test Signup + OTP + Welcome Email (Works with empty `SMTP_USER`/`SMTP_PASS` in dev, or real Gmail SMTP!):**
   - `POST /signup` with `{ email, password, name }` ➔ returns `201` `{ needsVerification: true }` and prints the 6-digit OTP in your backend terminal.
   - Try `POST /signin` before verifying ➔ returns `403` `{ needsVerification: true }`.
   - `POST /verify-otp` with `{ email, code }` ➔ logs Welcome Email in terminal and returns `token` + `Set-Cookie`.
3. **Test Wrong OTP Lockout:**
   - Send wrong `code` 5 times to `/verify-otp` ➔ 6th attempt returns `429` and invalidates the OTP.
4. **Test Forgot / Reset Password:**
   - `POST /forgot-password` ➔ grabs `PASSWORD_RESET` OTP from terminal ➔ `POST /reset-password` ➔ verifies new password works and old refresh tokens are revoked.
5. **Test Google OAuth (`POST /auth/google`):**
   - Send a valid Google ID token obtained from your `GOOGLE_CLIENT_ID` ➔ creates/links user with `isVerified: true` and returns session tokens.
