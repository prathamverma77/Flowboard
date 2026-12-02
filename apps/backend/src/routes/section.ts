import { Router } from "express";
import { prisma } from "db";
import { authMiddleware,type AuthRequest } from "../middleware/auth";


const router = Router();
router.use(authMiddleware);

//POST ROUTER FOR ADDING NEW COLUMN IN A BOARD
router.post("/section", async(req:AuthRequest, res) =>{
    try{
        const {title, boardId} = req.body;
        if(!title || !boardId){
            return res.status(400).json({
                error: "Title and boardId are required"
            });
        }

        const section = await prisma.section.create({
            data: {title, boardId},
        });
        return res.status(201).json({
            message: "Section created", section
        });
    }catch(err) {
        return res.status(500).json({
            error:"Failed to create section"
        })
    }
});