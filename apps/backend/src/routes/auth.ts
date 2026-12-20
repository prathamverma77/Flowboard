import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { prisma } from "db";
import { env } from "../config/env";
import { sendWelcomeEmail } from "../lib/mailer";
import { createAndSendOtp, verifyOtpRecord } from "../lib/otp";
import {
  clearRefreshCookie,
  hashToken,
  issueSessionTokens,
  REFRESH_COOKIE_NAME,
} from "../lib/tokens";
import { AppError } from "../middleware/errorHandler";
import { authLimiter, otpLimiter } from "../middleware/rateLimiter";
import {
  forgotPasswordSchema,
  googleAuthSchema,
  parseInput,
  resendOtpSchema,
  resetPasswordSchema,
  signinSchema,
  signupSchema,
  verifyOtpSchema,
} from "../schemas";

const router = Router();
const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined);

// SIGNUP ENDPOINT
router.post("/signup", otpLimiter, async (req, res) => {
    
        const { email, password, name } = parseInput(signupSchema, req.body);

        
        // 1. Check if the user already exists
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser && existingUser.isVerified) {
            throw new AppError(409, "User with this email already exists");
        }

        // 2. Hash the password
        const hashedPassword = await bcrypt.hash(password, 10);

        //3. If an unverified signup already exists, refrest it password/ name and resend otp 
        const user = existingUser
            ? await prisma.user.update({
                where: {id: existingUser.id},
                data: {password: hashedPassword, ...(name && {name})},
                select: {id: true, email: true, name: true},
            })
         : await prisma.user.create({
            data: {email, name, password: hashedPassword, isVerified: false},
            select:{id: true, email: true, name: true},
        })

        await createAndSendOtp(user.email, "SIGNUP_VERIFY");

        return res.status(201).json({
            message: "Verification OTP sent to your email",
            needsVerification: true,
            email: user.email,
        });

        

});



// VERIFY OTP - verify signup otp and send ewlcome email, issue session tokens
router.post("/verify-otp", authLimiter, async(req,res) =>{
    const {email, code} = parseInput(verifyOtpSchema, req.body);

    const user = await prisma.user.findUnique({where: {email}});
    if(!user){
        throw new AppError(404, "Account not found");
    }
    if(user.isVerified) {
        throw new AppError(400, "Email is already verified");
    }

    await verifyOtpRecord(email, code, "SIGNUP_VERIFY");

    const verifiedUser = await prisma.user.update({
        where: {id: user.id},
        data: {isVerified: true},
        select: {id: true, email: true, name: true, avatarUrl: true},
    });

    //NON-BLOCKING welcome email so transient email lag doesn't break signup
    void sendWelcomeEmail(verifiedUser.email, verifiedUser.name).catch((err) => console.error("Welcome email failed:", err));

    const token = await issueSessionTokens(verifiedUser.id, res);

    return res.status(200).json({
        message: "Email verified successfully",
        user: verifiedUser,
        token,
    });
});

//RESEND OTP ROUTE
router.post("/resend-otp", otpLimiter, async(req, res) =>{
    const {email} = parseInput(resendOtpSchema, req.body);

    const user = await prisma.user.findUnique({where: {email}});
    if(!user) {
        throw new AppError(404, "Account not found");
    }
    if(user.isVerified) {
        throw new AppError(400, "Account is already verified");
    }

    await createAndSendOtp(email, "SIGNUP_VERIFY");
    return res.status(200).json({
        message: "New OTP send to your email"
    });
});

// SIGNIN ENDPOINT 
router.post("/signin", authLimiter, async (req, res) => {

        const {email, password} = parseInput(signinSchema, req.body);


        //1 find user by email
        const user = await prisma.user.findUnique({
            where: {email}
        });
        if(!user){
            throw new AppError(401, "Invalid email or password");
        }

        if(!user.password) {
            throw new AppError(400, "This account uses Google Sign-In. Continue with Google or reset your password");
        }
        //2 verify hashed password
        const isPasswordValid = await bcrypt.compare(password, user.password);
        if(!isPasswordValid){
            return res.status(401).json({
                error:"Invalid email or password"
            });
        }

        if(!user.isVerified) {
            return res.status(403).json({
                error: "Please verify your email before signing in",
                needsVerification: true,
                email: user.email,
            });
        }

        //3 issue of jwt token
        const token = await issueSessionTokens(user.id, res);

        return res.status(200).json({
            message: "Sign in successful",
            token,
            user:{id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl},
        });
});


