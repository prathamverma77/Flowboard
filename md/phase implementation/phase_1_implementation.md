# Phase 1 Implementation Guide: Security Hardening, RBAC & Validation

> **Scope:** Implements **Phase 1** of [backend_v2_roadmap.md](../backend_v2_roadmap.md) across `packages/db` and `apps/backend`.  
> Every file includes **why it exists**, **what it changes**, and **complete TypeScript code** compatible with `strict: true`, `verbatimModuleSyntax: true`, `noUncheckedIndexedAccess: true`, and **Express 5**.

---

## Table of Contents
1. [What Phase 1 Changes & Why](#1-what-phase-1-changes--why)
2. [Packages & Environment Setup](#2-packages--environment-setup)
3. [File Map (Created vs. Edited)](#3-file-map-created-vs-edited)
4. [Step 1 — Database Updates (`packages/db`)](#4-step-1--database-updates-packagesdb)
   - [EDIT: `packages/db/prisma/schema.prisma`](#edit-packagesdbprismaschemaprisma)
   - [EDIT: `packages/db/index.ts`](#edit-packagesdbindexts)
5. [Step 2 — Config, Tokens & Middleware (`apps/backend/src/`)](#5-step-2--config-tokens--middleware-appsbackendsrc)
   - [CREATE: `apps/backend/src/config/env.ts`](#create-appsbackendsrcconfigenvts)
   - [CREATE: `apps/backend/src/lib/tokens.ts`](#create-appsbackendsrclibtokensts)
   - [CREATE: `apps/backend/src/middleware/errorHandler.ts`](#create-appsbackendsrcmiddlewareerrorhandlerts)
   - [CREATE: `apps/backend/src/middleware/rateLimiter.ts`](#create-appsbackendsrcmiddlewareratelimiterts)
   - [EDIT: `apps/backend/src/middleware/auth.ts`](#edit-appsbackendsrcmiddlewareauthts)
   - [CREATE: `apps/backend/src/middleware/authorize.ts`](#create-appsbackendsrcmiddlewareauthorizets)
   - [CREATE: `apps/backend/src/schemas/index.ts`](#create-appsbackendsrcschemasindexts)
6. [Step 3 — Hardened Routes & Server Entry (`apps/backend`)](#6-step-3--hardened-routes--server-entry-appsbackend)
   - [EDIT: `apps/backend/src/routes/auth.ts`](#edit-appsbackendsrcroutesauthts)
   - [EDIT: `apps/backend/src/routes/organization.ts`](#edit-appsbackendsrcroutesorganizationts)
   - [EDIT: `apps/backend/src/routes/board.ts`](#edit-appsbackendsrcroutesboardts)
   - [EDIT: `apps/backend/src/routes/section.ts`](#edit-appsbackendsrcroutessectionts)
   - [EDIT: `apps/backend/src/routes/issue.ts`](#edit-appsbackendsrcroutesissuets)
   - [EDIT: `apps/backend/src/routes/comments.ts`](#edit-appsbackendsrcroutescommentsts)
   - [EDIT: `apps/backend/index.ts`](#edit-appsbackendindexts)
7. [Verification Checklist](#7-verification-checklist)

---

## 1. What Phase 1 Changes & Why

| Problem in Current Codebase | Phase 1 Fix |
| :--- | :--- |
| Any logged-in user can edit/delete any board, section, issue, or comment just by knowing its ID. | **`authorize.ts`**: Enforces `Membership` + `Role` (`OWNER`, `ADMIN`, `MEMBER`) across every resource. |
| Repetitive manual `if (!title || !boardId)` checks and inconsistent `500` errors on bad types. | **`schemas/index.ts` + `errorHandler.ts`**: Zod validates every request; Express 5 automatically forwards thrown `ZodError` / Prisma errors to one global handler. |
| Single 7-day JWT with hardcoded fallback secret and no way to revoke sessions on logout. | **`tokens.ts` + `RefreshToken` table**: Short-lived Access Token (`15m`) + SHA-256 hashed `HttpOnly` Refresh Token cookie (`7d`) with `/refresh` and `/logout`. |
| Open `cors()` and no protection against brute-force login/signup. | **`helmet`, strict `cors`, `rateLimiter.ts`**: Secures HTTP headers, locks CORS to `FRONTEND_URL` with credentials, and rate-limits `/signin` & `/signup`. |

---

## 2. Packages & Environment Setup

Install the required packages inside `apps/backend`:

```bash
cd apps/backend
bun add zod helmet express-rate-limit cookie-parser
bun add -d @types/cookie-parser
```

Create `apps/backend/.env` (and keep `JWT_SECRET` in sync with `apps/websockets/.env`):

```env
PORT=3001
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
JWT_SECRET=flowboard_dev_access_secret_change_in_prod_min_32_chars
REFRESH_SECRET=flowboard_dev_refresh_secret_change_in_prod_min_32_chars
```

---

## 3. File Map (Created vs. Edited)

```text
packages/db/
├── prisma/schema.prisma                  [EDIT] Add RefreshToken model
└── index.ts                              [EDIT] Re-export Prisma types (Role, Priority, Prisma)

apps/backend/
├── index.ts                              [EDIT] Add helmet, strict cors, cookieParser, apiLimiter, errorHandler
└── src/
    ├── config/env.ts                     [CREATE] Centralized env config + prod secret guard
    ├── lib/tokens.ts                     [CREATE] Access + Refresh JWT helpers, SHA-256 hash, cookie helper
    ├── schemas/index.ts                  [CREATE] Zod schemas + Express-5-safe parseSchema() helper
    ├── middleware/
    │   ├── auth.ts                       [EDIT] Use env.JWT_SECRET & clean 401 errors
    │   ├── authorize.ts                  [CREATE] requireOrgRole + board/section/issue/comment ownership guards
    │   ├── errorHandler.ts               [CREATE] Global AppError / ZodError / Prisma error handler
    │   └── rateLimiter.ts                [CREATE] authLimiter & apiLimiter
    └── routes/
        ├── auth.ts                       [EDIT] Zod + rate limit + Refresh Token cookie + /refresh + /logout
        ├── organization.ts               [EDIT] Zod + RBAC (OWNER/ADMIN/MEMBER)
        ├── board.ts                      [EDIT] Zod + requireOrgRole / requireBoardAccess
        ├── section.ts                    [EDIT] Zod + requireBoardAccess
        ├── issue.ts                      [EDIT] Zod + requireBoardAccess
        └── comments.ts                   [EDIT] Zod + requireBoardAccess + author/admin edit-delete guard
```

---

## 4. Step 1 — Database Updates (`packages/db`)

### EDIT: `packages/db/prisma/schema.prisma`

**Why:** Stores SHA-256 hashes of active refresh tokens so users can stay logged in seamlessly across 15-minute access token expirations, and sessions can be revoked on `/logout`.

Add `refreshTokens RefreshToken[]` inside `model User` and add `model RefreshToken` at the bottom of `schema.prisma`:

```prisma
model User {
  id            String         @id @default(cuid())
  email         String         @unique
  name          String?
  password      String
  memberships   Membership[]
  comments      Comment[]
  refreshTokens RefreshToken[]
  createdAt     DateTime       @default(now())
  updatedAt     DateTime       @updatedAt
}

// ... keep Organization, Membership, Board, Section, Issue, Comment unchanged ...

model RefreshToken {
  id        String   @id @default(cuid())
  tokenHash String   @unique
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime
  createdAt DateTime @default(now())

  @@index([userId])
}
```

After editing `schema.prisma`, run the migration:
```bash
bun run --cwd packages/db migrate --name add_refresh_tokens
```

---

### EDIT: `packages/db/index.ts`

**Why:** Re-exporting `@prisma/client` types (`Role`, `Priority`, `Prisma`) from `db` lets `apps/backend` import everything from `"db"` cleanly without needing `@prisma/client` as a direct dependency.

```typescript
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

// Load packages/db/.env when DATABASE_URL isn't already provided by the host process
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)) });
}

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});

export const prisma = new PrismaClient({ adapter });
export * from "@prisma/client";
```

---

## 5. Step 2 — Config, Tokens & Middleware (`apps/backend/src/`)

### CREATE: `apps/backend/src/config/env.ts`

**Why:** Reads and validates environment variables in one place. Fails immediately on startup if production secrets are missing.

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
};
```

---

### CREATE: `apps/backend/src/lib/tokens.ts`

**Why:** Encapsulates JWT signing, SHA-256 hashing of refresh tokens (so raw tokens are never stored in Postgres), and `HttpOnly` cookie configuration.

```typescript
import crypto from "node:crypto";
import type { Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "db";
import { env } from "../config/env";

export const REFRESH_COOKIE_NAME = "flowboard_refresh_token";
const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_DAYS = 7;

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function signAccessToken(userId: string): string {
  return jwt.sign({ userId }, env.JWT_SECRET, { expiresIn: ACCESS_TOKEN_TTL });
}

export async function issueSessionTokens(userId: string, res: Response): Promise<string> {
  const accessToken = signAccessToken(userId);
  const rawRefreshToken = jwt.sign(
    { userId, jti: crypto.randomUUID() },
    env.REFRESH_SECRET,
    { expiresIn: `${REFRESH_TOKEN_DAYS}d` }
  );

  const expiresAt = new Date(
    Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
  );

  await prisma.refreshToken.create({
    data: {
      tokenHash: hashToken(rawRefreshToken),
      userId,
      expiresAt,
    },
  });

  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: env.IS_PROD ? "none" : "lax",
    expires: expiresAt,
    path: "/",
  });

  return accessToken;
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: env.IS_PROD ? "none" : "lax",
    path: "/",
  });
}
```

---

### CREATE: `apps/backend/src/middleware/errorHandler.ts`

**Why:** Express 5 automatically forwards thrown/rejected errors from `async` route handlers directly here. Instead of repeating `try { ... } catch { res.status(500)... }` in every single route, we define `AppError` and handle `ZodError` + Prisma errors cleanly in one place.

```typescript
import type { Request, Response, NextFunction } from "express";
import { Prisma } from "db";
import { ZodError } from "zod";

export class AppError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: err.issues[0]?.message || "Validation failed",
      details: err.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "Resource already exists" });
    }
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Record not found" });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Invalid related resource reference" });
    }
  }

  console.error("Unhandled backend error:", err);
  return res.status(500).json({ error: "Internal server error" });
}
```

---

### CREATE: `apps/backend/src/middleware/rateLimiter.ts`

**Why:** Stops brute-force password guessing on `/signin` and spam on `/signup`.

```typescript
import rateLimit from "express-rate-limit";

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20, // max 20 auth requests per IP per 15m window
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many auth attempts, please try again later" },
});

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests, please slow down" },
});
```

---

### EDIT: `apps/backend/src/middleware/auth.ts`

**Why:** Uses `env.JWT_SECRET` instead of a local hardcoded string and throws clean `401` errors.

```typescript
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";

export interface AuthRequest extends Request {
  userId?: string;
}

export function authMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Missing or invalid authorization token",
    });
  }

  const token = authHeader.split(" ")[1];
  if (!token) {
    return res.status(401).json({
      error: "Missing or invalid authorization token",
    });
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as { userId?: string };
    if (!decoded.userId) {
      return res.status(401).json({ error: "Invalid token payload" });
    }

    req.userId = decoded.userId;
    next();
  } catch {
    return res.status(401).json({
      error: "Invalid or expired token",
    });
  }
}
```

---

### CREATE: `apps/backend/src/middleware/authorize.ts`

**Why:** The core security upgrade for Phase 1. Provides clean async helpers so **every** route verifies both who the user is (`userId`) and whether their `Membership` role permits access to that `orgId`, `boardId`, `sectionId`, `issueId`, or `commentId`.

```typescript
import { prisma, type Role } from "db";
import type { AuthRequest } from "./auth";
import { AppError } from "./errorHandler";

export function getAuthUserId(req: AuthRequest): string {
  if (!req.userId) {
    throw new AppError(401, "Unauthorized");
  }
  return req.userId;
}

export async function requireOrgRole(
  userId: string,
  orgId: string,
  allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
  const membership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId, orgId } },
  });

  if (!membership) {
    throw new AppError(403, "You are not a member of this organization");
  }

  if (!allowedRoles.includes(membership.role)) {
    throw new AppError(403, "Insufficient permissions for this action");
  }

  return membership;
}

