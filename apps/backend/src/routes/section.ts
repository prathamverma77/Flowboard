import { Router } from "express";
import { prisma } from "db";
import { authMiddleware,type AuthRequest } from "../middleware/auth";


const router = Router();
router.use(authMiddleware);

