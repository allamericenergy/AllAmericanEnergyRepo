import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
const configDirectory = path.dirname(fileURLToPath(import.meta.url));
const backendDirectory = path.resolve(configDirectory, "../..");
const repositoryDirectory = path.resolve(backendDirectory, "../..");
for (const envPath of [
    path.resolve(process.cwd(), ".env"),
    path.resolve(backendDirectory, ".env"),
    path.resolve(repositoryDirectory, ".env")
]) {
    dotenv.config({ path: envPath, override: false });
}
const envSchema = z.object({
    NODE_ENV: z.string().default("development"),
    DEMO_MODE: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
    DATABASE_URL: z.string().min(1).default("sqlserver://LAPTOP-L4K0EB02:1433;database=GreenEnergyDB;user=sa;password=admin;encrypt=true;trustServerCertificate=true"),
    JWT_ACCESS_SECRET: z.string().min(20).default("local-access-secret-change-me"),
    JWT_REFRESH_SECRET: z.string().min(20).default("local-refresh-secret-change-me"),
    ACCESS_TOKEN_TTL: z.string().default("9m"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
    CORS_ORIGIN: z.string().default("http://localhost:5173"),
    FRONTEND_URL: z.string().url().default("http://localhost:5173"),
    SENTRY_DSN: z.string().optional(),
    SHAREPOINT_TENANT_ID: z.string().optional(),
    SHAREPOINT_CLIENT_ID: z.string().optional(),
    SHAREPOINT_CLIENT_SECRET: z.string().optional(),
    SHAREPOINT_SITE_ID: z.string().optional(),
    SHAREPOINT_DRIVE_ID: z.string().optional(),
    SHAREPOINT_COMPANY_ROOT_PATH: z.string().default(""),
    SHAREPOINT_COMPANY_SUBFOLDERS: z.string().default(""),
    SHAREPOINT_COMPANY_SUBFOLDERS_UTILITYBILLS: z.string().default(""),
    AZURE_VISION_ENDPOINT: z.string().optional(),
    AZURE_VISION_KEY: z.string().optional(),
    AZURE_VISION_OCR_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
    AZURE_OPENAI_ENDPOINT: z.string().optional(),
    AZURE_OPENAI_API_KEY: z.string().optional(),
    AZURE_OPENAI_DEPLOYMENT: z.string().optional(),
    AZURE_OPENAI_PDF_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_PDF_MODEL: z.string().default("claude-opus-5-5"),
    ANTHROPIC_PDF_TIMEOUT_MS: z.coerce.number().int().positive().default(300000)
});
export const env = envSchema.parse(process.env);
