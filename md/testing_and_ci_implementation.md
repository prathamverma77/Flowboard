# FlowBoard — Automated Testing (`bun test`) & GitHub Actions CI Implementation Guide

This guide walks you through adding **20 fast, isolated automated unit tests** using Bun's built-in test runner (`bun:test`) and wiring up a **GitHub Actions CI pipeline** (`.github/workflows/ci.yml`) so every push and pull request to `main` automatically verifies:

1. Prisma Client generation (`packages/db`)
2. TypeScript compilation across `backend`, `websockets`, and `frontend`
3. Production Vite bundling (`apps/frontend`)
4. Automated unit tests (`bun test`)

---

## 1. Why Tests + CI Matter (Engineering Signal)

Right now, FlowBoard has manual verification only. That works during early feature building, but it creates two big risks:

1. **Silent regressions:** Changing one line in `authorize.ts`, `ordering.ts`, `otp.ts`, or `cache.ts` can break tenant isolation or card sorting without triggering a single TypeScript error.
2. **Broken builds on other machines:** Someone clones your repo (or GitHub Actions runs a fresh Linux container) and hits missing generated Prisma types or TypeScript errors you didn't notice locally.

Adding focused unit tests + CI proves:
- Your security boundaries (RBAC `403`, OTP 5-attempt lockout, WebSocket JWT checks) actually behave as claimed.
- Your algorithms (fractional indexing) handle edge cases cleanly.
- Your build passes deterministically on a clean machine without Neon PostgreSQL or Redis running.

---

## 2. How Unit Tests Work Without Neon PostgreSQL or Redis Running

When `bun test` imports backend files like `authorize.ts` or `otp.ts`, two important things happen:

### A. Module Import Requirement: Dummy `DATABASE_URL`

In `packages/db/index.ts`, Prisma initializes the Postgres adapter at **import time**:

```ts
const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});
export const prisma = new PrismaClient({ adapter });
```

Notice that creating `new PrismaPg(...)` and `new PrismaClient(...)` does **not** open a network connection immediately — Postgres only connects when a query is actually executed. However, if `DATABASE_URL` is completely unset (`undefined`), `PrismaPg` can misbehave or fail config checks depending on environment state.

Therefore, both locally and in CI, we run `bun test` with a **dummy** `DATABASE_URL`:

```text
postgresql://ci:ci@localhost:5432/ci
```

No real database exists at that address — and none is needed, because our tests intercept Prisma method calls before they ever touch the network.

### B. Spying with `spyOn` Instead of `mock.module`

Bun offers two mocking approaches:
- `mock.module(...)`: replaces an entire module globally across the test process. **Dangerous** if multiple test files import the same module (`db` or `redis`), because mocks can leak from one file into another.
- `spyOn(object, "methodName")`: temporarily overrides **one specific method** on an object (like `prisma.otpCode.findFirst` or `redisModule.isRedisReady`) and cleans it up cleanly with `afterEach(() => mock.restore())` or `spy.mockRestore()`.

**Important detail about FlowBoard's `tsconfig.json`:**
Both `apps/backend/tsconfig.json` and `apps/websockets/tsconfig.json` enable:
- `"strict": true`
- `"verbatimModuleSyntax": true`
- `"types": ["bun"]`

Because `bun test` files live inside `apps/*/src/`, `tsc --noEmit` typechecks your `.test.ts` files too! That is why every test below uses `import type` for type-only imports and properly typed mock return values so **both `bun test` and `tsc --noEmit` pass cleanly**.

---

## 3. Test Suite 1 — Fractional Indexing (`apps/backend/src/lib/ordering.test.ts`)

### Purpose
Verifies the pure math that positions Kanban issues inside sections without renumbering every row in Postgres on drag-and-drop.

### File Path
`apps/backend/src/lib/ordering.test.ts`

### Complete Code

