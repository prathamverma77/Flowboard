import { Router } from "express";
import { prisma } from "db";
import { logActivity } from "../lib/activity";
import {
  computeFractionalPosition,
  getNextAppendPosition,
  needsPositionRebalance,
} from "../lib/ordering";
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
  reorderSectionSchema,
  sectionIdBodySchema,
  updateSectionSchema,
} from "../schemas";
import { AppError } from "../middleware/errorHandler";
import { emitBoardEvent } from "../lib/realtime";
import { invalidateOrgBoardsCache } from "../lib/cache";

const router = Router();
router.use(authMiddleware);

//POST ROUTER FOR ADDING NEW COLUMN IN A BOARD
router.post("/section", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { title, boardId } = parseInput(createSectionSchema, req.body);

    // Phase 1: Confirm board exists and user belongs to its org
    const { board } = await requireBoardAccess(userId, boardId);

    const lastSection = await prisma.section.findFirst({
        where: {boardId},
        orderBy: {position: "desc"},
        select: {position: true},
    })

    const section = await prisma.section.create({
        data: { title, boardId, position: getNextAppendPosition(lastSection?.position) },
    });

    void invalidateOrgBoardsCache(board.orgId);


    void logActivity ({
        boardId,
        userId,
        action: "SECTION_CREATED",
        metadata: {title: section.title},
    });

    void emitBoardEvent({
        boardId,
        actorUserId: userId,
        type: "section:created",
        data: { section },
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
                include: {
                    assignee: {
                        select: {id: true, email: true, name: true, avatarUrl: true},
                    },
                    labels: {include: {label: true}},
                    _count: {select: {comments: true}},
                },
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
    const { section } = await requireSectionAccess(userId, sectionId);

    const updated = await prisma.section.update({
        where: { id: sectionId },
        data: { title },
    });

    void invalidateOrgBoardsCache(section.board.orgId);

    void emitBoardEvent({
        boardId: updated.boardId,
        actorUserId: userId,
        type: "section:updated",
        data: { section: updated },
    });

    return res.status(200).json({
        message: "Section updated",
        section: updated,
    });
});

//PUT FOR COLUMN DRAG AND DROP order
router.put("/section/reorder", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId, prevSectionId, nextSectionId, position } = parseInput(
    reorderSectionSchema,
    req.body
  );

  const { section } = await requireSectionAccess(userId, sectionId);

  let newPosition = position;
  if (newPosition === undefined) {
    const [prevSec, nextSec] = await Promise.all([
      prevSectionId
        ? prisma.section.findUnique({
            where: { id: prevSectionId },
            select: { position: true, boardId: true },
          })
        : null,
      nextSectionId
        ? prisma.section.findUnique({
            where: { id: nextSectionId },
            select: { position: true, boardId: true },
          })
        : null,
    ]);

    if (
      (prevSec && prevSec.boardId !== section.boardId) ||
      (nextSec && nextSec.boardId !== section.boardId)
    ) {
      throw new AppError(400, "Neighbor sections must belong to the same board");
    }

    if (needsPositionRebalance(prevSec?.position, nextSec?.position)) {
      const boardSections = await prisma.section.findMany({
        where: { boardId: section.boardId, id: { not: sectionId } },
        orderBy: { position: "asc" },
        select: { id: true },
      });

      const rebalanced = boardSections.map((item, idx) => ({
        id: item.id,
        position: (idx + 1) * 1000,
      }));

      await prisma.$transaction(
        rebalanced.map((item) =>
          prisma.section.update({
            where: { id: item.id },
            data: { position: item.position },
          })
        )
      );

      const posMap = new Map(rebalanced.map((item) => [item.id, item.position]));
      newPosition = computeFractionalPosition(
        prevSectionId ? (posMap.get(prevSectionId) ?? prevSec?.position) : null,
        nextSectionId ? (posMap.get(nextSectionId) ?? nextSec?.position) : null
      );
    } else {
      newPosition = computeFractionalPosition(
        prevSec?.position,
        nextSec?.position
      );
    }
  }

  const updated = await prisma.section.update({
    where: { id: sectionId },
    data: { position: newPosition },
  });

  void invalidateOrgBoardsCache(section.board.orgId);

  void emitBoardEvent({
    boardId: updated.boardId,
    actorUserId: userId,
    type: "section:reordered",
    data: { section: updated },
  });

  return res.status(200).json({ message: "Section reordered", section: updated });
});

//DELETE ROUTER IN SECTIONS
router.delete("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId } = parseInput(sectionIdBodySchema, req.body);

  const { section } = await requireSectionAccess(userId, sectionId);

  await prisma.section.delete({ where: { id: sectionId } });

  void invalidateOrgBoardsCache(section.board.orgId);

  void logActivity({
    boardId: section.boardId,
    userId,
    action: "SECTION_DELETED",
    metadata: { title: section.title },
  });

  void emitBoardEvent({
    boardId: section.boardId,
    actorUserId: userId,
    type: "section:deleted",
    data: { sectionId },
  });

  return res.status(200).json({ message: "Section deleted" });
});

export default router;