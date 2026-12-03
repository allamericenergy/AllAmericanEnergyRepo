import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { authorize } from "../middleware/authorize.js";
import { memberCompanyScope } from "../services/memberCompanyScope.js";
import { uploadUtilityBillFile } from "../services/sharepointFolders.js";
import { loadConfiguredInvoiceColumns } from "../services/invoiceServiceColumns.js";

export const utilityInvoicesRoutes = Router();

// Sewer bills share the water layout and solar bills the power layout.
const tableByBillType: Record<string, InvoiceTable> = {
  Power: "tbl_Power_UtilityInvoices",
  Solar: "tbl_Power_UtilityInvoices",
  Gas: "tbl_Gas_UtilityInvoices",
  Water: "tbl_Water_UtilityInvoices",
  Sewer: "tbl_Water_UtilityInvoices"
};
const INVOICE_TABLES = ["tbl_Power_UtilityInvoices", "tbl_Gas_UtilityInvoices", "tbl_Water_UtilityInvoices"] as const;
type InvoiceTable = (typeof INVOICE_TABLES)[number];

// Columns the server fills itself, never from extracted bill values.
const SERVER_COLUMNS = new Set(["invoiceid", "createdon", "extractionstatus", "extractionconfidence", "aiprocessedon"]);
const extractionStatusLabels: Record<string, string> = { complete: "Complete", needs_review: "Needs Review" };

interface ColumnInfo {
  name: string;
  dataType: string;
  maxLength: number | null;
  precision: number | null;
  scale: number | null;
}

const invoiceSchema = z.object({
  fileName: z.string().trim().min(1).max(500),
  billType: z.string().trim().min(1).max(50),
  bill: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  // Set after the user confirms inserting an invoice that matches an existing one.
  allowDuplicate: z.boolean().optional(),
  extraction: z.object({
    status: z.enum(["complete", "needs_review"]).optional(),
    confidence: z.number().min(0).max(100).nullable().optional(),
    processedOn: z.string().datetime({ offset: true }).optional()
  }).optional()
});

/** When the AI read the PDF; falls back to now if the time is missing or implausible. */
function aiProcessedOn(processedOn: string | undefined): Date {
  const now = Date.now();
  const time = processedOn ? Date.parse(processedOn) : NaN;
  const plausible = Number.isFinite(time) && time <= now + 5 * 60 * 1000 && time >= now - 7 * 24 * 60 * 60 * 1000;
  return new Date(plausible ? time : now);
}
const submitSchema = z.object({ invoices: z.array(invoiceSchema).min(1).max(200) });

// Column names match the extractor's camelCase keys once case and underscores
// are ignored (serviceRefPod ↔ Service_Ref_POD, kwhUsageOnPeak ↔ KWh_Usage_On_Peak).
const normalizeKey = (key: string) => key.replace(/_/g, "").toLowerCase();

let columnCache: Promise<Map<InvoiceTable, Map<string, ColumnInfo>>> | null = null;

function loadColumns() {
  columnCache ??= prisma.$queryRaw<Array<{ tableName: InvoiceTable; name: string; dataType: string; maxLength: number | null; precision: number | null; scale: number | null }>>`
      SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, DATA_TYPE AS dataType,
        CHARACTER_MAXIMUM_LENGTH AS maxLength, NUMERIC_PRECISION AS precision, NUMERIC_SCALE AS scale
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME IN (${Prisma.join([...INVOICE_TABLES])})
    `.then((rows) => {
      const tables = new Map<InvoiceTable, Map<string, ColumnInfo>>();
      for (const row of rows) {
        if (SERVER_COLUMNS.has(normalizeKey(row.name))) continue;
        const columns = tables.get(row.tableName) ?? new Map<string, ColumnInfo>();
        columns.set(normalizeKey(row.name), {
          name: row.name,
          dataType: row.dataType.toLowerCase(),
          maxLength: row.maxLength == null ? null : Number(row.maxLength),
          precision: row.precision == null ? null : Number(row.precision),
          scale: row.scale == null ? null : Number(row.scale)
        });
        tables.set(row.tableName, columns);
      }
      return tables;
    }).catch((error) => {
      columnCache = null;
      throw error;
    });
  return columnCache;
}

const quoteIdentifier = (name: string) => `[${name.replace(/]/g, "]]")}]`;