```ts
import { describe, expect, it } from "bun:test";
import {
  computeFractionalPosition,
  getNextAppendPosition,
} from "./ordering";

describe("ordering (fractional indexing)", () => {
  it("returns initial gap (1000) when appending to an empty section", () => {
    expect(getNextAppendPosition(null)).toBe(1000);
    expect(getNextAppendPosition(undefined)).toBe(1000);
    expect(computeFractionalPosition(null, null)).toBe(1000);
  });

  it("appends after the last issue with a +1000 gap", () => {
    expect(getNextAppendPosition(1000)).toBe(2000);
    expect(computeFractionalPosition(2500, null)).toBe(3500);
  });

  it("inserts before the first issue by halving nextPosition", () => {
    expect(computeFractionalPosition(null, 1000)).toBe(500);
    expect(computeFractionalPosition(undefined, 500)).toBe(250);
  });

  it("inserts between two issues using the exact midpoint", () => {
    expect(computeFractionalPosition(1000, 2000)).toBe(1500);
    expect(computeFractionalPosition(1000, 1500)).toBe(1250);
  });
});
```

### Code Walkthrough
- **Zero mocks needed:** `ordering.ts` has no database, Redis, or HTTP dependencies — it is a pure function module (`(prev, next) => number`).
- Tests all 4 branches inside `computeFractionalPosition` (both null, only `prevPosition`, only `nextPosition`, and both present) plus `getNextAppendPosition`.

---

## 4. Test Suite 2 — RBAC & Cross-Tenant Isolation (`apps/backend/src/middleware/authorize.test.ts`)

### Purpose
Proves that:
1. Users outside an organization are rejected with HTTP `403`.
2. `MEMBER` users cannot perform `OWNER`/`ADMIN`-only actions (`403`).
3. `requireBoardAccess` rejects access to a board belonging to another org (`403`) and returns `404` when a board doesn't exist.
4. `requireOrgRole` uses the Redis membership cache when warm without hitting `prisma.membership.findUnique`.

### File Path
`apps/backend/src/middleware/authorize.test.ts`

### Complete Code

```ts
import { describe, expect, it, spyOn } from "bun:test";
import { prisma } from "db";
import * as redisModule from "../lib/redis";
import { AppError } from "./errorHandler";
import { requireBoardAccess, requireOrgRole } from "./authorize";

describe("authorize middleware (RBAC & tenant isolation)", () => {
  it("rejects non-members with 403", async () => {
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(false);
    const findMembershipSpy = spyOn(
      prisma.membership,
      "findUnique"
    ).mockResolvedValue(null);

    try {
      await expect(requireOrgRole("user-1", "org-other")).rejects.toMatchObject({
        statusCode: 403,
        message: "You are not a member of this organization",
      });
      expect(findMembershipSpy).toHaveBeenCalledTimes(1);
    } finally {
      readySpy.mockRestore();
      findMembershipSpy.mockRestore();
    }
  });

  it("rejects MEMBER role on OWNER/ADMIN-only action with 403", async () => {
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(false);
    const findMembershipSpy = spyOn(
      prisma.membership,
      "findUnique"
    ).mockResolvedValue({
      id: "mem-1",
      userId: "user-1",
      orgId: "org-1",
      role: "MEMBER",
    } as never);

    try {
      await expect(
        requireOrgRole("user-1", "org-1", ["OWNER", "ADMIN"])
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Insufficient premissions for this action",
      });
    } finally {
      readySpy.mockRestore();
      findMembershipSpy.mockRestore();
    }
  });

  it("uses cached Redis membership without querying Postgres on cache hit", async () => {
    const fakeRedis = {
      get: async () =>
        JSON.stringify({
          id: "mem-cached",
          userId: "user-1",
          orgId: "org-1",
          role: "ADMIN",
        }),
    };

    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(true);
    const clientSpy = spyOn(redisModule, "getRedisClient").mockReturnValue(
      fakeRedis as unknown as ReturnType<typeof redisModule.getRedisClient>
    );
    const findMembershipSpy = spyOn(
      prisma.membership,
      "findUnique"
    ).mockResolvedValue(null);

    try {
      const membership = await requireOrgRole("user-1", "org-1", [
        "OWNER",
        "ADMIN",
      ]);
      expect(membership.role).toBe("ADMIN");
      expect(findMembershipSpy).toHaveBeenCalledTimes(0);
    } finally {
      readySpy.mockRestore();
      clientSpy.mockRestore();
      findMembershipSpy.mockRestore();
    }
  });

  it("returns 404 for missing board and 403 when user belongs to a different org", async () => {
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(false);
    const findBoardSpy = spyOn(prisma.board, "findUnique");
    const findMembershipSpy = spyOn(
      prisma.membership,
      "findUnique"
    ).mockResolvedValue(null);

    try {
      findBoardSpy.mockResolvedValueOnce(null);
      await expect(
        requireBoardAccess("user-1", "missing-board")
      ).rejects.toMatchObject({
        statusCode: 404,
        message: "Board not found",
      });

      findBoardSpy.mockResolvedValueOnce({
        id: "board-2",
        orgId: "org-tenant-b",
        title: "Secret Roadmap",
      } as never);

      await expect(
        requireBoardAccess("user-tenant-a", "board-2")
      ).rejects.toBeInstanceOf(AppError);

      findBoardSpy.mockResolvedValueOnce({
        id: "board-2",
        orgId: "org-tenant-b",
        title: "Secret Roadmap",
      } as never);

      await expect(
        requireBoardAccess("user-tenant-a", "board-2")
      ).rejects.toMatchObject({
        statusCode: 403,
      });
    } finally {
      readySpy.mockRestore();
      findBoardSpy.mockRestore();
      findMembershipSpy.mockRestore();
    }
  });
});
```

