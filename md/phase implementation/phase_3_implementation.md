  # Phase 3 Implementation Guide: Tokenized Invitations & Team Management

  > **Scope:** Implements **Phase 3** of [backend_v2_roadmap.md](../backend_v2_roadmap.md) across `packages/db` and `apps/backend`.  
  > Every file includes **why it exists**, **what it changes**, and **complete TypeScript code** compatible with `strict: true`, `verbatimModuleSyntax: true`, `noUncheckedIndexedAccess: true`, and **Express 5**.

  ---

  ## Table of Contents
  1. [What Phase 3 Changes & Why](#1-what-phase-3-changes--why)
  2. [File Map (Created vs. Edited)](#2-file-map-created-vs-edited)
  3. [Step 1 — Database Updates (`packages/db`)](#3-step-1--database-updates-packagesdb)
    - [EDIT: `packages/db/prisma/schema.prisma`](#edit-packagesdbprismaschemaprisma)
  4. [Step 2 — Invite Email, Schemas & Organization Routes (`apps/backend/src/`)](#4-step-2--invite-email-schemas--organization-routes-appsbackendsrc)
    - [EDIT: `apps/backend/src/lib/mailer.ts`](#edit-appsbackendsrclibmailerts)
    - [EDIT: `apps/backend/src/schemas/index.ts`](#edit-appsbackendsrcschemasindexts)
    - [EDIT: `apps/backend/src/routes/organization.ts`](#edit-appsbackendsrcroutesorganizationts)
  5. [Verification Checklist](#5-verification-checklist)

  ---

  ## 1. What Phase 3 Changes & Why

  | Problem in Current Codebase | Phase 3 Fix |
  | :--- | :--- |
  | `POST /invite` immediately adds users to an org without their consent, and fails if they haven't signed up yet. | **Tokenized `Invitation` Model:** Generates a crypto-random invite link (`FRONTEND_URL/invite?token=...`) and emails it—works even before the person registers! |
  | `POST /accept` lets *any* user join *any* organization just by guessing/sending an `orgId`. | **Email-Verified Acceptance:** `POST /accept` requires `{ token }`, checks expiration + `PENDING` status, and verifies the logged-in user's `email` matches `invitation.email`. |
  | Admins can't see who is invited, cancel pending invites, list members with names/avatars, or promote/demote roles. | **Team Management Routes:** Adds `GET /invitations`, `DELETE /invite/:inviteId`, `GET /organization/:orgId/members`, `PATCH /membership/role`, and `POST /organization/transfer-ownership`. |

  > **Packages needed:** None! Phase 3 uses Node's built-in `node:crypto`, `nodemailer` (from Phase 2), and `zod`/`prisma`.

  ---

  ## 2. File Map (Created vs. Edited)

  ```text
  packages/db/
  └── prisma/schema.prisma                  [EDIT] Add InviteStatus enum + Invitation model

  apps/backend/src/
  ├── lib/mailer.ts                         [EDIT] Add sendInviteEmail() helper
  ├── schemas/index.ts                      [EDIT] Update inviteSchema + add accept/role/transfer schemas
  └── routes/organization.ts                [EDIT] Tokenized invites, member list, role management & ownership transfer
  ```

  *(No changes needed to `apps/backend/index.ts`—all new routes live inside `organization.ts`, which is already mounted.)*

  ---

  ## 3. Step 1 — Database Updates (`packages/db`)

  ### EDIT: `packages/db/prisma/schema.prisma`

  **Why:**
  - Stores SHA-256 hashed invitation tokens (`tokenHash`), target `email`, assigned `role` (`ADMIN | MEMBER`), `status` (`PENDING | ACCEPTED | REVOKED`), and 7-day `expiresAt`.
  - Adds `sentInvitations` on `User` and `invitations` on `Organization`.

  Update `User`, `Organization`, and add `enum InviteStatus` + `model Invitation`:

  ```prisma
  enum InviteStatus {
    PENDING
    ACCEPTED
    REVOKED
  }

  model User {
    id              String         @id @default(cuid())
    email           String         @unique
    name            String?
    password        String?
    googleId        String?        @unique
    avatarUrl       String?
    isVerified      Boolean        @default(false)
    memberships     Membership[]
    comments        Comment[]
    refreshTokens   RefreshToken[]
    sentInvitations Invitation[]   @relation("SentInvitations")
    createdAt       DateTime       @default(now())
    updatedAt       DateTime       @updatedAt
  }

  model Organization {
    id          String       @id @default(cuid())
    name        String
    description String?
    memberships Membership[]
    boards      Board[]
    invitations Invitation[]
    createdAt   DateTime     @default(now())
    updatedAt   DateTime     @updatedAt
  }

  // ... keep Membership, Board, Section, Issue, Comment, RefreshToken, OtpCode ...

  model Invitation {
    id          String       @id @default(cuid())
    email       String
    orgId       String
    role        Role         @default(MEMBER)
    tokenHash   String       @unique
    invitedById String
    status      InviteStatus @default(PENDING)
    expiresAt   DateTime
    createdAt   DateTime     @default(now())
    updatedAt   DateTime     @updatedAt

    organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
    invitedBy    User         @relation("SentInvitations", fields: [invitedById], references: [id], onDelete: Cascade)

    @@index([orgId, status])
    @@index([email])
  }
  ```

  Apply the migration and regenerate Prisma Client:

  ```bash
  bun run --cwd packages/db migrate --name add_invitations
  ```

  ---

  ## 4. Step 2 — Invite Email, Schemas & Organization Routes (`apps/backend/src/`)

  ### EDIT: `apps/backend/src/lib/mailer.ts`

  **Why:** Adds `sendInviteEmail` using your existing Nodemailer SMTP transport (with terminal console fallback in local dev if SMTP creds are empty).

  1. Update line 2 of `mailer.ts` to import `Role`:
    ```typescript
    import type { OtpPurpose, Role } from "db";
    ```
  2. Add `sendInviteEmail` at the bottom of `apps/backend/src/lib/mailer.ts`:

  ```typescript
  export async function sendInviteEmail(
    to: string,
    orgName: string,
    inviterEmail: string,
    role: Role,
    inviteLink: string
  ): Promise<void> {
    const subject = `You're invited to join ${orgName} on FlowBoard`;

    const html = `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
        <h2>Join ${orgName} on FlowBoard</h2>
        <p><strong>${inviterEmail}</strong> invited you to join <strong>${orgName}</strong> as a <strong>${role}</strong>.</p>
        <p style="margin: 24px 0;">
          <a href="${inviteLink}" style="background: #18181b; color: #fff; padding: 10px 18px; text-decoration: none; border-radius: 6px;">
            Accept Invitation
          </a>
        </p>
        <p style="color: #71717a; font-size: 13px;">
          This invitation expires in 7 days. Sign in with <strong>${to}</strong> to accept it.
        </p>
      </div>
    `;

    await sendEmail(
      to,
      subject,
      html,
      `Invite Link for ${to} (${orgName} - ${role}): ${inviteLink}`
    );
  }
  ```

  ---

  ### EDIT: `apps/backend/src/schemas/index.ts`

  **Why:** Updates `inviteSchema` to support `role` (`ADMIN | MEMBER`), updates `acceptInviteSchema` to require `{ token }`, and adds schemas for listing invites, updating member roles, and transferring org ownership.

  Replace the `// Organizations` schemas section in `apps/backend/src/schemas/index.ts` with:

  ```typescript
  // Organizations & Phase 3 Invitations / Memberships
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
    role: z.enum(["ADMIN", "MEMBER"]).default("MEMBER"),
  });

  export const acceptInviteSchema = z.object({
    token: z.string().min(1, "Invitation token is required"),
  });

  export const getInvitationsQuerySchema = z.object({
    orgId: z.string().min(1, "orgId query parameter is required"),
  });

  export const updateMemberRoleSchema = z.object({
    userId: z.string().min(1, "userId is required"),
    orgId: z.string().min(1, "orgId is required"),
    role: z.enum(["ADMIN", "MEMBER"]),
  });

  export const transferOwnershipSchema = z.object({
    orgId: z.string().min(1, "orgId is required"),
    newOwnerId: z.string().min(1, "newOwnerId is required"),
  });

  export const deleteMembershipSchema = z.object({
    userId: z.string().min(1, "userId is required"),
    orgId: z.string().min(1, "orgId is required"),
  });
  ```

  ---

  ### EDIT: `apps/backend/src/routes/organization.ts`

  **Why:**
  - Replaces instant-add `/invite` and open `/accept` with **tokenized email invitations**.
  - Adds `GET /invitations?orgId=...` and `DELETE /invite/:inviteId` for managing pending invites.
  - Adds `GET /organization/:orgId/members`, `PATCH /membership/role`, and `POST /organization/transfer-ownership` for real SaaS workspace administration.

  ```typescript
  import crypto from "node:crypto";
  import { Router } from "express";
  import { prisma } from "db";
  import { env } from "../config/env";
  import { sendInviteEmail } from "../lib/mailer";
  import { hashToken } from "../lib/tokens";
  import { authMiddleware, type AuthRequest } from "../middleware/auth";
  import { getAuthUserId, requireOrgRole } from "../middleware/authorize";
  import { AppError } from "../middleware/errorHandler";
  import { otpLimiter } from "../middleware/rateLimiter";
  import {
    acceptInviteSchema,
    createOrgSchema,
    deleteMembershipSchema,
    getInvitationsQuerySchema,
    inviteSchema,
    orgIdBodySchema,
    parseInput,
    transferOwnershipSchema,
    updateMemberRoleSchema,
  } from "../schemas";

  const INVITE_TTL_DAYS = 7;

  const router = Router();
  router.use(authMiddleware);

  // POST /organization - Create workspace & assign creator as OWNER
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

    return res.status(201).json({
      message: "Organization created",
      organization,
    });
  });

  // GET /organizations - List all organizations user belongs to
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

  // DELETE /organization - Delete workspace (OWNER only)
  router.delete("/organization", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = parseInput(orgIdBodySchema, req.body);

    await requireOrgRole(userId, orgId, ["OWNER"]);

    await prisma.organization.delete({ where: { id: orgId } });
    return res.status(200).json({
      message: "Organization deleted successfully",
    });
  });

  // POST /invite - Create tokenized invite & send email (OWNER or ADMIN)
  router.post("/invite", otpLimiter, async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { email, orgId, role } = parseInput(inviteSchema, req.body);

    await requireOrgRole(userId, orgId, ["OWNER", "ADMIN"]);

    const normalizedEmail = email.toLowerCase();

    // Check if user with this email is already a member
    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingUser) {
      const existingMembership = await prisma.membership.findUnique({
        where: { userId_orgId: { userId: existingUser.id, orgId } },
      });
      if (existingMembership) {
        throw new AppError(409, "User is already a member of this organization");
      }
    }

    const [org, inviter] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: orgId },
        select: { name: true },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      }),
    ]);

    if (!org || !inviter) {
      throw new AppError(404, "Organization or inviter not found");
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(
      Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000
    );

    // Revoke any previous pending invite for the same email + org before issuing a new one
    const invitation = await prisma.$transaction(async (tx) => {
      await tx.invitation.updateMany({
        where: { email: normalizedEmail, orgId, status: "PENDING" },
        data: { status: "REVOKED" },
      });

      return tx.invitation.create({
        data: {
          email: normalizedEmail,
          orgId,
          role,
          tokenHash,
          invitedById: userId,
          expiresAt,
        },
        select: {
          id: true,
          email: true,
          orgId: true,
          role: true,
          status: true,
          expiresAt: true,
          createdAt: true,
        },
      });
    });

    const inviteLink = `${env.FRONTEND_URL}/invite?token=${rawToken}`;
    await sendInviteEmail(normalizedEmail, org.name, inviter.email, role, inviteLink);

    return res.status(201).json({
      message: "Invitation sent",
      invitation,
    });
  });

  // GET /invitations?orgId=... - List pending invitations for an org (OWNER or ADMIN)
  router.get("/invitations", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = parseInput(getInvitationsQuerySchema, req.query);

    await requireOrgRole(userId, orgId, ["OWNER", "ADMIN"]);

    const invitations = await prisma.invitation.findMany({
      where: {
        orgId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        invitedBy: { select: { id: true, email: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({ invitations });
  });

  // DELETE /invite/:inviteId - Revoke a pending invitation (OWNER or ADMIN)
  router.delete("/invite/:inviteId", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { inviteId } = req.params;

    if (typeof inviteId !== "string" || !inviteId) {
      throw new AppError(400, "Invalid inviteId");
    }

    const invitation = await prisma.invitation.findUnique({
      where: { id: inviteId },
      select: { id: true, orgId: true, status: true },
    });

    if (!invitation) {
      throw new AppError(404, "Invitation not found");
    }

    await requireOrgRole(userId, invitation.orgId, ["OWNER", "ADMIN"]);

    if (invitation.status !== "PENDING") {
      throw new AppError(400, "Only pending invitations can be revoked");
    }

    await prisma.invitation.update({
      where: { id: inviteId },
      data: { status: "REVOKED" },
    });

    return res.status(200).json({ message: "Invitation revoked" });
  });

  // POST /accept - Accept tokenized invitation (must match logged-in user's email)
  router.post("/accept", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { token } = parseInput(acceptInviteSchema, req.body);

    const [currentUser, invitation] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      }),
      prisma.invitation.findUnique({
        where: { tokenHash: hashToken(token) },
      }),
    ]);

    if (!currentUser) {
      throw new AppError(404, "User not found");
    }

    if (!invitation) {
      throw new AppError(404, "Invalid invitation token");
    }

    if (invitation.status !== "PENDING") {
      throw new AppError(400, `Invitation has already been ${invitation.status.toLowerCase()}`);
    }

    if (invitation.expiresAt < new Date()) {
      throw new AppError(400, "Invitation has expired");
    }

    if (currentUser.email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new AppError(
        403,
        `This invitation was sent to ${invitation.email}. Please sign in with that account.`
      );
    }

    const membership = await prisma.$transaction(async (tx) => {
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: "ACCEPTED" },
      });

      return tx.membership.upsert({
        where: { userId_orgId: { userId, orgId: invitation.orgId } },
        update: {},
        create: {
          userId,
          orgId: invitation.orgId,
          role: invitation.role,
        },
      });
    });

    return res.status(200).json({
      message: "Invite accepted",
      membership,
    });
  });

  // GET /organization/:orgId/members - List members of an organization
  router.get("/organization/:orgId/members", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = req.params;

    if (typeof orgId !== "string" || !orgId) {
      throw new AppError(400, "Invalid orgId");
    }

    await requireOrgRole(userId, orgId);

    const memberships = await prisma.membership.findMany({
      where: { orgId },
      include: {
        user: {
          select: { id: true, email: true, name: true, avatarUrl: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    const members = memberships.map((m) => ({
      membershipId: m.id,
      userId: m.user.id,
      email: m.user.email,
      name: m.user.name,
      avatarUrl: m.user.avatarUrl,
      role: m.role,
      joinedAt: m.createdAt,
    }));

    return res.status(200).json({ members });
  });

  // PATCH /membership/role - Promote/demote member between ADMIN and MEMBER (OWNER only)
  router.patch("/membership/role", async (req: AuthRequest, res) => {
    const currentUserId = getAuthUserId(req);
    const { userId: targetUserId, orgId, role } = parseInput(
      updateMemberRoleSchema,
      req.body
    );

    await requireOrgRole(currentUserId, orgId, ["OWNER"]);

    if (currentUserId === targetUserId) {
      throw new AppError(400, "Owner cannot change their own role");
    }

    const targetMembership = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: targetUserId, orgId } },
    });

    if (!targetMembership) {
      throw new AppError(404, "Membership not found");
    }

    const updated = await prisma.membership.update({
      where: { id: targetMembership.id },
      data: { role },
    });

    return res.status(200).json({
      message: "Member role updated",
      membership: updated,
    });
  });

  // POST /organization/transfer-ownership - Transfer OWNER role to another member
  router.post("/organization/transfer-ownership", async (req: AuthRequest, res) => {
    const currentUserId = getAuthUserId(req);
    const { orgId, newOwnerId } = parseInput(transferOwnershipSchema, req.body);

    await requireOrgRole(currentUserId, orgId, ["OWNER"]);

    if (currentUserId === newOwnerId) {
      throw new AppError(400, "You are already the organization owner");
    }

    const targetMembership = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: newOwnerId, orgId } },
    });

    if (!targetMembership) {
      throw new AppError(404, "Target user is not a member of this organization");
    }

    await prisma.$transaction([
      prisma.membership.update({
        where: { userId_orgId: { userId: currentUserId, orgId } },
        data: { role: "ADMIN" },
      }),
      prisma.membership.update({
        where: { userId_orgId: { userId: newOwnerId, orgId } },
        data: { role: "OWNER" },
      }),
    ]);

    return res.status(200).json({ message: "Ownership transferred successfully" });
  });

  // DELETE /membership - Leave org or remove a member
  router.delete("/membership", async (req: AuthRequest, res) => {
    const currentUserId = getAuthUserId(req);
    const { userId: targetUserId, orgId } = parseInput(
      deleteMembershipSchema,
      req.body
    );

    const currentUserMembership = await requireOrgRole(currentUserId, orgId);
    const isSelf = currentUserId === targetUserId;
    const isPrivileged =
      currentUserMembership.role === "OWNER" ||
      currentUserMembership.role === "ADMIN";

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
      throw new AppError(
        400,
        "Organization owner cannot leave without transferring ownership or deleting the org"
      );
    }

    // Admins cannot remove other Admins (only OWNER can remove an ADMIN)
    if (
      !isSelf &&
      targetMembership.role === "ADMIN" &&
      currentUserMembership.role !== "OWNER"
    ) {
      throw new AppError(403, "Only the organization owner can remove an admin");
    }

    await prisma.membership.delete({
      where: { userId_orgId: { userId: targetUserId, orgId } },
    });

    return res.status(200).json({
      message: "Member removed successfully",
    });
  });

  export default router;
  ```

  ---

  ## 5. Verification Checklist

  1. **Typecheck after Phase 3:**
    ```bash
    bunx tsc --noEmit -p packages/db/tsconfig.json
    bunx tsc --noEmit -p apps/backend/tsconfig.json
    ```
  2. **Test Tokenized Invite Flow:**
    - User A (`OWNER`) calls `POST /invite` with `{ email: "teammate@example.com", orgId, role: "ADMIN" }` ➔ grabs the `token` from the invite link printed in your terminal (or email).
    - User A calls `GET /invitations?orgId=...` ➔ sees the pending invite (without `tokenHash` exposed).
    - **Negative test:** User C (different email) calls `POST /accept` with `{ token }` ➔ returns **`403 Forbidden`**.
    - **Positive test:** User B (`teammate@example.com`) calls `POST /accept` with `{ token }` ➔ joins as `ADMIN` and invite flips to `ACCEPTED`.
    - Re-sending `{ token }` again ➔ returns **`400` (`"Invitation has already been accepted"`)**.
  3. **Test Member & Role Management:**
    - `GET /organization/:orgId/members` ➔ lists User A (`OWNER`) and User B (`ADMIN`).
    - User A calls `PATCH /membership/role` to demote User B to `MEMBER`, or `POST /organization/transfer-ownership` to make User B the `OWNER`.
