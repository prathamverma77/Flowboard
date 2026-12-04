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


//GET ROUTER TO GET THE SECTIONS CREATED
router.get("/sections", async (req:AuthRequest, res) =>{
    try {
        const {boardId} = req.query;
        if(!boardId || typeof boardId !== "string") {
            return res.status(400).json({
                error:"boardId query param is required"
            })
        };

        const sections = await prisma.section.findMany({
            where: {boardId},
            include: {
                issues: {
                    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                },
            },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        return res.status(200).json({
            sections
        });

    } catch (err) {
        return res.status(500).json({
            error: "Failed to fetch sections"
        });
    }
});


//PUT ROUTER IN SECTIONS TO UPDATE THE TITLE
router.put("/section", async(req: AuthRequest, res) => {
    try {
        const {sectionId, title} = req.body;
        if(!sectionId || !title) {
            return res.status(400).json({
                error: "sectionId and title are required"
            });
        }

        const updated = await prisma.section.update({
            where: {id: sectionId},
            data: {title},
        });
        return res.status(200).json({
            message:"Section updated", section: updated
        });
    } catch(err) {
        return res.status(500).json({
            error:"Failed to update section"
        });
    }
});


//DELETE ROUTER IN SECTIONS
router.delete("/section", async(req:AuthRequest, res) =>{
    try {
        const {sectionId} = req.body;
        if(!sectionId){
            return res.status(400).json({
                error:"sectionId is required"
            });
        }

        await prisma.section.delete({
            where: {id: sectionId}
        });
        return res.status(200).json({
            message: "Section deleted"
        })
    } catch(err) {
        return res.status(500).json({
            error:"Failed to delete section"
        })
    }
    
});

export default router;