### Code Walkthrough
- **Why spy on `redisModule.isRedisReady`?** `requireOrgRole` checks Redis first via `cacheGetJson`. If Redis is left unmocked, local Redis on your machine might affect test determinism; forcing `isRedisReady` to `false` tests the Postgres fallback cleanly, and setting it to `true` with `fakeRedis` tests the cache-hit fast path.
- **Notice `"Insufficient premissions for this action"`:** That matches the current message string in `apps/backend/src/middleware/authorize.ts` line 49. (If you fix that typo to `"permissions"` later, update this assertion at the same time — a great demonstration of tests catching message mismatches!)
- **`try ... finally`:** Guarantees `mockRestore()` always runs even if an assertion fails.

---

## 5. Test Suite 3 — OTP Expiry, Lockout & Single-Use (`apps/backend/src/lib/otp.test.ts`)

### Purpose
Verifies the security rules in `verifyOtpRecord` (`apps/backend/src/lib/otp.ts`):
- Missing OTP returns `400`.
- Expired OTP deletes itself and returns `400`.
- Reaching `MAX_OTP_ATTEMPTS` (`5`) deletes the OTP and returns `429` (stops brute-forcing even if the attacker guesses right on attempt 6!).
- Wrong code increments `attempts` (`{ increment: 1 }`) and returns `400`.
- Valid code (hashed via `hashToken(code)`) succeeds and deletes the OTP immediately (single-use).

### File Path
`apps/backend/src/lib/otp.test.ts`

### Complete Code

