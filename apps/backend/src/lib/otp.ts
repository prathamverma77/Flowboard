import crypto from "node:crypto";
import { prisma, type OtpPurpose } from "db";
import { AppError } from "../middleware/errorHandler";
import { sendOtpEmail } from "./mailer";
import { hashToken } from "./tokens";

const OTP_TTL_MS = 10 * 60 * 1000;// 10 mins
const MAX_OTP_ATTEMPTS = 5;


export async function createAndSendOtp (
    email: string,
    purpose: OtpPurpose
): Promise<void> {
    const code = crypto.randomInt(100000, 1000000).toString();
    const codeHash = hashToken(code);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    // Replace any older unused OTP for this email + purpose and prune expired OTPs
    await prisma.otpCode.deleteMany({
        where: {
            OR: [{ email, purpose }, { expiresAt: { lt: new Date() } }],
        },
    });

    await prisma.otpCode.create({
        data: {email, codeHash, purpose, expiresAt},
    });

    await sendOtpEmail(email, code, purpose);
}

export async function verifyOtpRecord(
    email: string,
    code: string,
    purpose: OtpPurpose
): Promise<void> {
    const record = await prisma.otpCode.findFirst({
        where: {email, purpose},
        orderBy: {createdAt:"desc"},
    });

    if(!record) {
        throw new AppError(400, "No active OTP found. Please request a new code.");
    }

    if (record.expiresAt < new Date()) {
        await prisma.otpCode.delete({ where: { id: record.id } });
        throw new AppError(400, "OTP has expired. Please request a new code.");
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
        await prisma.otpCode.delete({ where: { id: record.id } });
        throw new AppError(429, "Too many wrong attempts. Please request a new OTP.");
    }

    const submittedHash = hashToken(code);
    if(submittedHash !== record.codeHash) {
        await prisma.otpCode.update({
            where: {id: record.id},
            data: {attempts: {increment: 1}},
        });
        throw new AppError(400, "Invalid OTP code");
    }

    //One time use: delete OTP immediately after verification
    await prisma.otpCode.delete({where: {id: record.id}});
}