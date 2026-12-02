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

