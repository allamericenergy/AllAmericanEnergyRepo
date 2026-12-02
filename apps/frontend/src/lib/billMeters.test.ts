import { describe, expect, it } from "vitest";
import { meterOfLabel, splitBillByMeter } from "./billMeters";

describe("splitBillByMeter", () => {
  const result = {
    bill: { accountNumber: "A1", meter: "111", serviceRefPod: "P1", totalInvoiceCost: "250.00" },
    fields: [
      { key: "meter", value: "111", page: 1, confidence: "high" as const },
      { key: "serviceRefPod", value: "P1", page: 1, confidence: "high" as const },
      { key: "totalInvoiceCost", value: "250.00", page: 1, confidence: "high" as const }
    ],
    meters: [{ meter: "111", serviceRefPod: "P1" }, { meter: "222", serviceRefPod: "" }]
  };

  it("returns one row per meter with all bill amounts copied", () => {
    const rows = splitBillByMeter(result);
    expect(rows).toHaveLength(2);
    expect(rows[0].bill).toEqual(result.bill);
    expect(rows[1].bill).toEqual({ accountNumber: "A1", meter: "222", totalInvoiceCost: "250.00" });
    expect(rows[1].fields?.map((field) => [field.key, field.value])).toEqual([["meter", "222"], ["totalInvoiceCost", "250.00"]]);
    expect(result.bill.meter).toBe("111");
  });

  it("leaves a single-meter bill unchanged", () => {
    const single = { ...result, meters: [{ meter: "111", serviceRefPod: "P1" }] };
    expect(splitBillByMeter(single)).toEqual([single]);
    expect(splitBillByMeter({ bill: {} })).toHaveLength(1);
  });

  it("labels split rows", () => {
    expect(meterOfLabel(1, 3)).toBe("Meter 2 of 3");
    expect(meterOfLabel(0, 1)).toBe("");
  });
});
