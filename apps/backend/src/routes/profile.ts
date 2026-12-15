import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { parseInput, updateProfileSchema } from "../schemas";
import { getAuthUserId } from "../middleware/authorize";
import { invalidateOrgBoardsCache } from "../lib/cache";

const router = Router();
router.use(authMiddleware);


//GET /me - fetch logged in user's profile
router.get("/me", async(req:AuthRequest, res) =>{
    const userId = getAuthUserId(req);

    const user = await prisma.user.findUnique({
        where: {id: userId},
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

    if(!user) {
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

//Patch /me - update name or avatarUrl
router.patch("/me", async(req: AuthRequest, res)=>{
    const userId = getAuthUserId(req);
    const {name, avatarUrl} = parseInput(updateProfileSchema, req.body);

    const updated = await prisma.user.update({
        where: {id: userId},
        data: {
            ...(name !== undefined && {name}),
            ...(avatarUrl !== undefined && {avatarUrl}),
        },
        select: {
            id: true,
            email: true,
            name: true,
            avatarUrl: true,
            isVerified: true,
        },
    });

    const memberships = await prisma.membership.findMany({
        where: { userId },
        select: { orgId: true },
    });
    for (const m of memberships) {
        void invalidateOrgBoardsCache(m.orgId);
    }

    return res.status(200).json({
        message:"Profile updated", user:updated
    });
});

export default router;