export async function requireBoardAccess(
  userId: string,
  boardId: string,
  allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
  const board = await prisma.board.findUnique({
    where: { id: boardId },
    select: { id: true, orgId: true, title: true },
  });

  if (!board) {
    throw new AppError(404, "Board not found");
  }

  const membership = await requireOrgRole(userId, board.orgId, allowedRoles);
  return { board, membership };
}

export async function requireSectionAccess(
  userId: string,
  sectionId: string,
  allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
  const section = await prisma.section.findUnique({
    where: { id: sectionId },
    include: { board: { select: { id: true, orgId: true } } },
  });

  if (!section) {
    throw new AppError(404, "Section not found");
  }

  const membership = await requireOrgRole(userId, section.board.orgId, allowedRoles);
  return { section, membership };
}

export async function requireIssueAccess(
  userId: string,
  issueId: string,
  allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: { board: { select: { id: true, orgId: true } } },
  });

  if (!issue) {
    throw new AppError(404, "Issue not found");
  }

  const membership = await requireOrgRole(userId, issue.board.orgId, allowedRoles);
  return { issue, membership };
}

export async function requireCommentAccess(userId: string, commentId: string) {
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    include: {
      issue: {
        include: { board: { select: { id: true, orgId: true } } },
      },
    },
  });

  if (!comment) {
    throw new AppError(404, "Comment not found");
  }

  const membership = await requireOrgRole(userId, comment.issue.board.orgId);
  return { comment, membership };
}
```

---

### CREATE: `apps/backend/src/schemas/index.ts`

**Why:** Centralizes all Zod input validation schemas.  
**Express 5 note:** In Express 5, `req.query` is a read-only getter—mutating `req.query = ...` throws a runtime `TypeError`. Using a small `parseInput(schema, data)` helper avoids mutating Express's `req` object and gives routes strictly typed parsed values in one line.

```typescript
import { z } from "zod";

