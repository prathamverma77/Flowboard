import { Router } from "express";
import { type AuthRequest, authMiddleware } from "../middleware/auth";
import { prisma } from "db";

const router = Router();
router.use(authMiddleware);

