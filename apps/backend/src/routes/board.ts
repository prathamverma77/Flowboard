import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);

// POST ROUTE TO CREATE A NEW PROJECT BOARD
router.post("/board", async(req: AuthRequest, res) => {
    try {
    const {title, orgId} = req.body;
    const userId = req.userId;
    if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    if(!title || !orgId) {
        return res.status(400).json({
            error: "title and orgId are required"
        });
    }

    //verify the user that it belongs to the organization
    const membership = await prisma.membership.findUnique({
        where: {userId_orgId: {userId, orgId}},
    });
    if(!membership) {
        return res.status(403).json({
            error: "You are not a member of this organization"
        });
    }

    //create the board with default sections in one transaction
    const board = await prisma.board.create({
        data: {
            title, 
            orgId,
            sections: {
                create: [
                    {title: "To Do"},
                    {title: "In Progress"},
                    {title: "Done"},
                ],
            },
        },
        include: {
            sections: true,
        },
    });

    return res.status(201).json({
        message:"Board created", board
    });
} catch(err) {
    return res.status(500).json({
        error:"Failed to create board"
    });
}
});


//GET BOARDS ROUTE
router.get("/boards", async(req: AuthRequest, res) => {
    try{
        const {orgId} = req.query;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        if(!orgId || typeof orgId !== "string"){
            return res.status(400).json({
                error: "orgId query parameter is required"
            });
        }

        //check membership
        const membership = await prisma.membership.findUnique({
            where: {userId_orgId: {userId, orgId}},
        });
        if(!membership){
            return res.status(403).json({
                error: "Access denied"
            });
        }

        const boards = await prisma.board.findMany({
            where: {orgId},
            include: {
                sections: {
                    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                    include: {
                        issues: {
                            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                        }, //it'll return full nested kanban data for instant fronend rendering
                    },
                },
            },
            orderBy: { createdAt: "desc" },
        });

        return res.status(200).json({boards});
    } catch(err) {
        return res.status(500).json({error: "Failed to fetch boards"});
    }
});


//UPDATE BOARD ROUTE
router.put("/board", async (req: AuthRequest, res) => {
    try {
        const {boardId, title} = req.body;
        if(!boardId || !title) {
            return res.status(400).json({
                error: "boardId and title are required"
            });
        }
        
        const updated = await prisma.board.update({
            where: {id: boardId},
            data: {title},
        });
        return res.status(200).json({
            message: "Board updated", board: updated
        });
    } catch(err) {
        return res.status(500).json({
            error: "Failed to update board"
        });
    }
});


//DELETE BOARD ROUTE
router.delete("/board", async(req: AuthRequest, res) => {
    try {
        const {boardId} = req.body;
        if(!boardId){
            return res.status(400).json({
                error:"boardId is required"
            });
        }

        await prisma.board.delete({where: {id: boardId}});
        return res.status(200).json({
            message: "Board deleted successfully"
        });
    } catch(err) {
        return res.status(500).json({
            error:"Failed to delete board"
        });
    }
});

export default router;