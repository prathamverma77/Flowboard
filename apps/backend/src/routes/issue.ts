import { Router, type Response } from "express";
import { prisma, type Prisma } from "db";
import { logActivity } from "../lib/activity";
import { notifyUser } from "../lib/notifications";
import {
  computeFractionalPosition,
  getNextAppendPosition,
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
import { includes } from "zod";


const router = Router();
router.use(authMiddleware);

const issuePreviewInclude = {
    assignee: {
        select: {id: true, email: true, name: true, avatarUrl: true},
    },
    reporter: {
        select: {id: true, email: true, name: true, avatarUrl: true},
    },
    labels: {include: {label: true}},
    _count: {select: {comments: true}},
} satisfies Prisma.IssueInclude;

async function validateAssigneeAndLabels(
    orgId: string,
    assigneeId?: string | null,
    labelIds?: string[]
) {
    if(assigneeId) {
        const member = await prisma.membership.findUnique({
            where: {userId_orgId: {userId: assigneeId, orgId}},
            select: {id: true},
        });
        if(!member) {
            throw new AppError(400, "Assignee must be a member of this organization");
        }
    }

    if(labelIds && labelIds.length > 0) {
        const count = await prisma.label.count({
            where: {id: {in: labelIds}, orgId},
        });
        if(count !== labelIds.length) {
            throw new AppError(400, "One or more labels do not belong to this organization");
        }
    }
}

async function deleteIssueHandler(userId: string, issueId: unknown, res: Response) {
    if (typeof issueId !== "string" || !issueId) {
        throw new AppError(400, "Invalid issueId");
    }

    // Phase 1: Verify user belongs to this issue's org before deleting
    await requireIssueAccess(userId, issueId);

    await prisma.issue.delete({
        where: { id: issueId },
    });
    return res.status(200).json({
        message: "Issue deleted successfully",
        issueId,
    });
}

//POST ROUTER TO CREATE ISSUE
router.post("/issue", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { 
        title,
        description,
        priority,
        dueDate,
        labelIds,
        boardId,
        sectionId
     } = parseInput(
        createIssueSchema,
        req.body
    );

    // Phase 1: Confirm org membership & ensure section belongs to the target board
    const { section } = await requireSectionAccess(userId, sectionId);
    if (section.boardId !== boardId) {
        throw new AppError(400, "Section does not belong to the specified board");
    }

    await validateAssigneeAndLabels(section.board.orgId, assigneeId, labelIds);

    const lastIssue = await prisma.issue.findFirst({
        where: {sectionId},
        orderBy: {position: "desc"},
        select: {position: true},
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

  void logActivity ({
    boardId,
    issueId: issue.id,
    userId,
    action: "ISSUE_CREATED",
    metadata: {title: issue.title, sectionTitle: section.title},
  });

  if(assigneeId) {
    void notifyUser({
        recipientUserId: assigneeId,
        actorUserId: userId,
        type: "ISSUE_ASSIGNED",
        title: "New Issue Assigned",
        message: `You were assigned to "${issue.title}"`,
        link: `/orgs/${section.board.orgId}/boards/${boardId}`,
    })
  }


    return res.status(201).json({
        message: "Issue created",
        issue,
    });
});


//GET ROUTER TO FETCH ALL ISSUES
router.get("/issues", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { boardId, sectionId } = parseInput(getIssuesQuerySchema, req.query);

    if (!boardId && !sectionId) {
        throw new AppError(400, "Either boardId or sectionId query parameter is required");
    }

    // Phase 1: Require membership on whichever scope (board or section) is queried
    if (boardId) {
        await requireBoardAccess(userId, boardId);
    } else if (sectionId) {
        await requireSectionAccess(userId, sectionId);
    }

    const issues = await prisma.issue.findMany({
        where: {
            ...(boardId && { boardId }),
            ...(sectionId && { sectionId }),
        },
        orderBy: [{ position: "asc" }, { createdAt: "desc" }],
    });
    return res.status(200).json({
        issues,
    });
});


//GET ROUTER FOR SINGLE FETCH ISSUE
router.get("/issue/:issueId", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { issueId } = req.params;

    if (typeof issueId !== "string" || !issueId) {
        throw new AppError(400, "Invalid issueId");
    }

    // Phase 1: Verify user has access to this issue's board/org
    await requireIssueAccess(userId, issueId);

    const issue = await prisma.issue.findUnique({
        where: { id: issueId },
        include: {
            section: true,
            board: true,
            comments: {
                orderBy: { createdAt: "asc" },
                include: {
                    user: { select: { id: true, email: true, name: true } },
                },
            },
        },
    });

    if (!issue) {
        throw new AppError(404, "Issue not found");
    }

    return res.status(200).json({
        issue,
    });
});


//PUT ROUTER TO UPDATE ISSUE
router.put("/issue", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { issueId, title, description, priority } = parseInput(
        updateIssueSchema,
        req.body
    );

    await requireIssueAccess(userId, issueId);

    const updated = await prisma.issue.update({
        where: { id: issueId },
        data: {
            ...(title !== undefined && { title }),
            ...(description !== undefined && { description }),
            ...(priority !== undefined && { priority }),
        },
    });
    return res.status(200).json({
        message: "Issue updated",
        issue: updated,
    });
});


//PUT ROUTER FOR MOVE 
router.put("/issue/move", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const { issueId, toSectionId, position } = parseInput(moveIssueSchema, req.body);

    // Phase 1: Verify access on both source issue and destination section
    const { issue: existingIssue } = await requireIssueAccess(userId, issueId);
    const { section: targetSection } = await requireSectionAccess(userId, toSectionId);

    if (targetSection.boardId !== existingIssue.boardId) {
        throw new AppError(400, "Cannot move issue to a section in another board");
    }

    //update the card's sectionId (and optional position)
    const movedIssue = await prisma.issue.update({
        where: { id: issueId },
        data: {
            sectionId: toSectionId,
            ...(position !== undefined && { position }),
        },
    });

    return res.status(200).json({
        message: "Card moved successfully",
        issue: movedIssue,
    });
});


//DELETE ROUTER FOR ISSUE (URL param)
router.delete("/issue/:issueId", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    return deleteIssueHandler(userId, req.params.issueId, res);
});

//DELETE ROUTER FOR ISSUE (request body)
router.delete("/issue", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    return deleteIssueHandler(userId, req.body?.issueId, res);
});

export default router;