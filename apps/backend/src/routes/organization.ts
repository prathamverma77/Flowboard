import crypto from "node:crypto";
import { Router } from "express";
import { prisma } from "db";
import { env } from "../config/env";
import { sendInviteEmail } from "../lib/mailer";
import { hashToken } from "../lib/tokens";
import {
  invalidateMembershipCache,
  invalidateOrgBoardsCache,
} from "../lib/cache";
import { emitForceLeaveOrg } from "../lib/realtime";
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

  void invalidateMembershipCache(userId, organization.id);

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

  const [orgMembers, orgBoards] = await Promise.all([
    prisma.membership.findMany({
      where: { orgId },
      select: { userId: true },
    }),
    prisma.board.findMany({
      where: { orgId },
      select: { id: true },
    }),
  ]);

  await prisma.organization.delete({ where: { id: orgId } });
  void invalidateOrgBoardsCache(orgId);
  const boardIds = orgBoards.map((b) => b.id);
  for (const m of orgMembers) {
    void invalidateMembershipCache(m.userId, orgId);
    void emitForceLeaveOrg({ userId: m.userId, boardIds });
  }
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
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, status: "PENDING" },
      data: { status: "ACCEPTED" },
    });

    if (claimed.count === 0) {
      throw new AppError(400, "Invitation has already been used");
    }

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

  void invalidateMembershipCache(userId, invitation.orgId);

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

  void invalidateMembershipCache(targetUserId, orgId);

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

  void invalidateMembershipCache(currentUserId, orgId);
  void invalidateMembershipCache(newOwnerId, orgId);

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

  const orgBoards = await prisma.board.findMany({
    where: { orgId },
    select: { id: true },
  });
  const boardIds = orgBoards.map((b) => b.id);

  await prisma.$transaction([
    prisma.membership.delete({
      where: { userId_orgId: { userId: targetUserId, orgId } },
    }),
    ...(boardIds.length > 0
      ? [
          prisma.issue.updateMany({
            where: { boardId: { in: boardIds }, assigneeId: targetUserId },
            data: { assigneeId: null },
          }),
        ]
      : []),
  ]);

  void invalidateMembershipCache(targetUserId, orgId);
  void invalidateOrgBoardsCache(orgId);
  void emitForceLeaveOrg({
    userId: targetUserId,
    boardIds,
  });

  return res.status(200).json({
    message: "Member removed successfully",
  });
});

export default router;