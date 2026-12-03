import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export const INVOICE_TABLES = ["tbl_Power_UtilityInvoices", "tbl_Gas_UtilityInvoices", "tbl_Water_UtilityInvoices"] as const;
export type InvoiceTableName = (typeof INVOICE_TABLES)[number];

/** Invoice table for a product name (Electric/Solar → Power, Natural Gas → Gas, Water/Sewer → Water). */
export function invoiceTableForProduct(product: string | null | undefined): InvoiceTableName | null {
  const name = (product ?? "").toLowerCase();
  if (/power|electric|solar/.test(name)) return "tbl_Power_UtilityInvoices";
  if (/gas/.test(name)) return "tbl_Gas_UtilityInvoices";
  if (/water|sewer/.test(name)) return "tbl_Water_UtilityInvoices";
  return null;
}

// Same as prisma/sqlserver-invoice-service-columns.sql.
const CREATE_TABLE_SQL = `
IF OBJECT_ID('dbo.invoiceServiceColumns', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.invoiceServiceColumns (
    [id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    [UtilityId] INT NOT NULL,
    [ProductId] INT NOT NULL,
    [ColumnName] NVARCHAR(255) NOT NULL,
    [ColumnOrder] INT NOT NULL,
    [CreatedBy] NVARCHAR(255) NULL,
    [CreatedOn] DATETIME2 NOT NULL CONSTRAINT [DF_invoiceServiceColumns_CreatedOn] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [FK_invoiceServiceColumns_Utility] FOREIGN KEY ([UtilityId]) REFERENCES dbo.tbl_Utility ([id]),
    CONSTRAINT [FK_invoiceServiceColumns_Product] FOREIGN KEY ([ProductId]) REFERENCES dbo.tbl_Product ([id]),
    CONSTRAINT [UQ_invoiceServiceColumns_Utility_Product_Column] UNIQUE ([UtilityId], [ProductId], [ColumnName])
  );
  CREATE INDEX [IX_invoiceServiceColumns_Utility_Product_Order] ON dbo.invoiceServiceColumns ([UtilityId], [ProductId], [ColumnOrder]);
END;`;

let tableReady: Promise<void> | null = null;

/** Creates dbo.invoiceServiceColumns when it does not exist yet (once per process). */
export function ensureInvoiceServiceColumnsTable() {
  tableReady ??= prisma.$executeRawUnsafe(CREATE_TABLE_SQL).then(() => undefined).catch((error) => {
    tableReady = null;
    throw error;
  });
  return tableReady;
}

export interface InvoiceColumnInfo { name: string; dataType: string }

/** Every column of an invoice table, in table order. */
export async function listInvoiceTableColumns(table: InvoiceTableName): Promise<InvoiceColumnInfo[]> {
  return prisma.$queryRaw<InvoiceColumnInfo[]>(Prisma.sql`
    SELECT COLUMN_NAME AS name, DATA_TYPE AS dataType
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = ${table}
    ORDER BY ORDINAL_POSITION
  `);
}

/** Saved column names for a utility's product in display order; empty when none were saved. */
export async function listSavedInvoiceColumns(utilityId: number, productId: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ columnName: string }>>(Prisma.sql`
    SELECT [ColumnName] AS columnName FROM dbo.invoiceServiceColumns
    WHERE [UtilityId] = ${utilityId} AND [ProductId] = ${productId}
    ORDER BY [ColumnOrder], [id]
  `);
  return rows.map((row) => row.columnName);
}

/**
 * Columns the meter view shows for a meter's utility and product, or null to
 * show every column. Never throws: a missing table must not break the meter view.
 */
export async function loadConfiguredInvoiceColumns(utilityId: number | null, productId: number | null): Promise<string[] | null> {
  if (utilityId == null || productId == null) return null;
  try {
    await ensureInvoiceServiceColumnsTable();
    const saved = await listSavedInvoiceColumns(utilityId, productId);
    return saved.length ? saved : null;
  } catch (error) {
    console.error("Unable to load invoice service columns:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Matches requested names to the table's real column names ignoring case, in
 * request order and without repeats. Names that are not columns come back in `unknown`.
 */
export function resolveColumnNames(requested: string[], actual: string[]): { columns: string[]; unknown: string[] } {
  const byLowerCase = new Map(actual.map((name) => [name.toLowerCase(), name]));
  const columns: string[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const raw of requested) {
    const match = byLowerCase.get(raw.trim().toLowerCase());
    if (!match) { unknown.push(raw); continue; }
    if (seen.has(match)) continue;
    seen.add(match);
    columns.push(match);
  }
  return { columns, unknown };
}
