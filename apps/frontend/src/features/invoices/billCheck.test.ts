import { describe, expect, it } from "vitest";
import { billCheck } from "./invoiceFields";

describe("billCheck", () => {
  it("adds Miscellaneous Charges when it is not empty", () => {
    expect(billCheck("85.40", "10.00", "100.00", "4.60")).toEqual({ text: "100.00", invoiceText: "100.00", matches: true });
    expect(billCheck("85.40", "10.00", "100.00", "3.00")?.matches).toBe(false);
  });
  it("ignores an empty or missing Miscellaneous Charges", () => {
    expect(billCheck("90.00", "10.00", "100.00", null)?.matches).toBe(true);
    expect(billCheck("90.00", "10.00", "100.00", "")?.matches).toBe(true);
    expect(billCheck("90.00", "10.00", "100.00")?.matches).toBe(true);
  });
  it("handles a credit", () => {
    expect(billCheck("120.00", "0", "114.75", "-5.25")?.matches).toBe(true);
  });
});
