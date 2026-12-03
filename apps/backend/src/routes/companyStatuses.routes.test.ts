import express from "express";
import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "../db/prisma.js";
import { reportsRoutes } from "./reports.routes.js";
import { createCompanySharePointFolders } from "../services/sharepointFolders.js";

vi.mock("../db/prisma.js", () => ({ prisma: { $queryRaw: vi.fn(), $executeRaw: vi.fn(), $queryRawUnsafe: vi.fn() } }));
vi.mock("../services/sharepointFolders.js", () => ({ createCompanySharePointFolders: vi.fn() }));
vi.mock("../middleware/authenticate.js", () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: "test", email: "test@example.com", role: req.header("x-test-role") === "member" ? "member" : "superadmin", orgId: null };
    next();
  }
}));
const app = express().use(express.json()).use("/reports", reportsRoutes);
app.use((error: Error & { statusCode?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(error instanceof ZodError ? 400 : error.statusCode ?? 500).json({ error: error.message });
});
const columns = [
  { name: "id", dataType: "int", identity: true, primaryKey: true },
  { name: "Status", dataType: "nvarchar", nullable: false }
];
const company = { companyName: "Test", legalEntityName: "Test LLC", mailingAddress: "1 Main St", city: "Boston", state: "MA", postalCode: "02108", phoneNumber: "212-555-0100" };
beforeEach(() => vi.resetAllMocks());

it("creates a trimmed company status", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 7, Status: "Pending" }]);
  const response = await request(app).post("/reports/company-statuses").send({ Status: " Pending " });
  expect(response.status).toBe(201);
  const insert = vi.mocked(prisma.$queryRaw).mock.calls[2][0] as unknown as { strings: string[]; values: unknown[] };
  expect(insert.strings.join("")).toContain("tbl_CompanyStatus");
  expect(insert.values).toContain("Pending");
});

it.each(["", "   ", null, "a".repeat(101)])("rejects invalid status %s", async (Status) => {
  expect((await request(app).post("/reports/company-statuses").send({ Status })).status).toBe(400);
  expect((await request(app).patch("/reports/company-statuses/7").send({ Status })).status).toBe(400);
  expect(prisma.$queryRaw).not.toHaveBeenCalled();
});

it("rejects duplicate creation and rename", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([{ id: 7 }]);
  expect((await request(app).post("/reports/company-statuses").send({ Status: "Pending" })).status).toBe(409);
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([{ id: 7 }]);
  expect((await request(app).patch("/reports/company-statuses/8").send({ Status: "Pending" })).status).toBe(409);
});

it("prevents deleting a status assigned to a company", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(columns).mockResolvedValueOnce([{ id: 42 }]);
  expect((await request(app).delete("/reports/company-statuses/7")).status).toBe(409);
  expect(prisma.$executeRaw).not.toHaveBeenCalled();
});

it("lets members read choices but not administer statuses", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 7, name: "Pending" }]);
  expect((await request(app).get("/reports/company-status-lookups").set("x-test-role", "member")).body.data).toEqual([{ id: 7, name: "Pending" }]);
  expect((await request(app).post("/reports/company-statuses").set("x-test-role", "member").send({ Status: "Pending" })).status).toBe(403);
});

it("rejects a missing status before creating a company or SharePoint folders", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  expect((await request(app).post("/reports/tbl-companies").send({ ...company, companyStatusId: 999 })).status).toBe(400);
  expect(createCompanySharePointFolders).not.toHaveBeenCalled();
});

it("saves the selected status when creating a company", async () => {
  vi.mocked(createCompanySharePointFolders).mockResolvedValue({} as never);
  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([{ id: 7 }])
    .mockResolvedValueOnce([{ id: 42 }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 42, companyStatusId: 7, companyStatus: "Pending" }])
    .mockResolvedValueOnce([]);
  const response = await request(app).post("/reports/tbl-companies").send({ ...company, companyStatusId: 7 });
  expect(response.status).toBe(201);
  expect(response.body.data.companyStatus).toBe("Pending");
  const insert = vi.mocked(prisma.$queryRaw).mock.calls[1];
  expect((insert[0] as unknown as string[]).join("")).toContain("[CompanyStatusId]");
  expect(insert.slice(1)).toContain(7);
});

it.each([7, null, undefined])("updates, clears, or preserves company status (%s)", async (companyStatusId) => {
  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([{ id: 42, companyStatusId: 3, isActive: true }])
    .mockResolvedValueOnce([]);
  if (companyStatusId != null) vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ id: companyStatusId }]);
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ id: 42, companyStatusId: companyStatusId === undefined ? 3 : companyStatusId }]).mockResolvedValueOnce([]);
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1);
  const response = await request(app).patch("/reports/tbl-companies/42").send({ ...company, companyStatusId });
  expect(response.status).toBe(200);
  const update = vi.mocked(prisma.$executeRaw).mock.calls[0];
  const fragments = update[0] as unknown as string[];
  const statusPosition = fragments.findIndex((part) => part.endsWith("[CompanyStatusId] = "));
  expect(statusPosition).toBeGreaterThan(-1);
  expect(update[statusPosition + 1]).toBe(companyStatusId === undefined ? 3 : companyStatusId);
});

it("includes the selected status label in the company list", async () => {
  vi.mocked(prisma.$queryRawUnsafe).mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([{ id: 42, companyStatusId: 7, companyStatus: "Pending" }]);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  const response = await request(app).get("/reports/tbl-companies");
  expect(response.status).toBe(200);
  expect(response.body.data[0].companyStatus).toBe("Pending");
  expect(vi.mocked(prisma.$queryRawUnsafe).mock.calls[1][0]).toContain("LEFT JOIN dbo.tbl_CompanyStatus");
});

it.each([
  ["Inactive", false],
  ["Active", true],
  ["Sold", true],
  ["Closed", true]
])("bulk changes selected companies to %s and synchronizes active state", async (name, isActive) => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ id: 7, name }]);
  vi.mocked(prisma.$executeRaw).mockResolvedValueOnce(2);
  const response = await request(app).patch("/reports/tbl-companies/bulk-company-status").send({ ids: [42, 43], companyStatusId: 7 });
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ updated: 2, companyStatusId: 7, companyStatus: name, isActive });
  const update = vi.mocked(prisma.$executeRaw).mock.calls[0];
  expect((update[0] as unknown as { strings: string[] }).strings.join("")).toContain("[CompanyStatusId]");
  expect((update[0] as unknown as { values: unknown[] }).values).toEqual(expect.arrayContaining([7, isActive, 42, 43]));
});

it("rejects an unknown bulk company status", async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]);
  const response = await request(app).patch("/reports/tbl-companies/bulk-company-status").send({ ids: [42], companyStatusId: 999 });
  expect(response.status).toBe(400);
  expect(prisma.$executeRaw).not.toHaveBeenCalled();
});
