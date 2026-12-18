import nodemailer from "nodemailer";
import type {OtpPurpose, Role} from "db";
import { env } from "../config/env";

const hasMailjetConfig = Boolean(env.MAILJET_API_KEY && env.MAILJET_SECRET_KEY);
const hasSmtpConfig = Boolean(env.SMTP_USER && env.SMTP_PASS);

const transporter =
    !hasMailjetConfig && hasSmtpConfig
        ? nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_PORT === 465,
            connectionTimeout: 10_000,
            auth: {
                user: env.SMTP_USER,
                pass: env.SMTP_PASS,
            },
        })
        : null;

function parseFromAddress(from: string): { Email: string; Name?: string } {
    const match = from.match(/^(.*?)\s*<([^>]+)>$/);
    if (match && match[2]) {
        const name = match[1]?.trim();
        const email = match[2].trim();
        return name ? { Email: email, Name: name } : { Email: email };
    }
    return { Email: from.trim() };
}

async function sendViaMailjet(to: string, subject: string, html: string, text: string) {
    const credentials = Buffer.from(
        `${env.MAILJET_API_KEY}:${env.MAILJET_SECRET_KEY}`
    ).toString("base64");

    const response = await fetch("https://api.mailjet.com/v3.1/send", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${credentials}`,
        },
        body: JSON.stringify({
            Messages: [
                {
                    From: parseFromAddress(env.EMAIL_FROM),
                    To: [{ Email: to }],
                    Subject: subject,
                    HTMLPart: html,
                    TextPart: text,
                },
            ],
        }),
        signal: AbortSignal.timeout(15_000),
    });

    const data = (await response.json().catch(() => ({}))) as {
        Messages?: Array<{ Status?: string; Errors?: unknown }>;
        ErrorMessage?: string;
    };

    const msgStatus = data.Messages?.[0]?.Status;
    if (!response.ok || (msgStatus && msgStatus !== "success")) {
        console.error("Mailjet API error:", response.status, JSON.stringify(data));
        throw new Error("Failed to send email");
    }
}

async function sendEmail(to: string, subject: string, html: string, devNote: string) {
    if (hasMailjetConfig) {
        try {
            await sendViaMailjet(to, subject, html, devNote);
            return;
        } catch (err) {
            console.error("Mailjet email error: ", err);
            throw new Error("Failed to send email");
        }
    }

    if(!transporter) {
        if(env.IS_PROD) {
            throw new Error("MAILJET_API_KEY/MAILJET_SECRET_KEY or SMTP credentials are required in production");
        }
        console.log(`\n[DEV MAILER] To: ${to} | Subject: ${subject}\n${devNote}\n`);
        return;
    }

    try {
        await transporter.sendMail({
            from: env.EMAIL_FROM,
            to,
            subject,
            html,
        });
    } catch (err) {
        console.error("SMTP email error: ", err);
        throw new Error("Failed to send email");
    }
}

export async function sendOtpEmail(
    to: string,
    otp: string,
    purpose: OtpPurpose
) : Promise<void> {
    const isReset = purpose === "PASSWORD_RESET";
    const subject = isReset
        ? "Reset your Flowboard password"
        : "Verify your Flowboard email";
    
    const heading = isReset ? "Password Reset Code" : "Verify Your Email";
    const actionText = isReset
        ? "Use this 6-digit code to reset your Flowboard password:"
        : "Use this 6-digit code to verify you Flowboard account:";

    const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>${heading}</h2>
      <p>${actionText}</p>
      <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #f4f4f5; border-radius: 8px; display: inline-block;">
        ${otp}
      </div>
      <p style="color: #71717a; font-size: 13px; margin-top: 16px;">
        This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.
      </p>
    </div>
  `;

    await sendEmail(to, subject, html, `OTP Code (${purpose}): ${otp}`);
}

export async function sendWelcomeEmail(
    to: string,
    name?: string | null
): Promise<void> {
    const greeting = name ? `Hi ${name},` : "Welcome to FlowBoard,";

    const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Welcome to FlowBoard</h2>
      <p>${greeting}</p>
      <p>Your account is ready. Create an organization, invite your teammates, and start organizing tasks on real-time Kanban boards.</p>
      <p style="margin-top: 20px;">
        <a href="${env.FRONTEND_URL}" style="background: #18181b; color: #fff; padding: 10px 18px; text-decoration: none; border-radius: 6px;">
          Open FlowBoard
        </a>
      </p>
    </div>
  `;

    await sendEmail (
        to,
        "Welcome to FlowBoard",
        html,
        `Welcome email triggered for ${to}`
    );
}

export async function sendInviteEmail(
  to: string,
  orgName: string,
  inviterEmail: string,
  role: Role,
  inviteLink: string
) : Promise<void> {
  const subject = `You're invited to join ${orgName} on FlowBoard`;
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Join ${orgName} on FlowBoard</h2>
      <p><strong>${inviterEmail}</strong> invited you to join <strong>${orgName}</strong> as a <strong>${role}</strong>.</p>
      <p style="margin: 24px 0;">
        <a href="${inviteLink}" style="background: #18181b; color: #fff; padding: 10px 18px; text-decoration: none; border-radius: 6px;">
          Accept Invitation
        </a>
      </p>
      <p style="color: #71717a; font-size: 13px;">
        This invitation expires in 7 days. Sign in with <strong>${to}</strong> to accept it.
      </p>
    </div>
  `;

  await sendEmail(
    to,
    subject,
    html,
    `Invite Link for ${to} (${orgName} - ${role}): ${inviteLink}`
  );
}