import { Router, type Response } from "express";
import { prisma, type Prisma } from "db";
import { logActivity } from "../lib/activity";
import { notifyUser } from "../lib/notifications";
import { emitBoardEvent } from "../lib/realtime";
import { invalidateOrgBoardsCache } from "../lib/cache";
import {
  computeFractionalPosition,
  getNextAppendPosition,
  needsPositionRebalance,
} from "../lib/ordering";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireIssueAccess,
  requireSectionAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createIssueSchema,
  getIssuesQuerySchema,
  moveIssueSchema,
  parseInput,
  updateIssueSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

const issuePreviewInclude = {
  assignee: {
    select: { id: true, email: true, name: true, avatarUrl: true },
  },
  reporter: {
    select: { id: true, email: true, name: true, avatarUrl: true },
  },
  labels: { include: { label: true } },
  _count: { select: { comments: true } },
} satisfies Prisma.IssueInclude;

async function validateAssigneeAndLabels(
  orgId: string,
  assigneeId?: string | null,
  labelIds?: string[]
) {
  if (assigneeId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: assigneeId, orgId } },
      select: { id: true },
    });
    if (!member) {
      throw new AppError(400, "Assignee must be a member of this organization");
    }
  }

  if (labelIds && labelIds.length > 0) {
    const count = await prisma.label.count({
      where: { id: { in: labelIds }, orgId },
    });
    if (count !== labelIds.length) {
      throw new AppError(400, "One or more labels do not belong to this organization");
    }
  }
}

async function deleteIssueHandler(
  userId: string,
  issueId: unknown,
  res: Response
) {
  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  const { issue } = await requireIssueAccess(userId, issueId);
  await prisma.issue.delete({ where: { id: issueId } });

  void invalidateOrgBoardsCache(issue.board.orgId);

  void emitBoardEvent({
    boardId: issue.boardId,
    actorUserId: userId,
    type: "issue:deleted",
    data: { issueId, sectionId: issue.sectionId },
  });

  return res.status(200).json({
    message: "Issue deleted successfully",
    issueId,
  });
}

// POST /issue
router.post("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const {
    title,
    description,
    priority,
    dueDate,
    assigneeId,
    labelIds,
    boardId,
    sectionId,
  } = parseInput(createIssueSchema, req.body);

  const { section } = await requireSectionAccess(userId, sectionId);
  if (section.boardId !== boardId) {
    throw new AppError(400, "Section does not belong to the specified board");
  }

  await validateAssigneeAndLabels(section.board.orgId, assigneeId, labelIds);

  const lastIssue = await prisma.issue.findFirst({
    where: { sectionId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const issue = await prisma.issue.create({
    data: {
      title,
      description,
      priority,
      dueDate: dueDate ? new Date(dueDate) : null,
      boardId,
      sectionId,
      reporterId: userId,
      assigneeId: assigneeId ?? null,
      position: getNextAppendPosition(lastIssue?.position),
      ...(labelIds &&
        labelIds.length > 0 && {
          labels: {
            create: labelIds.map((labelId) => ({ labelId })),
          },
        }),
    },
    include: issuePreviewInclude,
  });

  void logActivity({
    boardId,
    issueId: issue.id,
    userId,
    action: "ISSUE_CREATED",
    metadata: { title: issue.title, sectionTitle: section.title },
  });

  if (assigneeId) {
    void notifyUser({
      recipientUserId: assigneeId,
      actorUserId: userId,
      type: "ISSUE_ASSIGNED",
      title: "New Issue Assigned",
      message: `You were assigned to "${issue.title}"`,
      link: `/orgs/${section.board.orgId}/boards/${boardId}`,
    });
  }

  void emitBoardEvent({
    boardId,
    actorUserId: userId,
    type: "issue:created",
    data: { issue },
  });

  void invalidateOrgBoardsCache(section.board.orgId);

  return res.status(201).json({ message: "Issue created", issue });
});

// GET /issues?boardId=...&sectionId=...&search=...&priority=...&assigneeId=...&labelId=...
router.get("/issues", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId, sectionId, search, priority, assigneeId, labelId } =
    parseInput(getIssuesQuerySchema, req.query);

  if (!boardId && !sectionId) {
    throw new AppError(400, "Either boardId or sectionId query parameter is required");
  }

  if (boardId) {
    await requireBoardAccess(userId, boardId);
  } else if (sectionId) {
    await requireSectionAccess(userId, sectionId);
  }

  const issues = await prisma.issue.findMany({
    where: {
      ...(boardId && { boardId }),
      ...(sectionId && { sectionId }),
      ...(priority && { priority }),
      ...(assigneeId && { assigneeId }),
      ...(labelId && { labels: { some: { labelId } } }),
      ...(search && {
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
        ],
      }),
    },
    include: issuePreviewInclude,
    orderBy: [{ position: "asc" }, { createdAt: "desc" }],
  });

  return res.status(200).json({ issues });
});

// GET /issue/:issueId - Full issue details + comments + activity history
router.get("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId } = req.params;

  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  await requireIssueAccess(userId, issueId);

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      section: true,
      board: true,
      ...issuePreviewInclude,
      comments: {
        orderBy: { createdAt: "asc" },
        include: {
          user: { select: { id: true, email: true, name: true, avatarUrl: true } },
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          user: { select: { id: true, email: true, name: true, avatarUrl: true } },
        },
      },
    },
  });

  if (!issue) {
    throw new AppError(404, "Issue not found");
  }

  return res.status(200).json({ issue });
});