function parseDate(text: string): string | null {
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  let [year, month, day] = match ? [match[1], match[2], match[3]] : [];
  if (!match) {
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (match) [month, day, year] = [match[1], match[2], match[3]];
  }
  if (!year || !month || !day) return null;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}

function parseNumber(text: string): number | null {
  const negative = /^\(.*\)$/.test(text) || /\bCR\b|-$/i.test(text);
  const cleaned = text.replace(/[()$,\s]|CR$/gi, "").replace(/-$/, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return negative && value > 0 ? -value : value;
}

/** Converts one extracted value to the column's SQL type, or explains why it cannot. */
function coerce(column: ColumnInfo, raw: string): { value: unknown } | { error: string } {
  const text = raw.trim();
  switch (column.dataType) {
    case "date":
    case "datetime":
    case "datetime2": {
      const date = parseDate(text);
      return date ? { value: date } : { error: `"${text}" is not a valid date` };
    }
    case "decimal":
    case "numeric":
    case "money": {
      const number = parseNumber(text);
      if (number == null) return { error: `"${text}" is not a number` };
      const scale = column.scale ?? 2;
      const limit = 10 ** ((column.precision ?? 18) - scale);
      if (Math.abs(number) >= limit) return { error: `${text} is too large` };
      return { value: number.toFixed(scale) };
    }
    case "int":
    case "bigint":
    case "smallint": {
      const number = parseNumber(text);
      if (number == null || !Number.isInteger(number)) return { error: `"${text}" is not a whole number` };
      return { value: number };
    }
    case "bit": {
      if (/^(yes|y|true|1|enrolled|on)$/i.test(text)) return { value: true };
      if (/^(no|n|false|0|not enrolled|off)$/i.test(text)) return { value: false };
      return { error: `"${text}" is not Yes or No` };
    }
    default: {
      if (column.maxLength != null && column.maxLength > 0 && text.length > column.maxLength) {
        return { error: `value is longer than ${column.maxLength} characters` };
      }
      return { value: text };
    }
  }
}

type InvoiceResult =
  | { fileName: string; status: "inserted"; table: InvoiceTable; invoiceId: string; skippedFields: string[] }
  | { fileName: string; status: "duplicate"; table: InvoiceTable; invoiceId: string; matchCount: number; accountNumber: string; meter: string; serviceRefPod: string; statementDate: string; existingAccountNumber: string }
  | { fileName: string; status: "failed"; message: string; code?: "MISSING_STATEMENT_DATE" | "METER_NOT_FOUND" };

// Account numbers, Service Ref/POD and meter numbers keep only letters and
// digits. The meter list may still hold formatted values ("1234-567 89"), so
// its side of the comparison is cleaned the same way.
const IDENTIFIER_COLUMNS = ["Account_Number", "Service_Ref_POD", "Meter"];
const cleanIdentifier = (value: string) => value.replace(/[^A-Za-z0-9]/g, "");
const normalizeIdentifier = (value: string) => cleanIdentifier(value).toUpperCase();
const normalizedColumn = (column: string) =>
  Prisma.raw(`UPPER(REGEXP_REPLACE(ISNULL(m.${quoteIdentifier(column)}, ''), '[^A-Za-z0-9]', ''))`);

async function findListedMeter(accountNumber: string, serviceRefPod: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const account = normalizeIdentifier(accountNumber);
  if (!account) return { ok: false, message: "Not inserted: no account number was extracted, so the invoice cannot be matched to a meter." };
  const meters = await prisma.$queryRaw<Array<{ serviceRefPod: string | null }>>(Prisma.sql`
    SELECT m.[Service Ref/POD] AS serviceRefPod
    FROM dbo.tbl_MeterList m
    WHERE ${normalizedColumn("Account Number")} = ${account}
  `);
  if (!meters.length) {
    return { ok: false, message: `Not inserted: no meter with Account Number ${accountNumber} exists in the meter list.` };
  }
  const serviceRef = normalizeIdentifier(serviceRefPod);
  if (!serviceRef) return { ok: true };
  const meterServiceRefs = meters.map((meter) => normalizeIdentifier(meter.serviceRefPod ?? ""));
  if (meterServiceRefs.some((value) => value === serviceRef || value === "")) return { ok: true };
  const listed = [...new Set(meters.map((meter) => meter.serviceRefPod?.trim()).filter(Boolean))].join(", ");
  return { ok: false, message: `Not inserted: Service Ref/POD ${serviceRefPod} does not match the meter list for Account Number ${accountNumber} (listed: ${listed}).` };
}

/** Picks the invoice table for a meter's product name (Electric/Solar → Power, Natural Gas → Gas, Water/Sewer → Water). */
function tableForProduct(product: string | null): InvoiceTable | null {
  const name = (product ?? "").toLowerCase();
  if (/power|electric|solar/.test(name)) return "tbl_Power_UtilityInvoices";
  if (/gas/.test(name)) return "tbl_Gas_UtilityInvoices";
  if (/water|sewer/.test(name)) return "tbl_Water_UtilityInvoices";
  return null;
}

/** Makes raw SQL rows JSON-safe (BIGINT ids come back as bigint). */
const jsonRow = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "bigint" ? value.toString() : value]));

