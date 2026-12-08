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

//POST ROUTER FOR ADDING NEW COLUMN IN A BOARD
router.post("/section", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { title, boardId } = parseInput(createSectionSchema, req.body);

    // Phase 1: Confirm board exists and user belongs to its org
    await requireBoardAccess(userId, boardId);

    const section = await prisma.section.create({
        data: { title, boardId },
    });
    return res.status(201).json({
        message: "Section created",
        section,
    });
});


//GET ROUTER TO GET THE SECTIONS CREATED
router.get("/sections", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { boardId } = parseInput(getSectionsQuerySchema, req.query);

    // Phase 1: Confirm board membership before returning columns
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
    return res.status(200).json({
        sections,
    });
});


//PUT ROUTER IN SECTIONS TO UPDATE THE TITLE
router.put("/section", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { sectionId, title } = parseInput(updateSectionSchema, req.body);

    // Phase 1: Resolve section -> board -> org membership
    await requireSectionAccess(userId, sectionId);

    const updated = await prisma.section.update({
        where: { id: sectionId },
        data: { title },
    });
    return res.status(200).json({
        message: "Section updated",
        section: updated,
    });
});


//DELETE ROUTER IN SECTIONS
router.delete("/section", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { sectionId } = parseInput(sectionIdBodySchema, req.body);

    // Phase 1: Verify user belongs to this section's org before deleting
    await requireSectionAccess(userId, sectionId);

    await prisma.section.delete({
        where: { id: sectionId },
    });
    return res.status(200).json({
        message: "Section deleted",
    });
});

export default router;