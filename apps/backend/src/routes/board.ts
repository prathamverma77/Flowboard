import { Router } from "express";
import { prisma, type Prisma } from "db";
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
import { AppError } from "../middleware/errorHandler";
import { emitBoardEvent } from "../lib/realtime";
import {
  BOARDS_CACHE_TTL_SEC,
  cacheGetJson,
  cacheSetJson,
  invalidateOrgBoardsCache,
  orgBoardsCacheKey,
} from "../lib/cache";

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
                    { title: "To Do", position: 1000},
                    { title: "In Progress", position: 2000},
                    { title: "Done", position: 3000 },
                ],
            },
        },
        include: {
            sections: {
                orderBy: [{position: "asc"}, {createdAt: "asc"}],
            },
        },
    });

    void invalidateOrgBoardsCache(orgId);

    return res.status(201).json({
        message: "Board created",
        board,
    });
});


//GET BOARDS ROUTE updated with parameters
router.get("/boards", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { orgId, search, priority, assigneeId, labelId } = parseInput(getBoardsQuerySchema, req.query);

    //check membership
    await requireOrgRole(userId, orgId);

    const isUnfiltered = !search && !priority && !assigneeId && !labelId;
    const cacheKey = orgBoardsCacheKey(orgId);

    if (isUnfiltered) {
      const cachedBoards = await cacheGetJson<unknown[]>(cacheKey);
      if (cachedBoards) {
        res.setHeader("X-Cache", "HIT");
        return res.status(200).json({ boards: cachedBoards });
      }
    }

    const issueWhere: Prisma.IssueWhereInput = {
        ...(priority && {priority}),
        ...(assigneeId && {assigneeId}),
        ...(labelId && {labels:{some: {labelId}}}),
        ...(search &&{
            OR: [
                {title: {contains: search, mode: "insensitive"}},
                {description: {contains: search, mode: "insensitive"}},
            ],
        }),
    };

    const boards = await prisma.board.findMany({
        where: { orgId },
        include: {
            sections: {
                orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                include: {
                    issues: {
                        where: issueWhere,
                        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                        include: {
                            assignee: {
                                select: {id: true, email: true, name: true, avatarUrl: true},
                            },
                            labels: {
                                include: {label: true},
                            },
                            _count: {select: {comments: true}},
                        },
                    }, //it'll return full nested kanban data for instant fronend rendering
                },
            },
        },
        orderBy: { createdAt: "desc" },
    });

    if (isUnfiltered) {
      void cacheSetJson(cacheKey, boards, BOARDS_CACHE_TTL_SEC);
      res.setHeader("X-Cache", "MISS");
    }

    return res.status(200).json({ boards });
});


// GET AUDIT ACTIVITY ROUTE
router.get("/board/:boardId/activity", async(req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const {boardId} = req.params;

    if(typeof boardId !== "string" || !boardId) {
        throw new AppError(400, "Invalid boardId");
    }

    await requireBoardAccess(userId, boardId);

    const activities = await prisma.activityLog.findMany({
        where: {boardId},
        include: {
            user: {select: {id: true, email: true, name: true, avatarUrl: true}},
            issue: {select: {id: true, title: true}},
        },
        orderBy: {createdAt: "desc"},
        take: 50,
    });

    return res.status(200).json({activities});
});

//UPDATE BOARD ROUTE
router.put("/board", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { boardId, title } = parseInput(updateBoardSchema, req.body);

    // Phase 1: Verify user belongs to this board's org before updating
    const { board } = await requireBoardAccess(userId, boardId);

    const updated = await prisma.board.update({
        where: { id: boardId },
        data: { title },
    });

    void invalidateOrgBoardsCache(board.orgId);

    void emitBoardEvent({
        boardId: updated.id,
        actorUserId: userId,
        type: "board:updated",
        data: { board: updated },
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
    const { board } = await requireBoardAccess(userId, boardId, ["OWNER", "ADMIN"]);

    await prisma.board.delete({ where: { id: boardId } });
    void invalidateOrgBoardsCache(board.orgId);

    void emitBoardEvent({
        boardId,
        actorUserId: userId,
        type: "board:deleted",
        data: { boardId },
    });

    return res.status(200).json({
        message: "Board deleted successfully",
    });
});

export default router;