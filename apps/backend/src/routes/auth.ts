import { Router } from "express";
import { prisma } from "db";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { clearRefreshCookie, hashToken, issueSessionTokens, REFRESH_COOKIE_NAME } from "../lib/tokens";
import { AppError } from "../middleware/errorHandler";
import { authLimiter } from "../middleware/rateLimiter";
import { parseInput, signinSchema, signupSchema } from "../schemas";


const router = Router();


// SIGNUP ENDPOINT
router.post("/signup", authLimiter, async (req, res) => {
    try {
        const { email, password, name } = parseInput(signupSchema, req.body);

        
        // 1. Check if the user already exists
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            return res.status(409).json({
                error: "User with this email already exists"
            });
        }

        // 2. Hash the password
        const hashedPassword = await bcrypt.hash(password, 10);

        // 3. Create user in Neon DB
        const user = await prisma.user.create({
            data: {
                email,
                password: hashedPassword,
            },
            select: {
                id: true,
                email: true,
                createdAt: true,
            },
        });

        // 4. Generate JWT token immediately so user is logged in
        const token = await issueSessionTokens(user.id, res);

        return res.status(201).json({
            message: "User registered successfully",
            user,
            token
        });
    } catch (err) {
        console.error("Signup error: ", err);
        return res.status(500).json({ error: "Internal server error" });
    }
});



// SIGNIN ENDPOINT 
router.post("/signin", authLimiter, async (req, res) => {
    try {
        const {email, password} = parseInput(signinSchema, req.body);


        //1 find user by email
        const user = await prisma.user.findUnique({
            where: {email}
        });
        if(!user){
            return res.status(401).json({
                error:"Invalid email or password"
            });
        }

        //2 verify hashed password
        const isPasswordValid = await bcrypt.compare(password, user.password);
        if(!isPasswordValid){
            return res.status(401).json({
                error:"Invalid email or password"
            });
        }

        //3 issue of jwt token
        const token = await issueSessionTokens(user.id, res);

        return res.status(200).json({
            message: "Sign in successful",
            token,
            user:{id: user.id, email: user.email},
        });
    } catch (err) {
        console.error("Signin error: ", err);
        return res.status(500).json({error: "Internal server error"});
    }
});



//REFRESH ROUTE - ROTATE REFRESH TOKEN AND ISSUE FRESH SHORT LIVED ACCESS TOKEN
router.post("/refresh", async(req,res) => {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    
    if(!rawToken) {
        throw new AppError(401, "Missing refresh token")
    }

    let decoded: {userId?: string};

    try{
        decoded = jwt.verify(rawToken, env.REFRESH_SECRET) as {userId?: string}
    } catch{
        clearRefreshCookie(res);
        throw new AppError(401, "Invalid or expired refresh token");
    }

    const tokenHash = hashToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({
        where: {tokenHash}
    });

    if(!stored || stored.expiresAt < new Date() || stored.userId !== decoded.userId) {
        if(stored) {
            await prisma.refreshToken.delete({
                where: {id: stored.id}
            });
        }
        clearRefreshCookie(res);
        throw new AppError(401, "Refresh token revoked or expired");
    }

    //Rotate token: delete old hash, issue new pair
    await prisma.refreshToken.delete({
        where: {id: stored.id}
    });
    const accessToken = await issueSessionTokens(stored.userId, res);

    return res.status(200).json({token: accessToken});
});

// POST LOGOUT - revoke refresh token and clear cookie
router.post("/logout", async(req, res) => {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if(rawToken) {
        await prisma.refreshToken
            .deleteMany({where: {tokenHash: hashToken(rawToken)}})
            .catch(() => {});
    }
    clearRefreshCookie(res);
    return res.status(200).json({
        message: "Logged out successfully"
    });
});


export default router;