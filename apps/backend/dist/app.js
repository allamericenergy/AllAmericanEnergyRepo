import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import client from "prom-client";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { env } from "./config/env.js";
import { authRoutes } from "./routes/auth.routes.js";
import { usersRoutes } from "./routes/users.routes.js";
import { crmRoutes } from "./routes/crm.routes.js";
import { reportsRoutes } from "./routes/reports.routes.js";
import { rbacRoutes } from "./routes/rbac.routes.js";
import { utilityInvoicesRoutes } from "./routes/utilityInvoices.routes.js";
import { uploadColumnsRoutes } from "./routes/uploadColumns.routes.js";
import { invoiceServiceColumnsRoutes } from "./routes/invoiceServiceColumns.routes.js";
import { authenticate } from "./middleware/authenticate.js";
import { createApp as createPdfApp } from "./pdf/app.js";
export function createApp() {
    const app = express();
    const registry = new client.Registry();
    const configuredOrigins = env.CORS_ORIGIN.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);
    const allowedOrigins = new Set([
        ...configuredOrigins,
        "https://red-pebble-056a3ca0f.7.azurestaticapps.net",
        "https://www.allamerican.energy",
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ]);
    client.collectDefaultMetrics({ register: registry });
    app.use(helmet());
    app.use(cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.has(origin))
                return callback(null, true);
            return callback(new Error(`CORS origin not allowed: ${origin}`));
        }
    }));
    // A 15 MB contract file expands to 20 MB in Base64, plus form fields.
    app.use("/api/reports/contracts", express.json({ limit: "21mb" }));
    app.use("/api/reports/member-bills", express.json({ limit: "21mb" }));
    app.use("/api/utility-invoices/bill-file", express.json({ limit: "21mb" }));
    app.use(express.json({ limit: "1mb" }));
    app.use((req, res, next) => {
        const startedAt = Date.now();
        res.on("finish", () => {
            console.log(JSON.stringify({
                method: req.method,
                path: req.path,
                statusCode: res.statusCode,
                durationMs: Date.now() - startedAt
            }));
        });
        next();
    });
    app.get("/api/health", (_req, res) => res.json({ ok: true }));
    app.get("/metrics", async (_req, res) => {
        res.setHeader("content-type", registry.contentType);
        res.send(await registry.metrics());
    });
    const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 25, standardHeaders: true });
    app.use("/api/auth", authLimiter, authRoutes);
    app.use("/api/users", usersRoutes);
    app.use("/api/rbac", rbacRoutes);
    app.use("/api/pdf", authenticate, createPdfApp({
        maxFileSizeMB: 15,
        extractionPath: "/extract",
        azureVision: {
            endpoint: env.AZURE_VISION_ENDPOINT,
            key: env.AZURE_VISION_KEY,
            timeoutMs: env.AZURE_VISION_OCR_TIMEOUT_MS
        },
        openAi: {
            endpoint: env.AZURE_OPENAI_ENDPOINT,
            apiKey: env.AZURE_OPENAI_API_KEY,
            deployment: env.AZURE_OPENAI_DEPLOYMENT,
            timeoutMs: env.AZURE_OPENAI_PDF_TIMEOUT_MS
        },
        claude: {
            apiKey: env.ANTHROPIC_API_KEY,
            model: env.ANTHROPIC_PDF_MODEL,
            timeoutMs: env.ANTHROPIC_PDF_TIMEOUT_MS
        }
    }));
    app.use("/api/utility-invoices", authenticate, utilityInvoicesRoutes);
    app.use("/api/upload-columns", authenticate, uploadColumnsRoutes);
    app.use("/api/invoice-service-columns", authenticate, invoiceServiceColumnsRoutes);
    app.use("/api", crmRoutes);
    app.use("/api/reports", reportsRoutes);
    const openApiPath = [
        path.resolve(process.cwd(), "docs/openapi.yaml"),
        path.resolve(process.cwd(), "../../docs/openapi.yaml")
    ].find((candidate) => fs.existsSync(candidate));
    if (openApiPath) {
        const document = YAML.parse(fs.readFileSync(openApiPath, "utf8"));
        app.use("/docs", swaggerUi.serve, swaggerUi.setup(document));
    }
    app.use((error, _req, res, _next) => {
        if (error && typeof error === "object" && "issues" in error) {
            return res.status(400).json({ error: "Validation failed", details: error });
        }
        const statusCode = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode) : 500;
        const message = error instanceof Error ? error.message : "Internal server error";
        return res.status(statusCode).json({ error: message });
    });
    return app;
}