export function parseInput<T>(schema: z.ZodType<T>, data: unknown): T {
  return schema.parse(data);
}

// Auth
export const signupSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  name: z.string().trim().min(1).max(80).optional(),
});

export const signinSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

// Organizations
export const createOrgSchema = z.object({
  name: z.string().trim().min(1, "Organization name is required").max(80),
  description: z.string().trim().max(300).optional(),
});

export const orgIdBodySchema = z.object({
  orgId: z.string().min(1, "orgId is required"),
});

export const inviteSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  orgId: z.string().min(1, "orgId is required"),
});

export const deleteMembershipSchema = z.object({
  userId: z.string().min(1, "userId is required"),
  orgId: z.string().min(1, "orgId is required"),
});

// Boards
export const createBoardSchema = z.object({
  title: z.string().trim().min(1, "Board title is required").max(100),
  orgId: z.string().min(1, "orgId is required"),
});

export const getBoardsQuerySchema = z.object({
  orgId: z.string().min(1, "orgId query parameter is required"),
});

export const updateBoardSchema = z.object({
  boardId: z.string().min(1, "boardId is required"),
  title: z.string().trim().min(1, "title is required").max(100),
});

export const boardIdBodySchema = z.object({
  boardId: z.string().min(1, "boardId is required"),
});

