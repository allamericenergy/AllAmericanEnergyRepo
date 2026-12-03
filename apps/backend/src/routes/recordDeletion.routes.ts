import { createHash } from "node:crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

export const recordDeletionRoutes = Router();
recordDeletionRoutes.use((req, res, next) => {
  if (!((req.method === "DELETE" && /^\/(meters|contracts)\/[^/]+\/?$/.test(req.path)) ||
    (req.method === "GET" && /^\/(meters|contracts)\/[^/]+\/deletion-preview\/?$/.test(req.path)))) return next("router");
  if (req.user?.role !== "superadmin") return res.status(403).json({ error: "Only superadmins can delete meters and contracts." });
  next();
});

for (const kind of ["meters", "contracts"] as const) {
  const table = Prisma.raw(kind === "meters" ? "dbo.tbl_MeterList" : "dbo.tbl_Contract");
  const linkColumn = Prisma.raw(kind === "meters" ? "[MeterID]" : "[ContractID]");
  async function preview(tx: Prisma.TransactionClient, id: number) {
    const records = await tx.$queryRaw<Array<{ id: number; label: string | null }>>(Prisma.sql`
      SELECT [id], ${Prisma.raw(kind === "meters" ? "[Account Number]" : "[ContractID]")} AS label FROM ${table} WHERE [id] = ${id}
    `);
    if (!records.length) return null;
    const relations = await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT DISTINCT m.[id] AS meterId, m.[Account Number] AS meter,
        c.[id] AS contractId, c.[ContractID] AS contract,
        co.[id] AS companyId, co.[Company Name] AS company,
        parent.[id] AS parentCompanyId, parent.[Company Name] AS parentCompany
      FROM dbo.tbl_CompanyMeterContract link
      LEFT JOIN dbo.tbl_MeterList m ON m.[id] = link.[MeterID]
      LEFT JOIN dbo.tbl_Contract c ON c.[id] = link.[ContractID]
      LEFT JOIN dbo.tblCompany co ON co.[id] = link.[CompanyID]
      LEFT JOIN dbo.tblCompany parent ON parent.[id] = co.[ParentCompanyID]
      WHERE link.${linkColumn} = ${id}
      ${kind === "meters" ? Prisma.sql`UNION
        SELECT m.[id], m.[Account Number], NULL, NULL, co.[id], co.[Company Name], parent.[id], parent.[Company Name]
        FROM dbo.tbl_MeterList m
        LEFT JOIN dbo.tblCompany co ON co.[id] = m.[CompanyID]
        LEFT JOIN dbo.tblCompany parent ON parent.[id] = co.[ParentCompanyID]
        WHERE m.[id] = ${id}` : Prisma.empty}
      ORDER BY companyId, meterId, contractId
    `);
    const data = { record: records[0], relations };
    return { ...data, confirmation: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
  }
  recordDeletionRoutes.get(`/${kind}/:id/deletion-preview`, async (req, res, next) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const result = await prisma.$transaction((tx) => preview(tx, id));
      if (!result) return res.status(404).json({ error: "Record not found." });
      return res.json(result);
    } catch (error) { next(error); }
  });
  recordDeletionRoutes.delete(`/${kind}/:id`, async (req, res, next) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const { confirmation } = z.object({ confirmation: z.string().length(64) }).parse(req.body);
      const result = await prisma.$transaction(async (tx) => {
        const current = await preview(tx, id);
        if (!current) return { status: 404, body: { error: "Record not found." } };
        if (current.confirmation !== confirmation) return { status: 409, body: { error: "Related records changed. Close and reopen the confirmation to review them." } };
        await tx.$executeRaw(Prisma.sql`DELETE FROM dbo.tbl_CompanyMeterContract WHERE ${linkColumn} = ${id}`);
        await tx.note.deleteMany({ where: { relatedType: kind === "meters" ? "meter" : "contract", relatedId: String(id) } });
        await tx.$executeRaw(Prisma.sql`DELETE FROM ${table} WHERE [id] = ${id}`);
        return { status: 200, body: { deleted: 1 } };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return res.status(result.status).json(result.body);
    } catch (error) { next(error); }
  });
}
