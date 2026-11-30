import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";

const router = Router();

router.use(authMiddleware); //all routes below require the valid jwt



// POST ORGANIZATION ROUTE
router.post("/organization", async (req: AuthRequest, res) => {
    try {
        const {name, description} = req.body;
        const userId = req.userId;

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
        res.status(500).json({
            error: "Failed to fetch organizations"
        });
    }
});


//DELETE ORGANIZATION ROUTE
router.delete("/organization", async (req: AuthRequest, res) => {
    try {
        const {orgId} = req.body;
        const userId = req.userId!;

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