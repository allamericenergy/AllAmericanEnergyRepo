import { describe, expect, it } from "vitest";
import { foldMiscellaneousCharges, visibleInvoiceKeys } from "./invoiceFields";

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
  it("never shows Miscellaneous Charges as a column", () => {
    const all = ["Statement_Date", "Total_New_Charges", "MiscellaneousCharges", "Total_Invoice_Cost"];
    expect(visibleInvoiceKeys(all, null)).toEqual(["Statement_Date", "Total_New_Charges", "Total_Invoice_Cost"]);
    expect(visibleInvoiceKeys(all, ["Total_New_Charges", "MiscellaneousCharges"])).toEqual(["Total_New_Charges"]);
  });
  it("folds Miscellaneous Charges into Total New Charges", () => {
    const rows = [
      { id: "1", Total_New_Charges: "85.40", MiscellaneousCharges: "4.60", Balance_Forward: "10.00" },
      { id: "2", Total_New_Charges: "90.00", MiscellaneousCharges: null },
      { id: "3", Total_New_Charges: "50.00" },
      { id: "4", Total_New_Charges: "120.00", MiscellaneousCharges: "-5.25" }
    ];
    expect(foldMiscellaneousCharges(rows)).toEqual([
      { id: "1", Total_New_Charges: "90.00", Balance_Forward: "10.00" },
      { id: "2", Total_New_Charges: "90.00" },
      { id: "3", Total_New_Charges: "50.00" },
      { id: "4", Total_New_Charges: "114.75" }
    ]);
  });
});
