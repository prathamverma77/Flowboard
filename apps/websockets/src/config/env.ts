function getRequiredSecret(name: string, devFallback: string): string{
    const value = process.env[name];
    if(value && value.length > 0) {
        return value;
    }

    if(process.env.NODE_ENV === "production") {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return devFallback;
}

export const env = {
  WS_PORT: Number(process.env.WS_PORT) || 3002,
  NODE_ENV: process.env.NODE_ENV || "development",
  JWT_SECRET: getRequiredSecret("JWT_SECRET", "flowboard_jwt_secret_dev_123"),
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123"
  ),
};