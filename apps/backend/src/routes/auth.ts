import { Router } from "express";
import { prisma } from "db";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || "flowboard_jwt_secret_dev_123";

// SIGNUP ENDPOINT
router.post("/signup", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password || password.length < 6) {
            return res.status(400).json({
                error: "Email and a password of min 6 characters are required"
            });
        }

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
        const token = jwt.sign(
            { userId: user.id },
            JWT_SECRET,
            { expiresIn: "7d" }
        );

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
router.post("/signin", async (req, res) => {
    try {
        const {email, password} = req.body;

        if(!email || !password ) {
            return res.status(400).json({
                error: "Email and password are required"
            });
        }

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
        const token = jwt.sign({userId: user.id}, JWT_SECRET, {expiresIn: "7d"});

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


export default router;
