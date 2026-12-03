import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { authorize } from "../middleware/authorize.js";
import { memberCompanyScope } from "../services/memberCompanyScope.js";

export const uploadColumnsRoutes = Router();

const MAX_COLUMN_LENGTH = 255;

/**
 * Splits a pasted column list into names. Accepts one per line, or tab / comma
 * separated (as copied from a spreadsheet row). Blank entries are dropped and
 * repeats are removed ignoring case, keeping the first spelling.
 */
export function parseColumnList(text: string): string[] {
  const seen = new Set<string>();
  const columns: string[] = [];
  for (const part of text.split(/[\r\n\t,]+/)) {
    const name = part.replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    columns.push(name);
  }
  return columns;
}

const companyIdSchema = z.coerce.number().int().positive().max(2147483647);
const submitSchema = z.object({
  companyId: companyIdSchema,
  columns: z.string().max(100_000)
});
const lookupSchema = z.object({
  bills: z.array(z.object({
    accountNumber: z.string().max(500),
    serviceRefPod: z.string().max(500)
  })).min(1).max(1000)
});
// Formatting is ignored, as in the meter check that Submit to DB runs.
const normalizeIdentifier = (value: string | null) => (value ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

async function companyAllowed(req: Parameters<typeof memberCompanyScope>[0], companyId: number) {
  const scope = await memberCompanyScope(req);
  if (scope !== null && !scope.includes(companyId)) return false;
  const rows = await prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT [id] FROM dbo.tblCompany WHERE [id] = ${companyId} AND [isDeleted] = 0
  `);
  return rows.length > 0;
}

// CreateUploads: each bill's account number -> meter list -> company -> saved columns.
// Read-only; POST because the list of bills does not fit in a URL.
uploadColumnsRoutes.post("/lookup", authorize("report:read"), async (req, res, next) => {
  try {
    const { bills } = lookupSchema.parse(req.body);
    const scope = await memberCompanyScope(req.user);
    const accounts = [...new Set(bills.map((bill) => normalizeIdentifier(bill.accountNumber)).filter(Boolean))];

    const meters = !accounts.length || scope?.length === 0 ? [] : await prisma.$queryRaw<Array<{
      accountNumber: string; serviceRefPod: string | null; companyId: number | null; companyName: string | null;
    }>>(Prisma.sql`
      SELECT m.[Account Number] AS accountNumber, m.[Service Ref/POD] AS serviceRefPod,
        co.[id] AS companyId, co.[Company Name] AS companyName
      FROM dbo.tbl_MeterList m
      LEFT JOIN dbo.tblCompany co ON co.[id] = m.[CompanyID] AND co.[isDeleted] = 0
      WHERE UPPER(REGEXP_REPLACE(ISNULL(m.[Account Number], ''), '[^A-Za-z0-9]', '')) IN (${Prisma.join(accounts)})
        ${scope ? Prisma.sql`AND co.[id] IN (${Prisma.join(scope)})` : Prisma.empty}
    `);

    const companyIds = [...new Set(meters.flatMap((meter) => meter.companyId ?? []))];
    const saved = companyIds.length ? await prisma.$queryRaw<Array<{ companyId: number; columnName: string }>>(Prisma.sql`
      SELECT [CompanyId] AS companyId, [ColumnName] AS columnName FROM dbo.tblUploadColumns
      WHERE [CompanyId] IN (${Prisma.join(companyIds)}) ORDER BY [CompanyId], [ColumnOrder], [id]
    `) : [];

    const data = bills.map((bill) => {
      const account = normalizeIdentifier(bill.accountNumber);
      const serviceRef = normalizeIdentifier(bill.serviceRefPod);
      const accountMeters = meters.filter((meter) => normalizeIdentifier(meter.accountNumber) === account);
      // Service Ref/POD picks the company when meters share an account number.
      const exact = accountMeters.filter((meter) => serviceRef && normalizeIdentifier(meter.serviceRefPod) === serviceRef);
      const matched = exact.length ? exact : accountMeters;
      const companies = new Map(matched.flatMap((meter) =>
        meter.companyId === null ? [] : [[meter.companyId, meter.companyName] as const]));
      return {
        meterFound: matched.length > 0,
        companies: [...companies].map(([id, name]) => ({
          id, name, columns: saved.filter((row) => row.companyId === id).map((row) => row.columnName)
        }))
      };
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
});

uploadColumnsRoutes.get("/:companyId", authorize("report:read"), async (req, res, next) => {
  try {
    const companyId = companyIdSchema.parse(req.params.companyId);
    if (!(await companyAllowed(req.user, companyId))) return res.status(404).json({ error: "Company not found" });
    const rows = await prisma.$queryRaw<Array<{ columnName: string }>>(Prisma.sql`
      SELECT [ColumnName] AS columnName FROM dbo.tblUploadColumns
      WHERE [CompanyId] = ${companyId} ORDER BY [ColumnOrder], [id]
    `);
    return res.json({ companyId, columns: rows.map((row) => row.columnName) });
  } catch (error) {
    return next(error);
  }
});

// Saving replaces the company's whole list so the stored order matches what was pasted.
uploadColumnsRoutes.post("/", authorize("company:create"), async (req, res, next) => {
  try {
    const input = submitSchema.parse(req.body);
    const columns = parseColumnList(input.columns);
    if (!columns.length) return res.status(400).json({ error: "Enter at least one column name." });
    const tooLong = columns.find((name) => name.length > MAX_COLUMN_LENGTH);
    if (tooLong) return res.status(400).json({ error: `Column name is longer than ${MAX_COLUMN_LENGTH} characters: ${tooLong.slice(0, 60)}...` });
    if (columns.length > 1000) return res.status(400).json({ error: "A company can have at most 1000 columns." });
    if (!(await companyAllowed(req.user, input.companyId))) return res.status(404).json({ error: "Company not found" });

    const createdBy = req.user?.email ?? null;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`DELETE FROM dbo.tblUploadColumns WHERE [CompanyId] = ${input.companyId}`);
      // Insert in chunks to stay well under SQL Server's 2100 parameter limit.
      for (let start = 0; start < columns.length; start += 400) {
        const values = columns.slice(start, start + 400).map((name, index) =>
          Prisma.sql`(${input.companyId}, ${name}, ${start + index + 1}, ${createdBy})`);
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO dbo.tblUploadColumns ([CompanyId], [ColumnName], [ColumnOrder], [CreatedBy])
          VALUES ${Prisma.join(values)}
        `);
      }
    });
    return res.status(201).json({ companyId: input.companyId, saved: columns.length, columns });
  } catch (error) {
    return next(error);
  }
});
