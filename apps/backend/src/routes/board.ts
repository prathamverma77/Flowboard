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

// POST ROUTE TO CREATE A NEW PROJECT BOARD
router.post("/board", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { title, orgId } = parseInput(createBoardSchema, req.body); // Zod validation

    //verify the user that it belongs to the organization
    await requireOrgRole(userId, orgId); // Throws 403 if not a member

    //create the board with default sections in one transaction
    const board = await prisma.board.create({
        data: {
            title,
            orgId,
            sections: {
                create: [
                    { title: "To Do" },
                    { title: "In Progress" },
                    { title: "Done" },
                ],
            },
        },
        include: {
            sections: true,
        },
    });

    return res.status(201).json({
        message: "Board created",
        board,
    });
});


//GET BOARDS ROUTE
router.get("/boards", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId } = parseInput(getBoardsQuerySchema, req.query);

    //check membership
    await requireOrgRole(userId, orgId);

    const boards = await prisma.board.findMany({
        where: { orgId },
        include: {
            sections: {
                orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                include: {
                    issues: {
                        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                    }, //it'll return full nested kanban data for instant fronend rendering
                },
            },
        },
        orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({ boards });
});


//UPDATE BOARD ROUTE
router.put("/board", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { boardId, title } = parseInput(updateBoardSchema, req.body);

    // Phase 1: Verify user belongs to this board's org before updating
    await requireBoardAccess(userId, boardId);

    const updated = await prisma.board.update({
        where: { id: boardId },
        data: { title },
    });
    return res.status(200).json({
        message: "Board updated",
        board: updated,
    });
});


//DELETE BOARD ROUTE
router.delete("/board", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { boardId } = parseInput(boardIdBodySchema, req.body);

    // Phase 1: Restrict board deletion to org OWNER or ADMIN
    await requireBoardAccess(userId, boardId, ["OWNER", "ADMIN"]);

    await prisma.board.delete({ where: { id: boardId } });
    return res.status(200).json({
        message: "Board deleted successfully",
    });
});

export default router;