// Invoices for one meter, read from the invoice table that matches the meter's product.
utilityInvoicesRoutes.get("/by-meter/:meterId", authorize("report:read"), async (req, res, next) => {
  try {
    const meterId = z.coerce.number().int().positive().parse(req.params.meterId);
    const scope = await memberCompanyScope(req.user);
    const meters = await prisma.$queryRaw<Array<{ meter: string | null; companyId: number | null; product: string | null; utilityId: number | null; productId: number | null }>>(Prisma.sql`
      SELECT m.[Meter] AS meter, m.[CompanyID] AS companyId, p.[Product] AS product, m.[UtilityId] AS utilityId, m.[ProductId] AS productId
      FROM dbo.tbl_MeterList m
      LEFT JOIN dbo.tbl_Product p ON m.[ProductId] = p.[id]
      WHERE m.[id] = ${meterId}
    `);
    const meter = meters[0];
    if (!meter || (scope !== null && !scope.includes(Number(meter.companyId)))) {
      return res.status(404).json({ error: "Meter was not found" });
    }
    const table = tableForProduct(meter.product);
    const meterNumber = normalizeIdentifier(meter.meter ?? "");
    if (!table || !meterNumber) {
      return res.json({ table, product: meter.product, meter: meter.meter, total: 0, visibleColumns: null, data: [] });
    }
    const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT TOP (1000) m.*
      FROM ${Prisma.raw(`dbo.${quoteIdentifier(table)}`)} m
      WHERE ${normalizedColumn("Meter")} = ${meterNumber}
      ORDER BY m.[Statement_Date] DESC, m.[InvoiceID] DESC
    `);
    // Columns chosen for this utility's product in Organization → invoiceServiceColumns; null shows every column.
    const visibleColumns = await loadConfiguredInvoiceColumns(meter.utilityId, meter.productId);
    return res.json({ table, product: meter.product, meter: meter.meter, total: rows.length, visibleColumns, data: rows.map(jsonRow) });
  } catch (error) {
    return next(error);
  }
});

const searchSchema = z.object({
  type: z.enum(["Power", "Gas", "Water"]),
  accountNumber: z.string().trim().max(100).optional(),
  companyId: z.coerce.number().int().positive().optional()
});

// Invoice compare page: invoices of one type for an account number and/or a company's accounts.
// Members only ever see invoices whose account number is on a meter of a company in their scope.
utilityInvoicesRoutes.get("/search", authorize("report:read"), async (req, res, next) => {
  const parsed = searchSchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Choose an invoice type (Power, Gas or Water).", details: parsed.error.flatten() } });
  }
  try {
    const { type, companyId } = parsed.data;
    const account = normalizeIdentifier(parsed.data.accountNumber ?? "");
    if (!account && !companyId) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Enter an account number or choose a company." } });
    }
    const table = tableByBillType[type];
    const scope = await memberCompanyScope(req.user);
    if (companyId && scope !== null && !scope.includes(companyId)) {
      return res.status(404).json({ error: "Company was not found" });
    }

    let accounts: string[];
    if (scope === null && !companyId) {
      accounts = [account];
    } else {
      if (scope !== null && !scope.length) return res.json({ table, type, total: 0, accounts: [], data: [] });
      const conditions: Prisma.Sql[] = [Prisma.sql`m.[Account Number] IS NOT NULL`];
      if (companyId) conditions.push(Prisma.sql`m.[CompanyID] = ${companyId}`);
      if (scope !== null) conditions.push(Prisma.sql`m.[CompanyID] IN (${Prisma.join(scope)})`);
      if (account) conditions.push(Prisma.sql`${normalizedColumn("Account Number")} = ${account}`);
      const listed = await prisma.$queryRaw<Array<{ account: string }>>(Prisma.sql`
        SELECT DISTINCT TOP (2000) ${normalizedColumn("Account Number")} AS account
        FROM dbo.tbl_MeterList m
        WHERE ${Prisma.join(conditions, " AND ")}
      `);
      accounts = listed.map((row) => row.account).filter(Boolean);
    }
    if (!accounts.length) return res.json({ table, type, total: 0, accounts: [], data: [] });

    const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT TOP (500) m.*
      FROM ${Prisma.raw(`dbo.${quoteIdentifier(table)}`)} m
      WHERE ${normalizedColumn("Account_Number")} IN (${Prisma.join(accounts)})
      ORDER BY m.[Statement_Date] DESC, m.[InvoiceID] DESC
    `);
    const found = [...new Set(rows.map((row) => String(row.Account_Number ?? "").trim()).filter(Boolean))].sort();
    return res.json({ table, type, total: rows.length, accounts: found, data: rows.map(jsonRow) });
  } catch (error) {
    return next(error);
  }
});

