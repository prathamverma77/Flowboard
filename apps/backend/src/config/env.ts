function getRequiredSecret(name: string, deveFallback: string): string{
    const value = process.env[name];
    if(value && value.length > 0) {
        return value;
    }

    if(process.env.NODE_ENV === "production") {
        throw new Error(`Missing required environment variable: ${name}`);
    }

    return deveFallback;
}

export const env = {
    PORT: Number(process.env.PORT) || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  IS_PROD: process.env.NODE_ENV === "production",
  FRONTEND_URL: process.env.FRONTEND_URL || "http://localhost:5173",
  JWT_SECRET: getRequiredSecret("JWT_SECRET", "flowboard_jwt_secret_dev_123"),
  REFRESH_SECRET: getRequiredSecret(
    "REFRESH_SECRET",
    "flowboard_refresh_secret_dev_123"
  ),

  SMTP_HOST: process.env.SMTP_HOST || "smtp.gmail.com",
  SMTP_PORT: Number(process.env.SMTP_PORT) || 587,
  SMTP_USER: process.env.SMTP_USER || "",
  SMTP_PASS: process.env.SMTP_PASS || "",
  EMAIL_FROM:
    process.env.EMAIL_FROM ||
    (process.env.SMTP_USER ? `FlowBoard <${process.env.SMTP_USER}>` : "FlowBoard <noreply@flowboard.local>"),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
  WS_INTERNAL_URL: process.env.WS_INTERNAL_URL || "http://localhost:3002",
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123"
  ),
};