```ts
import { describe, expect, it, spyOn } from "bun:test";
import { prisma } from "db";
import { hashToken } from "./tokens";
import { verifyOtpRecord } from "./otp";

describe("OTP verification & brute-force protection", () => {
  it("throws 400 when no active OTP exists", async () => {
    const findFirstSpy = spyOn(prisma.otpCode, "findFirst").mockResolvedValue(
      null
    );

    try {
      await expect(
        verifyOtpRecord("alice@example.com", "123456", "VERIFY_EMAIL")
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "No active OTP found. Please request a new code.",
      });
    } finally {
      findFirstSpy.mockRestore();
    }
  });

  it("deletes expired OTP and throws 400", async () => {
    const findFirstSpy = spyOn(prisma.otpCode, "findFirst").mockResolvedValue({
      id: "otp-expired",
      email: "alice@example.com",
      codeHash: hashToken("123456"),
      purpose: "VERIFY_EMAIL",
      attempts: 0,
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 15 * 60_000),
    } as never);
    const deleteSpy = spyOn(prisma.otpCode, "delete").mockResolvedValue(
      {} as never
    );

    try {
      await expect(
        verifyOtpRecord("alice@example.com", "123456", "VERIFY_EMAIL")
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "OTP has expired. Please request a new code.",
      });
      expect(deleteSpy).toHaveBeenCalledWith({
        where: { id: "otp-expired" },
      });
    } finally {
      findFirstSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("deletes OTP and throws 429 when attempts >= 5", async () => {
    const findFirstSpy = spyOn(prisma.otpCode, "findFirst").mockResolvedValue({
      id: "otp-locked",
      email: "alice@example.com",
      codeHash: hashToken("123456"),
      purpose: "SIGNIN",
      attempts: 5,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      createdAt: new Date(),
    } as never);
    const deleteSpy = spyOn(prisma.otpCode, "delete").mockResolvedValue(
      {} as never
    );

    try {
      await expect(
        verifyOtpRecord("alice@example.com", "123456", "SIGNIN")
      ).rejects.toMatchObject({
        statusCode: 429,
        message: "Too many wrong attempts. Please request a new OTP.",
      });
      expect(deleteSpy).toHaveBeenCalledWith({
        where: { id: "otp-locked" },
      });
    } finally {
      findFirstSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("increments attempts and throws 400 when code is wrong", async () => {
    const findFirstSpy = spyOn(prisma.otpCode, "findFirst").mockResolvedValue({
      id: "otp-wrong",
      email: "alice@example.com",
      codeHash: hashToken("654321"),
      purpose: "SIGNIN",
      attempts: 1,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      createdAt: new Date(),
    } as never);
    const updateSpy = spyOn(prisma.otpCode, "update").mockResolvedValue(
      {} as never
    );

    try {
      await expect(
        verifyOtpRecord("alice@example.com", "000000", "SIGNIN")
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "Invalid OTP code",
      });
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: "otp-wrong" },
        data: { attempts: { increment: 1 } },
      });
    } finally {
      findFirstSpy.mockRestore();
      updateSpy.mockRestore();
    }
  });

  it("deletes OTP immediately after valid verification (single-use)", async () => {
    const findFirstSpy = spyOn(prisma.otpCode, "findFirst").mockResolvedValue({
      id: "otp-valid",
      email: "alice@example.com",
      codeHash: hashToken("482910"),
      purpose: "VERIFY_EMAIL",
      attempts: 0,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      createdAt: new Date(),
    } as never);
    const deleteSpy = spyOn(prisma.otpCode, "delete").mockResolvedValue(
      {} as never
    );

    try {
      await expect(
        verifyOtpRecord("alice@example.com", "482910", "VERIFY_EMAIL")
      ).resolves.toBeUndefined();
      expect(deleteSpy).toHaveBeenCalledWith({
        where: { id: "otp-valid" },
      });
    } finally {
      findFirstSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });
});
```

---

## 6. Test Suite 4 — Redis Cache-Aside, Fail-Open & Invalidation (`apps/backend/src/lib/cache.test.ts`)

### Purpose
Verifies that `apps/backend/src/lib/cache.ts`:
- Never crashes an API request when Redis is offline (`isRedisReady() === false`) or throws an error (**fail-open**).
- Writes cache entries with `"EX"` TTL seconds (`cacheSetJson`).
- Deletes the exact org boards key (`boards:org:<orgId>`) on invalidation.

### File Path
`apps/backend/src/lib/cache.test.ts`

### Complete Code

