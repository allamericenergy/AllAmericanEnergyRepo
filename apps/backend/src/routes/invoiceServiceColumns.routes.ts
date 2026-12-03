import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { authorize } from "../middleware/authorize.js";
import {
  ensureInvoiceServiceColumnsTable, invoiceTableForProduct, listInvoiceTableColumns, listSavedInvoiceColumns, resolveColumnNames
} from "../services/invoiceServiceColumns.js";

export const invoiceServiceColumnsRoutes = Router();

const idSchema = z.coerce.number().int().positive().max(2147483647);
const selectionSchema = z.object({ utilityId: idSchema, productId: idSchema });
const saveSchema = selectionSchema.extend({ columns: z.array(z.string().trim().min(1).max(255)).min(1).max(1000) });

// Organization settings: administrators only, like the other Organization tables.
invoiceServiceColumnsRoutes.use(authorize("org:administer"));

invoiceServiceColumnsRoutes.get("/utilities", async (_req, res, next) => {
  try {
    const utilities = await prisma.$queryRaw<Array<{ id: number; name: string }>>`
      SELECT [id] AS id, [Utility] AS name FROM dbo.tbl_Utility ORDER BY [Utility]
    `;
    return res.json({ data: utilities });
  } catch (error) { return next(error); }
});

// Products linked to the utility (UtilityStateProduct) that have an invoice table.
// A utility with no links falls back to every product so it can still be set up.
invoiceServiceColumnsRoutes.get("/products", async (req, res, next) => {
  try {
    const utilityId = idSchema.parse(req.query.utilityId);
    const linked = await prisma.$queryRaw<Array<{ id: number; name: string }>>(Prisma.sql`
      SELECT DISTINCT p.[id] AS id, p.[Product] AS name
      FROM dbo.UtilityStateProduct usp
      INNER JOIN dbo.tbl_Product p ON usp.[ProductId] = p.[id]
      WHERE usp.[UtilityId] = ${utilityId}
      ORDER BY p.[Product]
    `);
    const related = linked.length > 0;
    const candidates = related ? linked : await prisma.$queryRaw<Array<{ id: number; name: string }>>`
      SELECT [id] AS id, [Product] AS name FROM dbo.tbl_Product ORDER BY [Product]
    `;
    const products = candidates.flatMap((product) => {
      const table = invoiceTableForProduct(product.name);
      return table ? [{ id: product.id, name: product.name, table }] : [];
    });
    return res.json({ related, products });
  } catch (error) { return next(error); }
});

async function productWithTable(productId: number) {
  const rows = await prisma.$queryRaw<Array<{ id: number; name: string }>>(Prisma.sql`
    SELECT [id] AS id, [Product] AS name FROM dbo.tbl_Product WHERE [id] = ${productId}
  `);
  const product = rows[0];
  const table = product ? invoiceTableForProduct(product.name) : null;
  return product && table ? { ...product, table } : null;
}

async function utilityExists(utilityId: number) {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT [id] FROM dbo.tbl_Utility WHERE [id] = ${utilityId}`);
  return rows.length > 0;
}

// All columns of the product's invoice table and which of them are saved.
invoiceServiceColumnsRoutes.get("/columns", async (req, res, next) => {
  try {
    const { utilityId, productId } = selectionSchema.parse(req.query);
    const product = await productWithTable(productId);
    if (!product) return res.status(404).json({ error: "This product has no invoice table." });
    if (!(await utilityExists(utilityId))) return res.status(404).json({ error: "Utility not found." });
    await ensureInvoiceServiceColumnsTable();
    const [columns, saved] = await Promise.all([listInvoiceTableColumns(product.table), listSavedInvoiceColumns(utilityId, productId)]);
    return res.json({ table: product.table, productName: product.name, configured: saved.length > 0, columns, selected: saved });
  } catch (error) { return next(error); }
});

// Every saved selection, for the Utilities page.
invoiceServiceColumnsRoutes.get("/configured", async (_req, res, next) => {
  try {
    await ensureInvoiceServiceColumnsTable();
    const rows = await prisma.$queryRaw<Array<{ utilityId: number; productId: number; productName: string | null; columnName: string }>>`
      SELECT c.[UtilityId] AS utilityId, c.[ProductId] AS productId, p.[Product] AS productName, c.[ColumnName] AS columnName
      FROM dbo.invoiceServiceColumns c
      LEFT JOIN dbo.tbl_Product p ON p.[id] = c.[ProductId]
      ORDER BY c.[UtilityId], p.[Product], c.[ColumnOrder], c.[id]
    `;
    const groups = new Map<string, { utilityId: number; productId: number; productName: string; columns: string[] }>();
    for (const row of rows) {
      const key = `${row.utilityId}:${row.productId}`;
      const group = groups.get(key) ?? { utilityId: row.utilityId, productId: row.productId, productName: row.productName ?? "", columns: [] };
      group.columns.push(row.columnName);
      groups.set(key, group);
    }
    return res.json({ data: [...groups.values()] });
  } catch (error) { return next(error); }
});

// Saving replaces the whole list for the utility's product, keeping the order sent.
invoiceServiceColumnsRoutes.put("/", async (req, res, next) => {
  try {
    const input = saveSchema.parse(req.body);
    const product = await productWithTable(input.productId);
    if (!product) return res.status(404).json({ error: "This product has no invoice table." });
    if (!(await utilityExists(input.utilityId))) return res.status(404).json({ error: "Utility not found." });
    const actual = (await listInvoiceTableColumns(product.table)).map((column) => column.name);
    const { columns, unknown } = resolveColumnNames(input.columns, actual);
    if (unknown.length) return res.status(400).json({ error: `Not a column of ${product.table}: ${unknown.slice(0, 5).join(", ")}` });
    await ensureInvoiceServiceColumnsTable();
    const createdBy = req.user?.email ?? null;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`
        DELETE FROM dbo.invoiceServiceColumns WHERE [UtilityId] = ${input.utilityId} AND [ProductId] = ${input.productId}
      `);
      // Chunks keep each statement far below SQL Server's 2100 parameter limit.
      for (let start = 0; start < columns.length; start += 300) {
        const values = columns.slice(start, start + 300).map((name, index) =>
          Prisma.sql`(${input.utilityId}, ${input.productId}, ${name}, ${start + index + 1}, ${createdBy})`);
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO dbo.invoiceServiceColumns ([UtilityId], [ProductId], [ColumnName], [ColumnOrder], [CreatedBy])
          VALUES ${Prisma.join(values)}
        `);
      }
    });
    return res.json({ utilityId: input.utilityId, productId: input.productId, saved: columns.length, columns });
  } catch (error) { return next(error); }
});
