import { Router, type Response } from "express";
import { type AuthRequest, authMiddleware } from "../middleware/auth";
import { prisma } from "db";

const router = Router();
router.use(authMiddleware);

async function deleteIssueHandler(issueId: unknown, res: Response) {
    if (typeof issueId !== "string" || !issueId) {
        return res.status(400).json({ error: "Invalid issueId" });
    }

    await prisma.issue.delete({
        where: { id: issueId },
    });
    return res.status(200).json({
        message: "Issue deleted successfully",
        issueId,
    });
}

//POST ROUTER TO CREATE ISSUE
router.post("/issue", async(req:AuthRequest , res) => {
    try {
    const {title, description, boardId, sectionId}  = req.body;

    if(!title || !boardId || !sectionId) {
        return res.status(400).json({
            error:"title , boardId, and sectionId are required"
        });
    }

    const issue = await prisma.issue.create({
        data: {
            title, 
            description,
            boardId,
            sectionId,
        },
    });
    return res.status(201).json({
        message:"Issue created", issue
    });

    } catch(err) {
        return res.status(500).json({
            error:"Failed to create issue"
        });
    }
});


//GET ROUTER TO FETCH ALL ISSUES
router.get("/issues", async(req:AuthRequest, res) => {
    try {
        const {boardId, sectionId} = req.query;

        const whereClause: any = {};
        if(boardId) whereClause.boardId = String(boardId);
        if(sectionId) whereClause.sectionId = String(sectionId);

        const issues = await prisma.issue.findMany({
            where: whereClause,
            orderBy: [{ position: "asc" }, { createdAt: "desc" }],
        });
        return res.status(200).json({
            issues
        });
    } catch(err){
        return res.status(500).json({
            error:"Failed to fetch issues"
        });
    }
});


//GET ROUTER FOR SINGLE FETCH ISSUE
router.get("/issue/:issueId", async(req:AuthRequest, res) =>{
    try{
        const {issueId} = req.params;

        if(typeof issueId !== "string" || !issueId) {
            return res.status(400).json({
                error:"Invalid issueId"
            });
        }
        const issue = await prisma.issue.findUnique({
            where: {id: issueId},
            include:{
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

        if(!issue) {
            return res.status(404).json({
                error:"Issue not found"
            });
        }
        
        return res.status(200).json({
            issue
        });
    } catch (err) {
        return res.status(500).json({
            error:"Failed to fetch issue"
        });
    }
});


//PUT ROUTER TO UPDATE ISSUE
router.put("/issue", async(req: AuthRequest, res) => {
    try {
        const {issueId, title, description} = req.body;
        if(!issueId){
            return res.status(400).json({
                error: "issueId is required"
            })
        };

        const updated = await prisma.issue.update({
            where: {id: issueId},
            data: {
                ...(title && {title}),
                ...(description !== undefined && {description}),
            },
        });
        return res.status(200).json({
            message: "Issue updated", issue: updated
        });
    } catch(err) {
        return res.status(500).json({
            error: "Failed to update the issue"
        });
    }
});


//PUT ROUTER FOR MOVE 
router.put("/issue/move", async(req:AuthRequest, res) => {
    try {
        const {issueId, toSectionId, position} = req.body;
        if(!issueId || !toSectionId) {
            return res.status(400).json({
                error:"issueId and toSectionId are required"
            });
        }

        const existingIssue = await prisma.issue.findUnique({
            where: {id: issueId},
            select: {id: true, boardId: true},
        });
        if (!existingIssue) {
            return res.status(404).json({ error: "Issue not found" });
        }

        //verify the destination section exists and belongs to the same board
        const targetSection = await prisma.section.findUnique({
            where: {id: toSectionId}
        });
        if(!targetSection) {
            return res.status(404).json({
                error:"Destination section not found"
            });
        }
        if (targetSection.boardId !== existingIssue.boardId) {
            return res.status(400).json({
                error: "Cannot move issue to a section in another board"
            });
        }

        //update the card's sectionId (and optional position)
        const movedIssue = await prisma.issue.update({
            where: {id: issueId},
            data: {
                sectionId: toSectionId,
                ...(typeof position === "number" && { position }),
            },
        });

        return res.status(200).json({
            message:"Card moved successfully", issue:movedIssue
        });
    } catch(err) {
        return res.status(500).json({
            error:"Failed to move card"
        });
    }
});



//DELETE ROUTER FOR ISSUE (URL param)
router.delete("/issue/:issueId", async(req:AuthRequest, res) =>{
    try {
        return await deleteIssueHandler(req.params.issueId, res);
    } catch(err) {
        return res.status(500).json({
            error:"Failed to delete issue"
        });
    }
});

//DELETE ROUTER FOR ISSUE (request body)
router.delete("/issue", async(req:AuthRequest, res) =>{
    try {
        return await deleteIssueHandler(req.body?.issueId, res);
    } catch(err) {
        return res.status(500).json({
            error:"Failed to delete issue"
        });
    }
});

export default router;