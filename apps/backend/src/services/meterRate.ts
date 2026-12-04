import { prisma } from "../db/prisma.js";

export interface MeterRateRow { utility: string | null; meter: string | null; rate: string | null }

/** Rates set on meters with this account number (punctuation ignored): tbl_MeterList.Rate holds a tbl_Rate id. */
export async function lookupMeterRates(accountNumber: string): Promise<MeterRateRow[]> {
  const account = accountNumber.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!account) return [];
  return prisma.$queryRaw<MeterRateRow[]>`
    SELECT u.[Utility] AS utility, m.[Meter] AS meter, r.[rate] AS rate
    FROM dbo.tbl_MeterList m
    JOIN dbo.tbl_Rate r ON r.[id] = TRY_CAST(m.[Rate] AS INT)
    LEFT JOIN dbo.tbl_Utility u ON u.[id] = m.[UtilityId]
    WHERE UPPER(REGEXP_REPLACE(ISNULL(m.[Account Number], ''), '[^A-Za-z0-9]', '')) = ${account}
  `;
}
