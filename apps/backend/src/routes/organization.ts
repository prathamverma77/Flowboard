import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";

const router = Router();

router.use(authMiddleware); //all routes below require the valid jwt



// POST/ CREATE ORGANIZATION ROUTE
router.post("/organization", async (req: AuthRequest, res) => {
    try {
        const {name, description} = req.body;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        if(!name) return res.status(400).json({
            error: "Organization name is required"
        });

        // atomic transaction: Org + Owner Membership
        const organization = await prisma.$transaction(async (tx) => {
            const org = await tx.organization.create({
                data: {name, description},
            });

            await tx.membership.create({
                data: {
                    userId,
                    orgId: org.id,
                    role: "OWNER",
                },
            });

            return org;
        });

        return res.status(201).json({
            message: "Organization created", organization
        });

    } catch(err) {
        return res.status(500).json({
            error:"Failed to create the organization"
        });
    }
});


//GET ORGANIZATIONS ROUTE
router.get("/organizations", async (req: AuthRequest, res)=> {
    try{
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        const memberships = await prisma.membership.findMany({
            where: {userId},
            include: {
                organization: {
                    include: {
                        _count: {select: {boards: true, memberships: true}},
                    },
                },
            },
        });

        const orgs = memberships.map((m) => ({
            ...m.organization,
            role: m.role,
        }));

        return res.status(200).json({organizations: orgs});
    } catch (err) {
        return res.status(500).json({
            error: "Failed to fetch organizations"
        });
    }
});


//DELETE ORGANIZATION ROUTE
router.delete("/organization", async (req: AuthRequest, res) => {
    try {
        const {orgId} = req.body;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }
        if (!orgId) {
            return res.status(400).json({ error: "orgId is required" });
        }

        //permission check: must be the Owner
        const membership = await prisma.membership.findUnique({
            where: {userId_orgId: {userId, orgId}},
        });

        if(!membership || membership.role !== "OWNER") {
            return res.status(403).json({
                error: "Only the OWNER can delete this organization"
            });
        }

        await prisma.organization.delete({where: {id: orgId}});
        return res.status(200).json({
            message: "Organization deleted successfully"
        });
    } catch(err) {
        return res.status(500).json({error: "Failed to delete organization"});
    }
});

//INVITE ORGANIZATION ROUTE
router.post("/invite", async(req: AuthRequest, res) => {
    try{
        const {email, orgId} = req.body;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }
        if (!email || !orgId) {
            return res.status(400).json({ error: "email and orgId are required" });
        }

        //verify inviter is OWNER or ADMIN
        const inviter = await prisma.membership.findUnique({
            where: {userId_orgId: {userId, orgId}},
        });
        if(!inviter || inviter.role === "MEMBER") {
            return res.status(403).json({error: "Only Admins or Owners can invite members"});
        }
        
        //check if target user exists in Flowboard
        const targetUser = await prisma.user.findUnique({where: {email}});
        if(!targetUser) {
            return res.status(404).json({
                error: "User with this email is not registered yet"
            });
        }

        //check if already a member
        const existing = await prisma.membership.findUnique({
            where: {userId_orgId: {userId: targetUser.id, orgId}},
        });
        if(existing) {
            return res.status(409).json({
                error: "User is already a member of this organization"
            });
        }

        //In a production setup the email is supposed to be send
        //Directly creating member 
        const membership = await prisma.membership.create({
            data: {
                userId: targetUser.id,
                orgId,
                role: "MEMBER",
            },
        });

        return res.status(201).json({message: "User invited and added to the organization", membership});
    } catch(err) {
        return res.status(500).json({
            error: "Failed to send the invite"
        });
    }
});


// ACCEPT ROUTE
router.post("/accept", async (req: AuthRequest, res) => {
    try {
        const {orgId} = req.body;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: "Unauthorized" });
        }
        if (!orgId) {
            return res.status(400).json({ error: "orgId is required" });
        }

        //creates the membership if not already joined
        const membership = await prisma.membership.upsert({
            where: {userId_orgId: {userId, orgId}},
            update: {},
            create: {
                userId,
                orgId,
                role: "MEMBER",
            },
        });

        return res.status(200).json({
            message: "Invite accepted", membership
        });
    } catch (err) {
        return res.status(500).json({
            error:"Failed to accept invite"
        });
    }
});


// DELETE MEMBERSHIP ROUTE
router.delete("/membership", async (req: AuthRequest, res) => {
    try {
        const {userId: targetUserId, orgId} = req.body;
        const currentUserId = req.userId;
        if (!currentUserId) {
            return res.status(401).json({ error: "Unauthorized" });
        }
        if (!targetUserId || !orgId) {
            return res.status(400).json({ error: "userId and orgId are required" });
        }

        const currentUserMembership = await prisma.membership.findUnique({
            where: {userId_orgId: {userId: currentUserId, orgId}},
        });

        if(!currentUserMembership){
            return res.status(403).json({
                error:"Access denied"
            });
        }

        //users can remove themselves (leave), or owner/admin can remove other 
        const isSelf = currentUserId === targetUserId;
        const isPrivileged = currentUserMembership.role === "OWNER" || currentUserMembership.role === "ADMIN";

        if(!isSelf && !isPrivileged) {
            return res.status(403).json({
                error:"Not authorized to remove members"
            });
        }

        await prisma.membership.delete({
            where: {userId_orgId: {userId: targetUserId, orgId}},
        });

        return res.status(200).json({
            message: "Member removed successfully"
        });
    } catch (err) {
        return res.status(500).json({
            error: "Failed to remove membership"
        });
    }
});

export default router;