// Sections
export const createSectionSchema = z.object({
  title: z.string().trim().min(1, "Section title is required").max(80),
  boardId: z.string().min(1, "boardId is required"),
});

export const getSectionsQuerySchema = z.object({
  boardId: z.string().min(1, "boardId query parameter is required"),
});

export const updateSectionSchema = z.object({
  sectionId: z.string().min(1, "sectionId is required"),
  title: z.string().trim().min(1, "title is required").max(80),
});

export const sectionIdBodySchema = z.object({
  sectionId: z.string().min(1, "sectionId is required"),
});

// Issues
export const createIssueSchema = z.object({
  title: z.string().trim().min(1, "Issue title is required").max(200),
  description: z.string().trim().max(5000).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  boardId: z.string().min(1, "boardId is required"),
  sectionId: z.string().min(1, "sectionId is required"),
});

export const getIssuesQuerySchema = z.object({
  boardId: z.string().min(1).optional(),
  sectionId: z.string().min(1).optional(),
});

export const updateIssueSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
});

export const moveIssueSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  toSectionId: z.string().min(1, "toSectionId is required"),
  position: z.number().int().optional(),
});

// Comments
export const getCommentsQuerySchema = z.object({
  issueId: z.string().min(1, "issueId query parameter is required"),
});

export const createCommentSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  content: z.string().trim().min(1, "Comment content is required").max(2000),
});

