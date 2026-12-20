import { Router, type Response } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
    getAuthUserId,
    requireCommentAccess,
    requireIssueAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
    createCommentSchema,
    getCommentsQuerySchema,
    parseInput,
    updateCommentSchema,
} from "../schemas";
import { logActivity } from "../lib/activity";
import { notifyUser } from "../lib/notifications";
import { emitBoardEvent } from "../lib/realtime";
import { invalidateOrgBoardsCache } from "../lib/cache";

const router = Router();
router.use(authMiddleware);

const commentUserSelect = {
    id: true,
    email: true,
    name: true,
    avatarUrl: true,
};

async function deleteCommentHandler(userId: string, commentId: unknown, res: Response) {
    if (typeof commentId !== "string" || !commentId) {
        throw new AppError(400, "Valid commentId is required");
    }

    // Phase 1: Allow delete by comment author OR org OWNER/ADMIN
    const { comment, membership } = await requireCommentAccess(userId, commentId);
    const isAuthor = comment.userId === userId;
    const isAdmin = membership.role === "OWNER" || membership.role === "ADMIN";

    if (!isAuthor && !isAdmin) {
        throw new AppError(403, "Not allowed to delete this comment");
    }

    await prisma.comment.delete({ where: { id: commentId } });

    void invalidateOrgBoardsCache(comment.issue.board.orgId);

    void emitBoardEvent({
        boardId: comment.issue.boardId,
        actorUserId: userId,
        type: "comment:deleted",
        data: { issueId: comment.issueId, commentId },
    });

    return res.status(200).json({ message: "Comment deleted", commentId });
}

// GET /comments?issueId=... - Fetch comments for an issue
router.get("/comments", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { issueId } = parseInput(getCommentsQuerySchema, req.query);

    await requireIssueAccess(userId, issueId);

    const comments = await prisma.comment.findMany({
        where: { issueId },
        include: {
            user: { select: commentUserSelect },
        },
        orderBy: { createdAt: "asc" },
    });

    return res.status(200).json({ comments });
});

// POST /comment - Add comment to an issue route
router.post("/comment", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, content } = parseInput(createCommentSchema, req.body);

  const { issue } = await requireIssueAccess(userId, issueId);

  const comment = await prisma.comment.create({
    data: { issueId, userId, content },
    include: {
      user: { select: commentUserSelect },
    },
  });

  void logActivity({
    boardId: issue.boardId,
    issueId,
    userId,
    action: "COMMENT_ADDED",
    metadata: { commentId: comment.id },
  });

  const recipients = new Set<string>();
  if (issue.assigneeId) recipients.add(issue.assigneeId);
  if (issue.reporterId) recipients.add(issue.reporterId);

  for (const recipientUserId of recipients) {
    void notifyUser({
      recipientUserId,
      actorUserId: userId,
      type: "COMMENT_ADDED",
      title: "New Comment on Issue",
      message: `${comment.user.name || comment.user.email} commented on "${issue.title}"`,
      link: `/orgs/${issue.board.orgId}/boards/${issue.boardId}`,
    });
  }

  void emitBoardEvent({
    boardId: issue.boardId,
    actorUserId: userId,
    type: "comment:created",
    data: { issueId, comment },
  });

  void invalidateOrgBoardsCache(issue.board.orgId);

  return res.status(201).json({ message: "Comment created", comment });
});

// PUT /comment - Edit an existing comment
router.put("/comment", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { commentId, content } = parseInput(updateCommentSchema, req.body);

    // Phase 1: Only the comment author can edit its content
    const { comment } = await requireCommentAccess(userId, commentId);
    if (comment.userId !== userId) {
        throw new AppError(403, "Only the author can edit this comment");
    }

    const updated = await prisma.comment.update({
        where: { id: commentId },
        data: { content },
        include: {
            user: { select: commentUserSelect },
        },
    });

    void emitBoardEvent({
        boardId: comment.issue.boardId,
        actorUserId: userId,
        type: "comment:updated",
        data: { issueId: comment.issueId, comment: updated },
    });

    return res.status(200).json({ message: "Comment updated", comment: updated });
});

// DELETE /comment/:commentId - Delete comment via URL param
router.delete("/comment/:commentId", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    return deleteCommentHandler(userId, req.params.commentId, res);
});

// DELETE /comment - Delete comment via request body { commentId }
router.delete("/comment", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    return deleteCommentHandler(userId, req.body?.commentId, res);
});

export default router;
