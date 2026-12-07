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
};