export const updateCommentSchema = z.object({
  commentId: z.string().min(1, "commentId is required"),
  content: z.string().trim().min(1, "Comment content is required").max(2000),
});
```

---

## 6. Step 3 — Hardened Routes & Server Entry (`apps/backend`)

### EDIT: `apps/backend/src/routes/auth.ts`

**Why:** Adds Zod validation, `authLimiter` rate limiting, `name` support, short-lived Access Token + `HttpOnly` Refresh Token cookie, `POST /refresh`, and `POST /logout`.

```typescript
import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { prisma } from "db";
import { env } from "../config/env";
import {
  clearRefreshCookie,
  hashToken,
  issueSessionTokens,
  REFRESH_COOKIE_NAME,
} from "../lib/tokens";
import { AppError } from "../middleware/errorHandler";
import { authLimiter } from "../middleware/rateLimiter";
import { parseInput, signinSchema, signupSchema } from "../schemas";

const router = Router();

// POST /signup
router.post("/signup", authLimiter, async (req, res) => {
  const { email, password, name } = parseInput(signupSchema, req.body);

  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new AppError(409, "User with this email already exists");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: {
      email,
      name,
      password: hashedPassword,
    },
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
    },
  });

  const token = await issueSessionTokens(user.id, res);

  return res.status(201).json({
    message: "User registered successfully",
    user,
    token,
  });
});

// POST /signin
router.post("/signin", authLimiter, async (req, res) => {
  const { email, password } = parseInput(signinSchema, req.body);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError(401, "Invalid email or password");
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    throw new AppError(401, "Invalid email or password");
  }

  const token = await issueSessionTokens(user.id, res);

  return res.status(200).json({
    message: "Sign in successful",
    token,
    user: { id: user.id, email: user.email, name: user.name },
  });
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

  // Rotate token: delete old hash, issue new pair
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

### EDIT: `apps/backend/src/routes/organization.ts`

**Why:** Enforces Zod validation and role-based permissions (`OWNER` for deleting org, `OWNER`/`ADMIN` for inviting/removing others) via `requireOrgRole`.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId, requireOrgRole } from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createOrgSchema,
  deleteMembershipSchema,
  inviteSchema,
  orgIdBodySchema,
  parseInput,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// POST /organization
router.post("/organization", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { name, description } = parseInput(createOrgSchema, req.body);

  const organization = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: { name, description },
    });

    await tx.membership.create({
      data: { userId, orgId: org.id, role: "OWNER" },
    });

    return org;
  });

  return res.status(201).json({ message: "Organization created", organization });
});

// GET /organizations
router.get("/organizations", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);

  const memberships = await prisma.membership.findMany({
    where: { userId },
    include: {
      organization: {
        include: {
          _count: { select: { boards: true, memberships: true } },
        },
      },
    },
  });

  const organizations = memberships.map((m) => ({
    ...m.organization,
    role: m.role,
  }));

  return res.status(200).json({ organizations });
});

// DELETE /organization (OWNER only)
router.delete("/organization", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId } = parseInput(orgIdBodySchema, req.body);

  await requireOrgRole(userId, orgId, ["OWNER"]);

  await prisma.organization.delete({ where: { id: orgId } });
  return res.status(200).json({ message: "Organization deleted successfully" });
});

// POST /invite (OWNER or ADMIN only)
router.post("/invite", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { email, orgId } = parseInput(inviteSchema, req.body);

  await requireOrgRole(userId, orgId, ["OWNER", "ADMIN"]);

  const targetUser = await prisma.user.findUnique({ where: { email } });
  if (!targetUser) {
    throw new AppError(404, "User with this email is not registered yet");
  }

  const existing = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUser.id, orgId } },
  });
  if (existing) {
    throw new AppError(409, "User is already a member of this organization");
  }

  const membership = await prisma.membership.create({
    data: { userId: targetUser.id, orgId, role: "MEMBER" },
  });

  return res.status(201).json({
    message: "User invited and added to the organization",
    membership,
  });
});