//POST route for google login
router.post("/auth/google", authLimiter, async(req, res) => {
    const {idToken} = parseInput(googleAuthSchema, req.body);
    
    if(!env.GOOGLE_CLIENT_ID) {
        throw new AppError(500, "Google OAuth is not configured on the server");
    }

    let payload;
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken,
            audience: env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
    } catch {
        throw new AppError(401, "Invalid Google token");
    }

    if(!payload?.email || !payload.email_verified) {
        throw new AppError(401, "Google account email is not verified");
    }
    const email = payload.email.toLowerCase();
    const googleId = payload.sub;
    const name = payload.name || null;
    const avatarUrl = payload.picture || null;

    let user = await prisma.user.findUnique({where: {email}});
    let isNewUser = false;

    if(!user) {
        isNewUser = true;
        user = await prisma.user.create({
            data: {
                email,
                googleId, 
                name,
                avatarUrl,
                isVerified: true,
            },
        });
    } else {
        const wasUnverified = !user.isVerified;
        user = await prisma.user.update({
            where: {id: user.id},
            data: {
                googleId: user.googleId ?? googleId,
                name: user.name?? name,
                avatarUrl: user.avatarUrl ?? avatarUrl,
                isVerified: true,
                // Prevent pre-registration password takeover if an attacker registered this email unverified
                ...(wasUnverified && { password: null }),
            },
        });

        if(wasUnverified) {
            await prisma.otpCode.deleteMany({
                where: { email, purpose: "SIGNUP_VERIFY" },
            });
        }
    }

    if(isNewUser) {
        void sendWelcomeEmail(user.email, user.name).catch((err)=> console.error("Welcome email failed:", err));
    }

    const token = await issueSessionTokens(user.id, res);

    return res.status(200).json({
        message: "Google sign in successful",
        token,
        user: {
            id: user.id,
            email: user.email,
            name: user.name,
            avatarUrl: user.avatarUrl,
        },
    });
});

// Forgot password route 
router.post("/forgot-password", otpLimiter, async(req, res) => {
    const {email} = parseInput(forgotPasswordSchema, req.body);

    const user = await prisma.user.findUnique({where: {email}});

    if(user) {
        await createAndSendOtp(email, "PASSWORD_RESET");
    }
    return res.status(200).json({
        message: "If an account exists for that email, a reset OTP has been sent",
    });
});

// Reset password route created
router.post("/reset-password", authLimiter, async(req, res) =>{
    const {email, code, newPassword} = parseInput(resetPasswordSchema, req.body);

    const user = await prisma.user.findUnique({where: {email}});
    if(!user) {
        throw new AppError (404, "Account not found");
    }

    await verifyOtpRecord(email, code, "PASSWORD_RESET");

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await prisma.$transaction([
        prisma.user.update({
            where: {id: user.id},
            data: {password: hashedPassword, isVerified: true},
        }),
        //Force re-login on all devices after a passowrd reset
        prisma.refreshToken.deleteMany({where: {userId: user.id}}),
    ]);

    clearRefreshCookie(res);
    return res.status(200).json({
        message: "Password reset successful. Please sign in."
    })
})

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
            await prisma.refreshToken.deleteMany({
                where: {id: stored.id}
            });
        }
        clearRefreshCookie(res);
        throw new AppError(401, "Refresh token revoked or expired");
    }

    // Rotate token atomically: prevent P2025 if two requests race on the same refresh token
    const deleted = await prisma.refreshToken.deleteMany({
        where: {id: stored.id}
    });
    if(deleted.count === 0) {
        clearRefreshCookie(res);
        throw new AppError(401, "Refresh token already used");
    }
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