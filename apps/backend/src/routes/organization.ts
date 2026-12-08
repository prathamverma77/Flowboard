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

router.use(authMiddleware); //all routes below require the valid jwt

// Note (Phase 1): Express 5 automatically forwards thrown/async errors to the global errorHandler,
// so routes no longer need repetitive try/catch blocks.

// POST/ CREATE ORGANIZATION ROUTE
router.post("/organization", async (req: AuthRequest, res) => {
    // Phase 1: getAuthUserId throws 401 if missing; parseInput validates & trims req.body via Zod
    const userId = getAuthUserId(req);
    const { name, description } = parseInput(createOrgSchema, req.body);

    // atomic transaction: Org + Owner Membership
    const organization = await prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({
            data: { name, description },
        });

        await tx.membership.create({
            data: {
                userId,
                orgId: org.id,
                role: "OWNER",
            },
        });

        return org;
    });

    return res.status(201).json({
        message: "Organization created",
        organization,
    });
});


//GET ORGANIZATIONS ROUTE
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

    const orgs = memberships.map((m) => ({
        ...m.organization,
        role: m.role,
    }));

    return res.status(200).json({ organizations: orgs });
});


//DELETE ORGANIZATION ROUTE
router.delete("/organization", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = parseInput(orgIdBodySchema, req.body);

    //permission check: must be the Owner
    // Phase 1: Replaced manual membership lookup with centralized RBAC guard (throws 403 if not OWNER)
    await requireOrgRole(userId, orgId, ["OWNER"]);

    await prisma.organization.delete({ where: { id: orgId } });
    return res.status(200).json({
        message: "Organization deleted successfully",
    });
});

//INVITE ORGANIZATION ROUTE
router.post("/invite", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { email, orgId } = parseInput(inviteSchema, req.body);

    //verify inviter is OWNER or ADMIN
    // Phase 1: Centralized role check via requireOrgRole
    await requireOrgRole(userId, orgId, ["OWNER", "ADMIN"]);

    //check if target user exists in Flowboard
    const targetUser = await prisma.user.findUnique({ where: { email } });
    if (!targetUser) {
        throw new AppError(404, "User with this email is not registered yet");
    }

    //check if already a member
    const existing = await prisma.membership.findUnique({
        where: { userId_orgId: { userId: targetUser.id, orgId } },
    });
    if (existing) {
        throw new AppError(409, "User is already a member of this organization");
    }

    //In a production setup the email is supposed to be send
    //Directly creating member 
    const membership = await prisma.membership.create({
        data: {
            userId: targetUser.id,
            orgId,
            role: "MEMBER",
        },
    });

    return res.status(201).json({
        message: "User invited and added to the organization",
        membership,
    });
});


// ACCEPT ROUTE
router.post("/accept", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = parseInput(orgIdBodySchema, req.body);

    // Phase 1: Verify the organization exists before upserting membership (returns clean 404 instead of DB error)
    const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true },
    });
    if (!org) {
        throw new AppError(404, "Organization not found");
    }

    //creates the membership if not already joined
    const membership = await prisma.membership.upsert({
        where: { userId_orgId: { userId, orgId } },
        update: {},
        create: {
            userId,
            orgId,
            role: "MEMBER",
        },
    });

    return res.status(200).json({
        message: "Invite accepted",
        membership,
    });
});


// DELETE MEMBERSHIP ROUTE
router.delete("/membership", async (req: AuthRequest, res) => {
    const currentUserId = getAuthUserId(req);
    const { userId: targetUserId, orgId } = parseInput(
        deleteMembershipSchema,
        req.body
    );

    // Phase 1: Verify current user belongs to this org (throws 403 if not)
    const currentUserMembership = await requireOrgRole(currentUserId, orgId);

    //users can remove themselves (leave), or owner/admin can remove other 
    const isSelf = currentUserId === targetUserId;
    const isPrivileged =
        currentUserMembership.role === "OWNER" ||
        currentUserMembership.role === "ADMIN";

    if (!isSelf && !isPrivileged) {
        throw new AppError(403, "Not authorized to remove members");
    }

    // Phase 1: Ensure target membership exists & prevent removing the org OWNER (must delete org instead)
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

    return res.status(200).json({
        message: "Member removed successfully",
    });
});

export default router;