// PUT /issue
router.put("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const {
    issueId,
    title,
    description,
    priority,
    dueDate,
    assigneeId,
    labelIds,
  } = parseInput(updateIssueSchema, req.body);

  const { issue: existing } = await requireIssueAccess(userId, issueId);
  await validateAssigneeAndLabels(existing.board.orgId, assigneeId, labelIds);

  const updated = await prisma.issue.update({
    where: { id: issueId },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(priority !== undefined && { priority }),
      ...(dueDate !== undefined && {
        dueDate: dueDate ? new Date(dueDate) : null,
      }),
      ...(assigneeId !== undefined && { assigneeId }),
      ...(labelIds !== undefined && {
        labels: {
          deleteMany: {},
          create: labelIds.map((labelId) => ({ labelId })),
        },
      }),
    },
    include: issuePreviewInclude,
  });

  const assigneeChanged =
    assigneeId !== undefined && assigneeId !== existing.assigneeId;
  const fieldsChanged =
    title !== undefined ||
    description !== undefined ||
    priority !== undefined ||
    dueDate !== undefined ||
    labelIds !== undefined;

  if (assigneeChanged) {
    void logActivity({
      boardId: existing.boardId,
      issueId: existing.id,
      userId,
      action: "ISSUE_ASSIGNED",
      metadata: { assigneeId },
    });

    if (assigneeId) {
      void notifyUser({
        recipientUserId: assigneeId,
        actorUserId: userId,
        type: "ISSUE_ASSIGNED",
        title: "Issue Assigned to You",
        message: `You were assigned to "${updated.title}"`,
        link: `/orgs/${existing.board.orgId}/boards/${existing.boardId}`,
      });
    }
  }
  if (fieldsChanged || !assigneeChanged) {
    void logActivity({
      boardId: existing.boardId,
      issueId: existing.id,
      userId,
      action: "ISSUE_UPDATED",
      metadata: { title: updated.title },
    });
  }

  void emitBoardEvent({
    boardId: existing.boardId,
    actorUserId: userId,
    type: "issue:updated",
    data: { issue: updated },
  });

  void invalidateOrgBoardsCache(existing.board.orgId);

  return res.status(200).json({ message: "Issue updated", issue: updated });
});

// PUT /issue/move - Cross-column or same-column drag-and-drop using fractional indexing
router.put("/issue/move", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, toSectionId, prevIssueId, nextIssueId, position } =
    parseInput(moveIssueSchema, req.body);

  const { issue: existingIssue } = await requireIssueAccess(userId, issueId);
  const { section: targetSection } = await requireSectionAccess(
    userId,
    toSectionId
  );

  if (targetSection.boardId !== existingIssue.boardId) {
    throw new AppError(400, "Cannot move issue to a section in another board");
  }

  let newPosition = position;
  if (newPosition === undefined) {
    if (prevIssueId || nextIssueId) {
      const [prevIssue, nextIssue] = await Promise.all([
        prevIssueId
          ? prisma.issue.findUnique({
              where: { id: prevIssueId },
              select: { position: true, sectionId: true },
            })
          : null,
        nextIssueId
          ? prisma.issue.findUnique({
              where: { id: nextIssueId },
              select: { position: true, sectionId: true },
            })
          : null,
      ]);

      if (
        (prevIssue && prevIssue.sectionId !== toSectionId) ||
        (nextIssue && nextIssue.sectionId !== toSectionId)
      ) {
        throw new AppError(400, "Neighbor issues must belong to destination section");
      }

      if (
        needsPositionRebalance(prevIssue?.position, nextIssue?.position)
      ) {
        const sectionIssues = await prisma.issue.findMany({
          where: { sectionId: toSectionId, id: { not: issueId } },
          orderBy: { position: "asc" },
          select: { id: true },
        });

        const rebalanced = sectionIssues.map((item, idx) => ({
          id: item.id,
          position: (idx + 1) * 1000,
        }));

        await prisma.$transaction(
          rebalanced.map((item) =>
            prisma.issue.update({
              where: { id: item.id },
              data: { position: item.position },
            })
          )
        );

        const posMap = new Map(rebalanced.map((item) => [item.id, item.position]));
        newPosition = computeFractionalPosition(
          prevIssueId ? (posMap.get(prevIssueId) ?? prevIssue?.position) : null,
          nextIssueId ? (posMap.get(nextIssueId) ?? nextIssue?.position) : null
        );
      } else {
        newPosition = computeFractionalPosition(
          prevIssue?.position,
          nextIssue?.position
        );
      }
    } else {
      // Dropped onto column without neighbors -> append at end of destination column
      const lastInTarget = await prisma.issue.findFirst({
        where: { sectionId: toSectionId, id: { not: issueId } },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      newPosition = getNextAppendPosition(lastInTarget?.position);
    }
  }

  const movedIssue = await prisma.issue.update({
    where: { id: issueId },
    data: {
      sectionId: toSectionId,
      position: newPosition,
    },
    include: issuePreviewInclude,
  });

  if (existingIssue.sectionId !== toSectionId) {
    void logActivity({
      boardId: existingIssue.boardId,
      issueId: existingIssue.id,
      userId,
      action: "ISSUE_MOVED",
      metadata: {
        fromSectionId: existingIssue.sectionId,
        toSectionId,
        toSectionTitle: targetSection.title,
      },
    });
  }

  void emitBoardEvent({
    boardId: existingIssue.boardId,
    actorUserId: userId,
    type: "issue:moved",
    data: {
      issue: movedIssue,
      fromSectionId: existingIssue.sectionId,
      toSectionId,
    },
  });

  void invalidateOrgBoardsCache(existingIssue.board.orgId);

  return res.status(200).json({
    message: "Card moved successfully",
    issue: movedIssue,
  });
});

// DELETE /issue/:issueId
router.delete("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.params.issueId, res);
});

// DELETE /issue
router.delete("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.body?.issueId, res);
});

export default router;