utilityInvoicesRoutes.post("/", authorize("company:create"), async (req, res, next) => {
  const parsed = submitSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Send one or more extracted invoices.", details: parsed.error.flatten() } });
  }
  try {
    const tables = await loadColumns();
    const results: InvoiceResult[] = [];
    for (const invoice of parsed.data.invoices) {
      const table = tableByBillType[invoice.billType];
      const columns = table ? tables.get(table) : undefined;
      if (!table || !columns) {
        results.push({ fileName: invoice.fileName, status: "failed", message: `Bill type "${invoice.billType}" has no invoice table; only Power, Gas and Water bills can be saved.` });
        continue;
      }

      const values = new Map<string, unknown>();
      const skippedFields: string[] = [];
      for (const [key, raw] of Object.entries(invoice.bill)) {
        const column = columns.get(normalizeKey(key));
        if (!column || raw == null) continue;
        // Clean identifiers before the length check so formatting never makes them "too long".
        const text = IDENTIFIER_COLUMNS.includes(column.name) ? cleanIdentifier(String(raw)) : String(raw);
        if (text.trim() === "") continue;
        const converted = coerce(column, text);
        if ("error" in converted) skippedFields.push(`${column.name}: ${converted.error}`);
        else values.set(column.name, converted.value);
      }
      // Utility_Account_Name holds the customer's name and Vendor the utility
      // company. Gas bills have no customerName field, so they keep the
      // extracted utilityAccountName.
      const mapField = (columnKey: string, raw: unknown) => {
        const column = columns.get(columnKey);
        const text = String(raw ?? "").trim();
        if (!column || !text) return;
        const converted = coerce(column, text);
        if ("error" in converted) skippedFields.push(`${column.name}: ${converted.error}`);
        else values.set(column.name, converted.value);
      };
      mapField("utilityaccountname", invoice.bill.customerName);
      mapField("vendor", invoice.bill.utility);

      const documentTitle = columns.get("documenttitle");
      if (documentTitle && !values.has(documentTitle.name)) values.set(documentTitle.name, invoice.fileName.slice(0, documentTitle.maxLength ?? 500));

      const accountNumber = String(values.get("Account_Number") ?? "");
      const meter = String(values.get("Meter") ?? "");
      const serviceRefPod = String(values.get("Service_Ref_POD") ?? "");
      const statementDate = (values.get("Statement_Date") as string | undefined) ?? null;
      if (!accountNumber && !meter) {
        results.push({ fileName: invoice.fileName, status: "failed", message: "No account number or meter was extracted, so the invoice cannot be matched to a customer." });
        continue;
      }

      // The statement date identifies the invoice, so one without it is not stored.
      if (!statementDate) {
        const unreadable = skippedFields.find((field) => field.startsWith("Statement_Date:"));
        results.push({
          fileName: invoice.fileName, status: "failed", code: "MISSING_STATEMENT_DATE",
          message: unreadable
            ? `Not inserted: the statement date could not be read (${unreadable.replace(/^Statement_Date: /, "")}).`
            : "Not inserted: no statement date was extracted from this bill."
        });
        continue;
      }

      // The invoice must belong to a meter in the meter list: same Account Number,
      // and the same Service Ref/POD whenever both the bill and the meter have one.
      const meterCheck = await findListedMeter(accountNumber, serviceRefPod);
      if (!meterCheck.ok) {
        results.push({ fileName: invoice.fileName, status: "failed", code: "METER_NOT_FOUND", message: meterCheck.message });
        continue;
      }

      // An invoice in the same table with the same Account Number, Service Ref/POD,
      // Meter and Statement Date is a duplicate; it is only inserted after the user
      // confirms. Identifiers are compared without formatting (older rows may still
      // hold "1234-567 89"), and an empty value only matches an empty value.
      if (!invoice.allowDuplicate) {
        const existing = await prisma.$queryRaw<Array<{ invoiceId: bigint; matchCount: number; accountNumber: string | null }>>(Prisma.sql`
          SELECT TOP 1 m.[InvoiceID] AS invoiceId, COUNT(*) OVER () AS matchCount, m.[Account_Number] AS accountNumber
          FROM ${Prisma.raw(`dbo.${quoteIdentifier(table)}`)} m
          WHERE m.[Statement_Date] = ${statementDate}
            AND ${normalizedColumn("Account_Number")} = ${normalizeIdentifier(accountNumber)}
            AND ${normalizedColumn("Service_Ref_POD")} = ${normalizeIdentifier(serviceRefPod)}
            AND ${normalizedColumn("Meter")} = ${normalizeIdentifier(meter)}
          ORDER BY m.[InvoiceID] DESC
        `);
        if (existing.length) {
          results.push({
            fileName: invoice.fileName, status: "duplicate", table, invoiceId: String(existing[0].invoiceId),
            matchCount: Number(existing[0].matchCount), accountNumber, meter, serviceRefPod, statementDate,
            existingAccountNumber: existing[0].accountNumber?.trim() ?? ""
          });
          continue;
        }
      }

      values.set("ExtractionStatus", invoice.extraction?.status ? extractionStatusLabels[invoice.extraction.status] : null);
      values.set("ExtractionConfidence", invoice.extraction?.confidence == null ? null : invoice.extraction.confidence.toFixed(2));
      values.set("AIProcessedOn", aiProcessedOn(invoice.extraction?.processedOn));

      const names = [...values.keys()];
      const inserted = await prisma.$queryRaw<Array<{ invoiceId: bigint }>>(Prisma.sql`
        INSERT INTO ${Prisma.raw(`dbo.${quoteIdentifier(table)}`)} (${Prisma.raw(names.map(quoteIdentifier).join(", "))})
        OUTPUT INSERTED.[InvoiceID] AS invoiceId
        VALUES (${Prisma.join(names.map((name) => values.get(name)))})
      `);
      results.push({ fileName: invoice.fileName, status: "inserted", table, invoiceId: String(inserted[0].invoiceId), skippedFields });
    }
    return res.status(201).json({ data: results });
  } catch (error) {
    return next(error);
  }
});

