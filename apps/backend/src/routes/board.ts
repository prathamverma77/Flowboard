import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = router();
router.use(authMiddleware);