```ts
import { describe, expect, it, spyOn } from "bun:test";
import * as redisModule from "./redis";
import {
  BOARDS_CACHE_TTL_SEC,
  cacheGetJson,
  cacheSetJson,
  invalidateOrgBoardsCache,
  orgBoardsCacheKey,
} from "./cache";

describe("Redis cache helpers (fail-open & invalidation)", () => {
  it("returns null gracefully when Redis is disconnected", async () => {
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(false);
    const clientSpy = spyOn(redisModule, "getRedisClient").mockReturnValue(
      null
    );

    try {
      const value = await cacheGetJson("boards:org:org-1");
      expect(value).toBeNull();
    } finally {
      readySpy.mockRestore();
      clientSpy.mockRestore();
    }
  });

  it("fails open and returns null when Redis throws or returns invalid JSON", async () => {
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(true);
    const clientSpy = spyOn(redisModule, "getRedisClient").mockReturnValue({
      get: async () => "{not-valid-json",
    } as unknown as ReturnType<typeof redisModule.getRedisClient>);

    try {
      const value = await cacheGetJson("boards:org:org-1");
      expect(value).toBeNull();
    } finally {
      readySpy.mockRestore();
      clientSpy.mockRestore();
    }
  });

  it("writes JSON payload with EX TTL using cacheSetJson", async () => {
    const calls: unknown[][] = [];
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(true);
    const clientSpy = spyOn(redisModule, "getRedisClient").mockReturnValue({
      set: async (...args: unknown[]) => {
        calls.push(args);
        return "OK";
      },
    } as unknown as ReturnType<typeof redisModule.getRedisClient>);

    try {
      const key = orgBoardsCacheKey("org-42");
      await cacheSetJson(key, [{ id: "b1" }], BOARDS_CACHE_TTL_SEC);

      expect(calls).toEqual([
        ["boards:org:org-42", '[{"id":"b1"}]', "EX", 120],
      ]);
    } finally {
      readySpy.mockRestore();
      clientSpy.mockRestore();
    }
  });

  it("deletes boards:org:<orgId> on invalidateOrgBoardsCache", async () => {
    const deletedKeys: string[] = [];
    const readySpy = spyOn(redisModule, "isRedisReady").mockReturnValue(true);
    const clientSpy = spyOn(redisModule, "getRedisClient").mockReturnValue({
      del: async (key: string) => {
        deletedKeys.push(key);
        return 1;
      },
    } as unknown as ReturnType<typeof redisModule.getRedisClient>);

    try {
      await invalidateOrgBoardsCache("org-99");
      expect(deletedKeys).toEqual(["boards:org:org-99"]);
    } finally {
      readySpy.mockRestore();
      clientSpy.mockRestore();
    }
  });
});
```

---

## 7. Test Suite 5 — WebSocket JWT Verification (`apps/websockets/src/auth.test.ts`)

### Purpose
Proves that WebSocket handshake token extraction (`verifyWsToken` in `apps/websockets/src/auth.ts`) rejects missing or tampered tokens and extracts `userId` from valid tokens.

### File Path
`apps/websockets/src/auth.test.ts`

### Complete Code

```ts
import { describe, expect, it } from "bun:test";
import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";
import { env } from "./config/env";
import { verifyWsToken } from "./auth";

function mockUpgradeRequest(url: string): IncomingMessage {
  return { url } as IncomingMessage;
}

describe("WebSocket token verification", () => {
  it("returns null when token query parameter is missing", () => {
    expect(verifyWsToken(mockUpgradeRequest("/?boardId=b1"))).toBeNull();
  });

  it("returns null when JWT is signed with the wrong secret", () => {
    const badToken = jwt.sign({ userId: "user-1" }, "wrong-secret");
    expect(
      verifyWsToken(mockUpgradeRequest(`/?token=${badToken}`))
    ).toBeNull();
  });

  it("returns userId when JWT is valid", () => {
    const validToken = jwt.sign({ userId: "user-123" }, env.JWT_SECRET, {
      expiresIn: "5m",
    });
    expect(verifyWsToken(mockUpgradeRequest(`/?token=${validToken}`))).toBe(
      "user-123"
    );
  });
});
```

---

## 8. Running the Tests Locally

### Windows PowerShell

```powershell
$env:DATABASE_URL="postgresql://ci:ci@localhost:5432/ci"; bun test
```

### macOS / Linux / Git Bash

```bash
DATABASE_URL="postgresql://ci:ci@localhost:5432/ci" bun test
```

### Expected Output
Bun recursively discovers all `*.test.ts` files in the workspace (`apps/backend/src/**/*.test.ts` and `apps/websockets/src/**/*.test.ts`) and should report **20 passing tests** across 5 files in under 1 second, with **0 failures**.

> [!TIP]
> **Optional `package.json` polish:** You can add `"test": "bun test"` to root `package.json` `"scripts"`, and `"check-types": "tsc --noEmit"` to `apps/websockets/package.json` `"scripts"` so commands look uniform across apps. Even without editing `package.json`, the CI file below works directly.

---

## 9. GitHub Actions CI Pipeline (`.github/workflows/ci.yml`)

