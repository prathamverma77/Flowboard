import { Router } from "express";
import { type AuthRequest, authMiddleware } from "../middleware/auth";
import { prisma } from "db";

const router = Router();
router.use(authMiddleware);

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
            orderBy: {createdAt: "desc"},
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
        const {issueId, toSectionId} = req.body;
        if(!issueId || !toSectionId) {
            return res.status(400).json({
                error:"issueId and toSectionId are required"
            });
        }

        //verify the destination section exists
        const targetSection = await prisma.section.findUnique({
            where: {id: toSectionId}
        });
        if(!targetSection) {
            return res.status(404).json({
                error:"Destination section not found"
            });
        }

        //update the card's sectionId
        const movedIssue = await prisma.issue.update({
            where: {id: issueId},
            data: {sectionId: toSectionId},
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



//DELETE ROUTER FOR ISSUE
router.delete("/issue", async(req:AuthRequest, res) =>{
    try {
        const { issueId } = req.body;
        if (!issueId) {
        return res.status(400).json({ error: "issueId is required" });
        }

        if(typeof issueId !== "string" || !issueId) {
            return res.status(400).json({
                error:"Invalid issueId"
            });
        }
        await prisma.issue.delete({
            where:{id: issueId}
        });
        return res.status(200).json({
            message:"Issue deleted successfully"
        });
    } catch(err) {
        return res.status(500).json({
            error:"Failed to delete issue"
        });
    }
});

export default router;