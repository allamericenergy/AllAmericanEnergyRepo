import express from "express";
import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "../db/prisma.js";
import { reportsRoutes } from "./reports.routes.js";

vi.mock("../db/prisma.js", () => ({ prisma: { $queryRaw: vi.fn() } }));
vi.mock("../middleware/authenticate.js", () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: "test", email: "test@example.com", role: "superadmin", orgId: null };
    next();
  }
}));
const app = express().use(express.json()).use("/reports", reportsRoutes);
app.use((error: Error & { statusCode?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(error instanceof ZodError ? 400 : error.statusCode ?? 500).json({ error: error.message });
});
const columns = [
  { name: "id", dataType: "int", identity: true, primaryKey: true },
  { name: "Status", dataType: "nvarchar", nullable: true }
];
beforeEach(() => vi.resetAllMocks());

it("creates a trimmed status in the shared meter status table", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 7, Status: "Pending" }]);
  const response = await request(app).post("/reports/meter-statuses").send({ Status: "  Pending  " });
  expect(response.status).toBe(201);
  expect(response.body.data).toEqual({ id: 7, Status: "Pending" });
  const insert = vi.mocked(prisma.$queryRaw).mock.calls[2][0] as unknown as { strings: string[]; values: unknown[] };
  expect(insert.strings.join("")).toContain("tbl_Status");
  expect(insert.values).toContain("Pending");
});

it("rejects an existing status", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([{ exists: 1 }]);
  const response = await request(app).post("/reports/meter-statuses").send({ Status: "Pending" });
  expect(response.status).toBe(409);
  expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
});

it.each(["", "   ", null])("rejects blank status %s on create and update", async (Status) => {
  expect((await request(app).post("/reports/meter-statuses").send({ Status })).status).toBe(400);
  expect((await request(app).patch("/reports/meter-statuses/7").send({ Status })).status).toBe(400);
  expect(prisma.$queryRaw).not.toHaveBeenCalled();
});
