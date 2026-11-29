import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();

router.use(authMiddleware); //all routes below require the valid jwt
