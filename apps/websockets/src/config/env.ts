const INSECURE_PLACEHOLDERS = new Set([
  "flowboard_jwt_secret_dev_123",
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

export const env = {
  WS_PORT: Number(process.env.WS_PORT || process.env.PORT) || 3002,
  NODE_ENV: process.env.NODE_ENV || "development",
  JWT_SECRET: getRequiredSecret("JWT_SECRET", "flowboard_jwt_secret_dev_123"),
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123"
  ),
  REDIS_URL: process.env.REDIS_URL || "",
};