// POST /accept
router.post("/accept", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId } = parseInput(orgIdBodySchema, req.body);

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { id: true },
  });
  if (!org) {
    throw new AppError(404, "Organization not found");
  }

  const membership = await prisma.membership.upsert({
    where: { userId_orgId: { userId, orgId } },
    update: {},
    create: { userId, orgId, role: "MEMBER" },
  });

  return res.status(200).json({ message: "Invite accepted", membership });
});

// DELETE /membership
router.delete("/membership", async (req: AuthRequest, res) => {
  const currentUserId = getAuthUserId(req);
  const { userId: targetUserId, orgId } = parseInput(
    deleteMembershipSchema,
    req.body
  );

  const currentMembership = await requireOrgRole(currentUserId, orgId);
  const isSelf = currentUserId === targetUserId;
  const isPrivileged =
    currentMembership.role === "OWNER" || currentMembership.role === "ADMIN";

  if (!isSelf && !isPrivileged) {
    throw new AppError(403, "Not authorized to remove members");
  }

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId } },
  });
  if (!targetMembership) {
    throw new AppError(404, "Membership not found");
  }

  if (targetMembership.role === "OWNER") {
    throw new AppError(400, "Organization owner cannot leave without deleting the org");
  }

  await prisma.membership.delete({
    where: { userId_orgId: { userId: targetUserId, orgId } },
  });

  return res.status(200).json({ message: "Member removed successfully" });
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/board.ts`

**Why:** Protects `PUT /board` and `DELETE /board` with `requireBoardAccess` (`OWNER`/`ADMIN` for delete) so non-members can no longer rename or delete other orgs' boards.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireOrgRole,
} from "../middleware/authorize";
import {
  boardIdBodySchema,
  createBoardSchema,
  getBoardsQuerySchema,
  parseInput,
  updateBoardSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// POST /board
router.post("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { title, orgId } = parseInput(createBoardSchema, req.body);

  await requireOrgRole(userId, orgId);

  const board = await prisma.board.create({
    data: {
      title,
      orgId,
      sections: {
        create: [{ title: "To Do" }, { title: "In Progress" }, { title: "Done" }],
      },
    },
    include: { sections: true },
  });

  return res.status(201).json({ message: "Board created", board });
});

// GET /boards?orgId=...
router.get("/boards", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId } = parseInput(getBoardsQuerySchema, req.query);

  await requireOrgRole(userId, orgId);

  const boards = await prisma.board.findMany({
    where: { orgId },
    include: {
      sections: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          issues: {
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({ boards });
});

// PUT /board
router.put("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId, title } = parseInput(updateBoardSchema, req.body);

  await requireBoardAccess(userId, boardId);

  const updated = await prisma.board.update({
    where: { id: boardId },
    data: { title },
  });

  return res.status(200).json({ message: "Board updated", board: updated });
});

// DELETE /board (OWNER or ADMIN only)
router.delete("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId } = parseInput(boardIdBodySchema, req.body);

  await requireBoardAccess(userId, boardId, ["OWNER", "ADMIN"]);

  await prisma.board.delete({ where: { id: boardId } });
  return res.status(200).json({ message: "Board deleted successfully" });
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/section.ts`

**Why:** Protects all column endpoints with `requireBoardAccess` / `requireSectionAccess` and Zod validation.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireSectionAccess,
} from "../middleware/authorize";
import {
  createSectionSchema,
  getSectionsQuerySchema,
  parseInput,
  sectionIdBodySchema,
  updateSectionSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// POST /section
router.post("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { title, boardId } = parseInput(createSectionSchema, req.body);

  await requireBoardAccess(userId, boardId);

  const section = await prisma.section.create({
    data: { title, boardId },
  });

  return res.status(201).json({ message: "Section created", section });
});

// GET /sections?boardId=...
router.get("/sections", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId } = parseInput(getSectionsQuerySchema, req.query);

  await requireBoardAccess(userId, boardId);

  const sections = await prisma.section.findMany({
    where: { boardId },
    include: {
      issues: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      },
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });

  return res.status(200).json({ sections });
});

