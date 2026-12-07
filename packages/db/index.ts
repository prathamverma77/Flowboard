import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

// Load packages/db/.env when DATABASE_URL isn't already provided by the host process
if (!process.env.DATABASE_URL) {
    dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)) });
}

const adapter = new PrismaPg(
    { connectionString: process.env.DATABASE_URL }
);

export const prisma = new PrismaClient({ adapter });
export * from "@prisma/client";