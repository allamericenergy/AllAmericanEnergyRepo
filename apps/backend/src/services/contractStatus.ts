import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export const CONTRACT_STATUSES = ["Active", "Inactive", "Drop Requested"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

let dropColumn: Promise<boolean> | null = null;

/** Adds tbl_Contract.DropRequested on first use. False when the column cannot be created (the status then stays Active/Inactive). */
export function ensureDropRequestedColumn(): Promise<boolean> {
  dropColumn ??= prisma.$executeRawUnsafe(`
    IF COL_LENGTH('dbo.tbl_Contract', 'DropRequested') IS NULL
      ALTER TABLE dbo.tbl_Contract ADD [DropRequested] BIT NOT NULL CONSTRAINT DF_tbl_Contract_DropRequested DEFAULT 0
  `).then(() => true, (error) => {
    console.error("Unable to add tbl_Contract.DropRequested", error);
    dropColumn = null;
    return false;
  });
  return dropColumn;
}

/** A contract whose end date has passed is Inactive, whatever its stored flag says. */
export const ENDED_SQL = "(c.[End Date] IS NOT NULL AND c.[End Date] < CAST(GETDATE() AS date))";

/** SQL fragments (alias `c` = tbl_Contract) for the effective isActive / dropRequested / status columns. */
export async function contractStatusSql() {
  const hasDrop = await ensureDropRequestedColumn();
  const drop = hasDrop ? `CASE WHEN c.[DropRequested] = 1 AND NOT ${ENDED_SQL} THEN 1 ELSE 0 END` : "0";
  return {
    isActive: Prisma.raw(`CAST(CASE WHEN c.[isActive] = 1 AND NOT ${ENDED_SQL} THEN 1 ELSE 0 END AS BIT)`),
    dropRequested: Prisma.raw(`CAST(${drop} AS BIT)`),
    status: Prisma.raw(`CASE WHEN ${ENDED_SQL} OR c.[isActive] = 0 OR c.[isActive] IS NULL THEN 'Inactive' WHEN (${drop}) = 1 THEN 'Drop Requested' ELSE 'Active' END`),
    hasDrop
  };
}

export function statusFlags(status: ContractStatus) {
  return { isActive: status !== "Inactive", dropRequested: status === "Drop Requested" };
}

/** Stores the Drop Requested flag for the contracts (no-op when the column is unavailable). */
export async function setDropRequested(ids: number[], dropRequested: boolean) {
  if (!ids.length || !(await ensureDropRequestedColumn())) return;
  await prisma.$executeRaw(Prisma.sql`UPDATE dbo.tbl_Contract SET [DropRequested] = ${dropRequested} WHERE [id] IN (${Prisma.join(ids)})`);
}