// PUT /section
router.put("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId, title } = parseInput(updateSectionSchema, req.body);

  await requireSectionAccess(userId, sectionId);

  const updated = await prisma.section.update({
    where: { id: sectionId },
    data: { title },
  });

  return res.status(200).json({ message: "Section updated", section: updated });
});

// DELETE /section
router.delete("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId } = parseInput(sectionIdBodySchema, req.body);

  await requireSectionAccess(userId, sectionId);

  await prisma.section.delete({ where: { id: sectionId } });
  return res.status(200).json({ message: "Section deleted" });
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/issue.ts`

**Why:** Secures every issue endpoint via org membership (`requireBoardAccess`, `requireSectionAccess`, `requireIssueAccess`), prevents creating/moving an issue across different boards, and adds Zod validation (including `priority`).

```typescript
import { Router, type Response } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireIssueAccess,
  requireSectionAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createIssueSchema,
  getIssuesQuerySchema,
  moveIssueSchema,
  parseInput,
  updateIssueSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

async function deleteIssueHandler(
  userId: string,
  issueId: unknown,
  res: Response
) {
  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  await requireIssueAccess(userId, issueId);

  await prisma.issue.delete({ where: { id: issueId } });
  return res.status(200).json({
    message: "Issue deleted successfully",
    issueId,
  });
}

// POST /issue
router.post("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { title, description, priority, boardId, sectionId } = parseInput(
    createIssueSchema,
    req.body
  );

  const { section } = await requireSectionAccess(userId, sectionId);
  if (section.boardId !== boardId) {
    throw new AppError(400, "Section does not belong to the specified board");
  }

  const issue = await prisma.issue.create({
    data: { title, description, priority, boardId, sectionId },
  });

  return res.status(201).json({ message: "Issue created", issue });
});

// GET /issues?boardId=...&sectionId=...
router.get("/issues", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId, sectionId } = parseInput(getIssuesQuerySchema, req.query);

  if (!boardId && !sectionId) {
    throw new AppError(400, "Either boardId or sectionId query parameter is required");
  }

  if (boardId) {
    await requireBoardAccess(userId, boardId);
  } else if (sectionId) {
    await requireSectionAccess(userId, sectionId);
  }

  const issues = await prisma.issue.findMany({
    where: {
      ...(boardId && { boardId }),
      ...(sectionId && { sectionId }),
    },
    orderBy: [{ position: "asc" }, { createdAt: "desc" }],
  });

  return res.status(200).json({ issues });
});

// GET /issue/:issueId
router.get("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId } = req.params;

  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  await requireIssueAccess(userId, issueId);

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      section: true,
      board: true,
      comments: {
        orderBy: { createdAt: "asc" },
        include: {
          user: { select: { id: true, email: true, name: true } },
        },
      },
    },
  });

  if (!issue) {
    throw new AppError(404, "Issue not found");
  }

  return res.status(200).json({ issue });
});

// PUT /issue
router.put("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, title, description, priority } = parseInput(
    updateIssueSchema,
    req.body
  );

  await requireIssueAccess(userId, issueId);

  const updated = await prisma.issue.update({
    where: { id: issueId },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(priority !== undefined && { priority }),
    },
  });

  return res.status(200).json({ message: "Issue updated", issue: updated });
});

// PUT /issue/move
router.put("/issue/move", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, toSectionId, position } = parseInput(moveIssueSchema, req.body);

  const { issue: existingIssue } = await requireIssueAccess(userId, issueId);
  const { section: targetSection } = await requireSectionAccess(userId, toSectionId);

  if (targetSection.boardId !== existingIssue.boardId) {
    throw new AppError(400, "Cannot move issue to a section in another board");
  }

  const movedIssue = await prisma.issue.update({
    where: { id: issueId },
    data: {
      sectionId: toSectionId,
      ...(position !== undefined && { position }),
    },
  });

  return res.status(200).json({
    message: "Card moved successfully",
    issue: movedIssue,
  });
});

// DELETE /issue/:issueId
router.delete("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.params.issueId, res);
});

