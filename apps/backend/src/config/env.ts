const INSECURE_PLACEHOLDERS = new Set([
  "flowboard_jwt_secret_dev_123",
  "flowboard_refresh_secret_dev_123",
  "flowboard_internal_ws_secret_dev_123",
  "changeme",
  "secret",
]);

function getRequiredSecret(name: string, devFallback: string): string {
  const value = process.env[name]?.trim();

  if (process.env.NODE_ENV === "production") {
    if (!value || value.length < 32) {
      throw new Error(`${name} must be at least 32 characters in production`);
    }
    if (INSECURE_PLACEHOLDERS.has(value)) {
      throw new Error(`${name} cannot use a default placeholder in production`);
    }
    return value;
  }

  return value && value.length > 0 ? value : devFallback;
}

function getCookieSecure(frontendUrl: string, isProd: boolean): boolean {
  const raw = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return isProd;
  }
  if (raw !== "true" && raw !== "false") {
    throw new Error('COOKIE_SECURE must be "true" or "false"');
  }
  const cookieSecure = raw === "true";
  if (frontendUrl.startsWith("https://") && !cookieSecure) {
    throw new Error("COOKIE_SECURE cannot be false when FRONTEND_URL uses HTTPS");
  }
  return cookieSecure;
}

export const env = {
    PORT: Number(process.env.PORT) || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  IS_PROD: process.env.NODE_ENV === "production",
  FRONTEND_URL: process.env.FRONTEND_URL || "http://localhost:5173",
  COOKIE_SECURE: getCookieSecure(
    process.env.FRONTEND_URL || "http://localhost:5173",
    process.env.NODE_ENV === "production"
  ),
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
  MAILJET_API_KEY: (process.env.MAILJET_API_KEY || process.env.MAILJET_API_Key || "").trim(),
  MAILJET_SECRET_KEY: (process.env.MAILJET_SECRET_KEY || "").trim(),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
  WS_INTERNAL_URL: process.env.WS_INTERNAL_URL || "http://localhost:3002",
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123",
  

  ),
  REDIS_URL: process.env.REDIS_URL || "",
};