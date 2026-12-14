import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId, requireOrgRole } from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import { createLabelSchema, getLabelsQuerySchema, parseInput } from "../schemas";
import { invalidateOrgBoardsCache } from "../lib/cache";

const router = Router();
router.use(authMiddleware);

//GET ROUTE FOR LABELS
router.get("/labels", async(req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const {orgId} = parseInput(getLabelsQuerySchema, req.query);

    await requireOrgRole(userId, orgId);

    const labels = await prisma.label.findMany({
        where: {orgId},
        orderBy: {name: "asc"},
    });

    return res.status(200).json({labels});
});

//POST ROUTER FOR LABEL
router.post("/label", async(req:AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const {orgId, name, color} =  parseInput(createLabelSchema, req.body);

    await requireOrgRole(userId, orgId);

    const label = await prisma.label.create({
        data: {
            orgId,
            name,
            ...(color && {color}),
        },
    });

    void invalidateOrgBoardsCache(orgId);

    return res.status(201).json({message: "Label created", label});
});

//DELETE LABEL ROUTER (OWNER or ADMIN)
router.delete("/label/:labelId", async(req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const {labelId}  = req.params;

    if(typeof labelId !== "string" || !labelId) {
        throw new AppError(400, "Invalid labelId");
    }

    const label = await prisma.label.findUnique({
        where: {id: labelId},
        select: {id: true, orgId: true},
    });

    if(!label) {
        throw new AppError(404, "Label not found");
    }

    await requireOrgRole(userId, label.orgId, ["OWNER", "ADMIN"]);

    await prisma.label.delete({where: {id: labelId}});
    void invalidateOrgBoardsCache(label.orgId);
    return res.status(200).json({message: "Label deleted", labelId});
});

export default router