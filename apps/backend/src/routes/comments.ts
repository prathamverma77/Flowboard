import { Router, type Response } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);

async function deleteCommentHandler(commentId: unknown, userId: string, res: Response) {
    if (typeof commentId !== "string" || !commentId) {
        return res.status(400).json({ error: "Valid commentId is required" });
    }

    const existing = await prisma.comment.findUnique({
        where: { id: commentId },
    });
    if (!existing) {
        return res.status(404).json({ error: "Comment not found" });
    }

    if (existing.userId !== userId) {
        return res.status(403).json({ error: "Not allowed to delete this comment" });
    }

    await prisma.comment.delete({ where: { id: commentId } });
    return res.status(200).json({ message: "Comment deleted", commentId });
}

// GET /comments?issueId=... - Fetch comments for an issue
router.get("/comments", async (req: AuthRequest, res) => {
    try {
        const { issueId } = req.query;
        if (!issueId || typeof issueId !== "string") {
            return res.status(400).json({ error: "issueId query parameter is required" });
        }

        const comments = await prisma.comment.findMany({
            where: { issueId },
            include: {
                user: { select: { id: true, email: true, name: true } },
            },
            orderBy: { createdAt: "asc" },
        });

        return res.status(200).json({ comments });
    } catch (err) {
        return res.status(500).json({ error: "Failed to fetch comments" });
    }
});

// POST /comment - Add comment to an issue
router.post("/comment", async (req: AuthRequest, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        const { issueId, content } = req.body;
        if (!issueId || typeof content !== "string" || !content.trim()) {
            return res.status(400).json({
                error: "issueId and non-empty content are required",
            });
        }

        const issue = await prisma.issue.findUnique({
            where: { id: issueId },
            select: { id: true },
        });
        if (!issue) {
            return res.status(404).json({ error: "Issue not found" });
        }

        const comment = await prisma.comment.create({
            data: {
                issueId,
                userId,
                content: content.trim(),
            },
            include: {
                user: { select: { id: true, email: true, name: true } },
            },
        });

        return res.status(201).json({
            message: "Comment created",
            comment,
        });
    } catch (err) {
        return res.status(500).json({
            error: "Failed to post comment",
        });
    }
});

// PUT /comment - Edit an existing comment
router.put("/comment", async (req: AuthRequest, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        const { commentId, content } = req.body;
        if (!commentId || typeof content !== "string" || !content.trim()) {
            return res.status(400).json({
                error: "commentId and non-empty content are required",
            });
        }

        const existing = await prisma.comment.findUnique({
            where: { id: commentId },
        });
        if (!existing) {
            return res.status(404).json({ error: "Comment not found" });
        }

        if (existing.userId !== userId) {
            return res.status(403).json({ error: "Not allowed to edit this comment" });
        }

        const updated = await prisma.comment.update({
            where: { id: commentId },
            data: { content: content.trim() },
            include: {
                user: { select: { id: true, email: true, name: true } },
            },
        });

        return res.status(200).json({ message: "Comment updated", comment: updated });
    } catch (err) {
        return res.status(500).json({ error: "Failed to update comment" });
    }
});

// DELETE /comment/:commentId - Delete comment via URL param
router.delete("/comment/:commentId", async (req: AuthRequest, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        return await deleteCommentHandler(req.params.commentId, userId, res);
    } catch (err) {
        return res.status(500).json({ error: "Failed to delete comment" });
    }
});

// DELETE /comment - Delete comment via request body { commentId }
router.delete("/comment", async (req: AuthRequest, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        return await deleteCommentHandler(req.body?.commentId, userId, res);
    } catch (err) {
        return res.status(500).json({ error: "Failed to delete comment" });
    }
});

export default router;