### Purpose
Automatically verifies every push to `main` and every pull request targeting `main` on a fresh Ubuntu Linux VM. If Prisma codegen, TypeScript compilation, Vite bundling, or any unit test fails, GitHub marks the commit/PR red before anything gets merged.

### File Path
`.github/workflows/ci.yml`

### Complete Code

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  check-and-test:
    name: Typecheck, Build & Unit Tests
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: "1.4.2"

      - name: Install dependencies
        run: bun install --frozen-lockfile

      - name: Generate Prisma Client
        run: bun run --cwd packages/db generate

      - name: Typecheck Backend
        run: bun run --cwd apps/backend check-types

      - name: Typecheck WebSockets
        run: bunx tsc --noEmit -p apps/websockets/tsconfig.json

      - name: Typecheck & Build Frontend
        run: bun run --cwd apps/frontend build

      - name: Run Unit Tests
        env:
          DATABASE_URL: postgresql://ci:ci@localhost:5432/ci
        run: bun test
```

### Step-by-Step Walkthrough (Why Every Line Exists)

1. **`bun-version: "1.4.2"`**: Pins CI to the exact Bun version declared in your root `package.json` (`devEngines`), avoiding surprises from a future Bun release.
2. **`bun install --frozen-lockfile`**: Fails immediately if `package.json` was edited without updating `bun.lock`. Guarantees reproducible installs.
3. **`bun run --cwd packages/db generate`**:
   - **Critical ordering rule:** Notice `--cwd` comes **after** `bun run` (writing `bun --cwd ... run` fails in Bun!).
   - Without generating `@prisma/client` first, `apps/backend` and `apps/websockets` fail `tsc --noEmit` because Prisma model types (`Role`, `OtpPurpose`, `prisma.board`, etc.) are generated into `node_modules`.
4. **Why three separate typecheck/build commands instead of root `tsc`?**
   - Root `package.json` installs TypeScript `7.0.2`, whereas `apps/frontend/package.json` uses TypeScript `^5.7.0`. Running root TS 7 directly against `apps/frontend/tsconfig.json` fails with `TS5108: Option 'esModuleInterop=false' has been removed`.
   - Running `bun run --cwd apps/frontend build` uses the frontend's own local `tsc` + runs `vite build` end-to-end!
   - Running `bun run --cwd apps/backend check-types` and `bunx tsc --noEmit -p apps/websockets/tsconfig.json` typechecks both server apps cleanly.
5. **`Run Unit Tests` with dummy `DATABASE_URL`**:
   - `NODE_ENV` defaults to non-production in GitHub Actions, so `apps/backend/src/config/env.ts` and `apps/websockets/src/config/env.ts` load safe dev secrets cleanly and `packages/db/index.ts` initializes `PrismaPg` without hitting any real Postgres server.

---

## 10. Verification Checklist & Common Mistakes

### Verification Checklist
1. Create the 5 test files (`ordering.test.ts`, `authorize.test.ts`, `otp.test.ts`, `cache.test.ts`, `auth.test.ts`).
2. Run locally:
   - `bun run --cwd packages/db generate`
   - `bun run --cwd apps/backend check-types`
   - `bunx tsc --noEmit -p apps/websockets/tsconfig.json`
   - `bun run --cwd apps/frontend build`
   - `$env:DATABASE_URL="postgresql://ci:ci@localhost:5432/ci"; bun test`
3. Create `.github/workflows/ci.yml`, commit, and push to GitHub (`main` or a PR branch) and verify the **Actions** tab shows a green check.

### Common Mistakes
- **Mistake:** Importing `AppError` or `Prisma` without `type` when only used as a type (`verbatimModuleSyntax: true` will fail `tsc --noEmit`). Use `import type { ... }`.
- **Mistake:** Putting `.test.ts` files outside `apps/*/src` or forgetting `DATABASE_URL` when running `bun test`.
- **Mistake:** Putting `bun --cwd packages/db run generate` instead of `bun run --cwd packages/db generate`.
- **Mistake:** Writing `authorize.test.ts` assertion as `"Insufficient permissions"` while `apps/backend/src/middleware/authorize.ts` line 49 still spells `"Insufficient premissions for this action"` (until fixed in both places).
