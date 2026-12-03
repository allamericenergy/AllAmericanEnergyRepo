import { describe, expect, it } from "vitest";
import { invoiceTableForProduct, resolveColumnNames } from "./invoiceServiceColumns.js";

describe("invoiceTableForProduct", () => {
  it("maps product names to invoice tables", () => {
    expect(invoiceTableForProduct("Electric")).toBe("tbl_Power_UtilityInvoices");
    expect(invoiceTableForProduct("Solar")).toBe("tbl_Power_UtilityInvoices");
    expect(invoiceTableForProduct("Natural Gas")).toBe("tbl_Gas_UtilityInvoices");
    expect(invoiceTableForProduct("Sewer")).toBe("tbl_Water_UtilityInvoices");
    expect(invoiceTableForProduct("Broadband")).toBeNull();
    expect(invoiceTableForProduct(null)).toBeNull();
  });
});

describe("resolveColumnNames", () => {
  const actual = ["InvoiceID", "Statement_Date", "Total_Invoice_Cost"];
  it("matches ignoring case, keeps the requested order and drops repeats", () => {
    expect(resolveColumnNames(["total_invoice_cost", "STATEMENT_DATE", "Statement_Date"], actual))
      .toEqual({ columns: ["Total_Invoice_Cost", "Statement_Date"], unknown: [] });
  });
  it("reports names that are not columns", () => {
    expect(resolveColumnNames(["Statement_Date", "Nope"], actual)).toEqual({ columns: ["Statement_Date"], unknown: ["Nope"] });
  });
});
