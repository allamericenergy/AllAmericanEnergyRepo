import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { authorize } from "../middleware/authorize.js";
export const masterAccountNumberRoutes = Router();
masterAccountNumberRoutes.use(authorize("org:administer"));
const settingSchema = z.object({
    utilityId: z.number().int().positive(),
    accountNumber: z.boolean(),
    serviceRefPodId: z.boolean(),
    masterAccountNumber: z.enum(["Account Number", "Service Ref/POD ID", "BOTH"])
});
const bulkSettingSchema = z.object({ rows: z.array(settingSchema).min(1).max(500) }).superRefine((input, context) => {
    const seen = new Set();
    input.rows.forEach((row, index) => {
        if (seen.has(row.utilityId))
            context.addIssue({ code: "custom", path: ["rows", index, "utilityId"], message: "Utility IDs must be unique." });
        seen.add(row.utilityId);
    });
});
masterAccountNumberRoutes.get("/", async (_req, res, next) => {
    try {
        const data = await prisma.$queryRaw `
      SELECT m.[id], m.[UtilityId] AS utilityId, u.[Utility] AS utilityName,
        m.[AccountNumber] AS accountNumber, m.[ServiceRefPodId] AS serviceRefPodId,
        m.[MasterAccountNumber] AS masterAccountNumber
      FROM dbo.tblMasterAccountNumber m
      INNER JOIN dbo.tbl_Utility u ON u.[id] = m.[UtilityId]
      ORDER BY u.[Utility], m.[id]
    `;
        return res.json({ data });
    }
    catch (error) {
        return next(error);
    }
});
masterAccountNumberRoutes.put("/", async (req, res, next) => {
    try {
        const input = settingSchema.parse(req.body);
        const utilities = await prisma.$queryRaw `
      SELECT [id] FROM dbo.tbl_Utility WHERE [id] = ${input.utilityId}
    `;
        if (!utilities.length)
            return res.status(404).json({ error: "Utility not found." });
        await prisma.$executeRaw `
      MERGE dbo.tblMasterAccountNumber WITH (HOLDLOCK) AS target
      USING (SELECT ${input.utilityId} AS UtilityId) AS source
      ON target.[UtilityId] = source.UtilityId
      WHEN MATCHED THEN UPDATE SET
        [AccountNumber] = ${input.accountNumber}, [ServiceRefPodId] = ${input.serviceRefPodId},
        [MasterAccountNumber] = ${input.masterAccountNumber}
      WHEN NOT MATCHED THEN INSERT ([UtilityId], [AccountNumber], [ServiceRefPodId], [MasterAccountNumber])
        VALUES (${input.utilityId}, ${input.accountNumber}, ${input.serviceRefPodId}, ${input.masterAccountNumber});
    `;
        return res.json({ ok: true });
    }
    catch (error) {
        return next(error);
    }
});
masterAccountNumberRoutes.post("/bulk", async (req, res, next) => {
    try {
        const input = bulkSettingSchema.parse(req.body);
        const result = await prisma.$transaction(async (tx) => {
            const utilityIds = input.rows.map((row) => row.utilityId);
            const utilities = await tx.$queryRaw `
        SELECT [id] FROM dbo.tbl_Utility WHERE [id] IN (${Prisma.join(utilityIds)})
      `;
            const found = new Set(utilities.map((utility) => Number(utility.id)));
            const missing = utilityIds.filter((id) => !found.has(id));
            if (missing.length)
                return { missing };
            for (const row of input.rows) {
                await tx.$executeRaw `
          MERGE dbo.tblMasterAccountNumber WITH (HOLDLOCK) AS target
          USING (SELECT ${row.utilityId} AS UtilityId) AS source
          ON target.[UtilityId] = source.UtilityId
          WHEN MATCHED THEN UPDATE SET
            [AccountNumber] = ${row.accountNumber}, [ServiceRefPodId] = ${row.serviceRefPodId},
            [MasterAccountNumber] = ${row.masterAccountNumber}
          WHEN NOT MATCHED THEN INSERT ([UtilityId], [AccountNumber], [ServiceRefPodId], [MasterAccountNumber])
            VALUES (${row.utilityId}, ${row.accountNumber}, ${row.serviceRefPodId}, ${row.masterAccountNumber});
        `;
            }
            return { missing: [], uploaded: input.rows.length };
        });
        if (result.missing.length)
            return res.status(404).json({ error: `Utilities not found: ${result.missing.join(", ")}.` });
        return res.json({ uploaded: result.uploaded });
    }
    catch (error) {
        return next(error);
    }
});
masterAccountNumberRoutes.delete("/:id", async (req, res, next) => {
    try {
        const id = z.coerce.number().int().positive().parse(req.params.id);
        const deleted = await prisma.$executeRaw `
      DELETE FROM dbo.tblMasterAccountNumber WHERE [id] = ${id}
    `;
        if (!deleted)
            return res.status(404).json({ error: "MasterAccount Number setting not found." });
        return res.json({ deleted: 1 });
    }
    catch (error) {
        return next(error);
    }
});