/** UtilityBills subfolder for a product (Electric → Power, Natural Gas → Gas); matches the meter view's File link. */
function utilityBillsFolderForProduct(product: string | null | undefined) {
  const name = (product ?? "").toLowerCase();
  if (/solar/.test(name)) return "Solar";
  if (/power|electric/.test(name)) return "Power";
  if (/gas/.test(name)) return "Gas";
  if (/sewer/.test(name)) return "Sewer";
  if (/water/.test(name)) return "Water";
  return "";
}
const folderByTable: Record<InvoiceTable, string> = {
  tbl_Power_UtilityInvoices: "Power",
  tbl_Gas_UtilityInvoices: "Gas",
  tbl_Water_UtilityInvoices: "Water"
};

const billFileSchema = z.object({
  table: z.enum(INVOICE_TABLES),
  invoiceId: z.string().trim().regex(/^\d+$/),
  file: z.object({
    name: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(200).optional(),
    contentBase64: z.string().min(1)
  })
});

// After an invoice is inserted, its PDF goes to the SharePoint folder
// UtilityBills/<product> of the company whose meter the invoice matched. The
// file is named after the invoice's Document_Title so the meter view's File
// link finds it.
utilityInvoicesRoutes.post("/bill-file", authorize("company:create"), async (req, res, next) => {
  const parsed = billFileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Send the inserted invoice and its PDF.", details: parsed.error.flatten() } });
  }
  try {
    const { table, invoiceId, file } = parsed.data;
    if (!file.name.toLowerCase().endsWith(".pdf") || (file.contentType && file.contentType !== "application/pdf")) {
      return res.status(415).json({ error: "Only PDF bill files are accepted." });
    }
    const buffer = Buffer.from(file.contentBase64, "base64");
    if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) return res.status(415).json({ error: "The selected file is not a valid PDF." });
    if (buffer.length > 15 * 1024 * 1024) return res.status(413).json({ error: "Bill file must be 15 MB or smaller." });

    const columns = (await loadColumns()).get(table);
    const titleColumn = columns?.get("documenttitle")?.name;
    const invoices = await prisma.$queryRaw<Array<{ accountNumber: string | null; serviceRefPod: string | null; documentTitle: string | null }>>(Prisma.sql`
      SELECT m.[Account_Number] AS accountNumber, m.[Service_Ref_POD] AS serviceRefPod,
        ${titleColumn ? Prisma.raw(`m.${quoteIdentifier(titleColumn)}`) : Prisma.sql`NULL`} AS documentTitle
      FROM ${Prisma.raw(`dbo.${quoteIdentifier(table)}`)} m
      WHERE m.[InvoiceID] = ${BigInt(invoiceId)}
    `);
    const invoice = invoices[0];
    if (!invoice) return res.status(404).json({ error: "Invoice was not found." });

    // Same match as the insert: Account Number, and Service Ref/POD when both sides have one.
    const account = normalizeIdentifier(invoice.accountNumber ?? "");
    const serviceRef = normalizeIdentifier(invoice.serviceRefPod ?? "");
    const meters = account ? await prisma.$queryRaw<Array<{ companyId: number | null; product: string | null; serviceRefPod: string | null }>>(Prisma.sql`
      SELECT m.[CompanyID] AS companyId, p.[Product] AS product, m.[Service Ref/POD] AS serviceRefPod
      FROM dbo.tbl_MeterList m
      LEFT JOIN dbo.tbl_Product p ON m.[ProductId] = p.[id]
      WHERE ${normalizedColumn("Account Number")} = ${account} AND m.[CompanyID] IS NOT NULL
    `) : [];
    const meter = meters.find((row) => serviceRef && normalizeIdentifier(row.serviceRefPod ?? "") === serviceRef)
      ?? meters.find((row) => !serviceRef || !normalizeIdentifier(row.serviceRefPod ?? ""))
      ?? meters[0];
    if (!meter?.companyId) return res.status(404).json({ error: "No company meter matches this invoice's account number." });
    const scope = await memberCompanyScope(req.user);
    if (scope !== null && !scope.includes(Number(meter.companyId))) return res.status(404).json({ error: "Company was not found." });

    const companies = await prisma.$queryRaw<Array<{ companyFolderId: string | null; utilityBillsFolderId: string | null }>>(Prisma.sql`
      SELECT [CompanyFolderID] AS companyFolderId, [UtilityBillsFolderID] AS utilityBillsFolderId
      FROM dbo.tblCompany WHERE [id] = ${meter.companyId}
    `);
    const company = companies[0];
    if (!company) return res.status(404).json({ error: "Company was not found." });
    if (!company.companyFolderId?.trim() && !company.utilityBillsFolderId?.trim()) {
      return res.status(409).json({ error: "This company does not have a SharePoint folder." });
    }

    const productFolder = utilityBillsFolderForProduct(meter.product) || folderByTable[table];
    const title = invoice.documentTitle?.trim() || file.name;
    const uploaded = await uploadUtilityBillFile(company, productFolder, {
      name: /\.pdf$/i.test(title) ? title : `${title}.pdf`,
      contentType: "application/pdf",
      contentBase64: file.contentBase64
    });
    return res.status(201).json({ data: { companyId: meter.companyId, folder: uploaded.folder, name: uploaded.name, webUrl: uploaded.webUrl } });
  } catch (error) {
    return next(error);
  }
});
