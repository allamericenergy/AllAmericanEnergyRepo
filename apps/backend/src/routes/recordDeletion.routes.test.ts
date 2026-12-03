import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordDeletionRoutes } from "./recordDeletion.routes.js";

const tx = vi.hoisted(() => ({ $queryRaw: vi.fn(), $executeRaw: vi.fn(), note: { deleteMany: vi.fn() } }));
vi.mock("../db/prisma.js", () => ({ prisma: { $transaction: vi.fn((callback) => callback(tx)) } }));
const app = express().use(express.json()).use((req, _res, next) => {
  req.user = { id: "test", email: "test@example.com", role: (req.header("x-role") ?? "superadmin") as "superadmin", orgId: null };
  next();
}).use(recordDeletionRoutes).use((_req, res) => res.status(404).end()).use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(400).json({ error: String(error) });
});
const relations = [{ meterId: 1, meter: "M1", contractId: 2, contract: "C2", companyId: 3, company: "Child", parentCompanyId: 4, parentCompany: "Parent" }];
function seed() { tx.$queryRaw.mockResolvedValueOnce([{ id: 1, label: "Selected" }]).mockResolvedValueOnce(relations); }
beforeEach(() => { vi.clearAllMocks(); tx.$queryRaw.mockReset(); tx.$executeRaw.mockResolvedValue(1); });
describe.each(["meters", "contracts"])("%s deletion", (kind) => {
  it.each(["admin", "member", "user"])("rejects preview and deletion for %s", async (role) => {
    expect((await request(app).get(`/${kind}/1/deletion-preview`).set("x-role", role)).status).toBe(403);
    expect((await request(app).delete(`/${kind}/1`).set("x-role", role)).status).toBe(403);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it("previews all relationships and deletes only the confirmed record and its links", async () => {
    seed();
    const preview = await request(app).get(`/${kind}/1/deletion-preview`);
    expect(preview.body.relations).toEqual(relations);
    seed();
    const result = await request(app).delete(`/${kind}/1`).send({ confirmation: preview.body.confirmation });
    expect(result.status).toBe(200);
    expect(tx.$executeRaw.mock.calls[0][0].sql).toContain("DELETE FROM dbo.tbl_CompanyMeterContract");
    expect(tx.$executeRaw.mock.calls[1][0].sql).toContain(kind === "meters" ? "DELETE FROM dbo.tbl_MeterList" : "DELETE FROM dbo.tbl_Contract");
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(tx.note.deleteMany).toHaveBeenCalledWith({ where: { relatedType: kind === "meters" ? "meter" : "contract", relatedId: "1" } });
  });
  it("rejects stale confirmation without deleting anything", async () => {
    seed();
    expect((await request(app).delete(`/${kind}/1`).send({ confirmation: "0".repeat(64) })).status).toBe(409);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it("requires confirmation and valid IDs", async () => {
    expect((await request(app).delete(`/${kind}/1`).send({})).status).toBe(400);
    expect((await request(app).get(`/${kind}/invalid/deletion-preview`)).status).toBe(400);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it("returns 404 for missing records", async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect((await request(app).get(`/${kind}/1/deletion-preview`)).status).toBe(404);
    expect((await request(app).delete(`/${kind}/1`).send({ confirmation: "0".repeat(64) })).status).toBe(404);
  });
});
it("passes unrelated requests through", async () => {
  expect((await request(app).get("/meters").set("x-role", "member")).status).toBe(404);
});
