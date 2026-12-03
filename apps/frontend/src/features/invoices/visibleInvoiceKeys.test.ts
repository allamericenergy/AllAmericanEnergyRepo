import { describe, expect, it } from "vitest";
import { visibleInvoiceKeys } from "./invoiceFields";

const keys = ["InvoiceID", "Account_Number", "Statement_Date", "Total_Invoice_Cost", "Meter"];

describe("visibleInvoiceKeys", () => {
  it("hides the default columns when nothing is saved", () => {
    expect(visibleInvoiceKeys(keys, null)).toEqual(["Statement_Date", "Total_Invoice_Cost"]);
    expect(visibleInvoiceKeys(keys, [])).toEqual(["Statement_Date", "Total_Invoice_Cost"]);
  });
  it("shows exactly the saved columns in the saved order, even default-hidden ones", () => {
    expect(visibleInvoiceKeys(keys, ["total invoice cost".replace(/ /g, "_"), "Account_Number", "statement_date"]))
      .toEqual(["Total_Invoice_Cost", "Account_Number", "Statement_Date"]);
  });
  it("ignores saved names the rows do not have, and falls back when none match", () => {
    expect(visibleInvoiceKeys(keys, ["Statement_Date", "Gone"])).toEqual(["Statement_Date"]);
    expect(visibleInvoiceKeys(keys, ["Gone"])).toEqual(["Statement_Date", "Total_Invoice_Cost"]);
  });
});