// DELETE /issue
router.delete("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.body?.issueId, res);
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/comments.ts`

**Why:** Adds board membership checks for reading/posting comments and allows comment deletion by either the comment author OR an org `OWNER`/`ADMIN`.

```typescript
import { Router, type Response } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireCommentAccess,
  requireIssueAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createCommentSchema,
  getCommentsQuerySchema,
  parseInput,
  updateCommentSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

async function deleteCommentHandler(
  userId: string,
  commentId: unknown,
  res: Response
) {
  if (typeof commentId !== "string" || !commentId) {
    throw new AppError(400, "Valid commentId is required");
  }

  const { comment, membership } = await requireCommentAccess(userId, commentId);
  const isAuthor = comment.userId === userId;
  const isAdmin = membership.role === "OWNER" || membership.role === "ADMIN";

  if (!isAuthor && !isAdmin) {
    throw new AppError(403, "Not allowed to delete this comment");
  }

  await prisma.comment.delete({ where: { id: commentId } });
  return res.status(200).json({ message: "Comment deleted", commentId });
}

// GET /comments?issueId=...
router.get("/comments", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId } = parseInput(getCommentsQuerySchema, req.query);

  await requireIssueAccess(userId, issueId);

  const comments = await prisma.comment.findMany({
    where: { issueId },
    include: {
      user: { select: { id: true, email: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return res.status(200).json({ comments });
});

// POST /comment
router.post("/comment", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, content } = parseInput(createCommentSchema, req.body);

  await requireIssueAccess(userId, issueId);

  const comment = await prisma.comment.create({
    data: { issueId, userId, content },
    include: {
      user: { select: { id: true, email: true, name: true } },
    },
  });

  return res.status(201).json({ message: "Comment created", comment });
});

// PUT /comment
router.put("/comment", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { commentId, content } = parseInput(updateCommentSchema, req.body);

  const { comment } = await requireCommentAccess(userId, commentId);
  if (comment.userId !== userId) {
    throw new AppError(403, "Only the author can edit this comment");
  }

  const updated = await prisma.comment.update({
    where: { id: commentId },
    data: { content },
    include: {
      user: { select: { id: true, email: true, name: true } },
    },
  });

  return res.status(200).json({ message: "Comment updated", comment: updated });
});

// DELETE /comment/:commentId
router.delete("/comment/:commentId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteCommentHandler(userId, req.params.commentId, res);
});

// DELETE /comment
router.delete("/comment", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteCommentHandler(userId, req.body?.commentId, res);
});

export default router;
```

---

### EDIT: `apps/backend/index.ts`

**Why:** Wires `helmet()`, strict `cors()`, `cookieParser()`, `apiLimiter`, all routes, and the centralized `errorHandler` (must be mounted **last** after all routes).

```typescript
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./src/config/env";
import { errorHandler } from "./src/middleware/errorHandler";
import { apiLimiter } from "./src/middleware/rateLimiter";

import authRoutes from "./src/routes/auth";
import orgRoutes from "./src/routes/organization";
import boardRoutes from "./src/routes/board";
import sectionRoutes from "./src/routes/section";
import issueRoutes from "./src/routes/issue";
import commentRoutes from "./src/routes/comments";

const app = express();

// Global security & parsing middleware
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

// Routes
app.use("/", authRoutes);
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

1. **Typecheck everything** after applying Phase 1:
   ```bash
   bunx tsc --noEmit -p packages/db/tsconfig.json
   bunx tsc --noEmit -p apps/backend/tsconfig.json
   ```
2. **Test Tenant Authorization (Negative Tests):**
   - Sign up **User A** and **User B** (2 different accounts).
   - User A creates an Org + Board.
   - Try calling `GET /boards?orgId=<userA_orgId>` or `PUT /board` with **User B's token** ➔ must return **`403 Forbidden`**.
3. **Test Zod Validation:**
   - Send `POST /signup` with `"email": "not-an-email"` ➔ must return **`400 Bad Request`** with structured `details`.
4. **Test Refresh Token Flow:**
   - Call `POST /signin` ➔ check `Set-Cookie: flowboard_refresh_token=...; HttpOnly` header.
   - Call `POST /refresh` with cookie ➔ returns a brand-new `token` and rotates the old hash in Postgres.
   - Call `POST /logout` ➔ clears cookie and deletes the token row from Postgres.
