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

  it("shows each meter's own values and drops readings it does not have", () => {
    const withValues = {
      bill: { accountNumber: "A1", meter: "111", serviceRefPod: "P1", totalInvoiceCost: "250.00", totalUsage: "900", readType: "Actual", temperature: "40" },
      fields: [
        { key: "totalUsage", value: "900", page: 1, confidence: "high" as const },
        { key: "readType", value: "Actual", page: 1, confidence: "high" as const },
        { key: "totalInvoiceCost", value: "250.00", page: 1, confidence: "high" as const }
      ],
      meters: [
        { meter: "111", serviceRefPod: "P1" },
        { meter: "222", serviceRefPod: "P2", values: { totalUsage: "1250", peakDemand: "30" } }
      ]
    };
    const [first, second] = splitBillByMeter(withValues);
    expect(first.bill).toEqual(withValues.bill);
    expect(second.bill).toEqual({
      accountNumber: "A1", meter: "222", serviceRefPod: "P2", totalInvoiceCost: "250.00", temperature: "40", totalUsage: "1250", peakDemand: "30"
    });
    expect(second.bill.readType).toBeUndefined();
    expect(second.fields?.filter((field) => field.key === "totalUsage")).toEqual([{ key: "totalUsage", value: "1250", page: null, confidence: "medium" }]);
  });

  it("puts a fire line on its own row with its size and charge", () => {
    const rows = splitBillByMeter({
      bill: { accountNumber: "A1", meter: "2021700139", rate: '2"', fireService: "120.00", totalInvoiceCost: "500.00" },
      meters: [
        { meter: "2021700139", serviceRefPod: "", values: { rate: '2"' } },
        { meter: "", serviceRefPod: "", values: { rate: '6"', fireService: "120.00" } }
      ]
    });
    expect(rows[0].bill).toEqual({ accountNumber: "A1", meter: "2021700139", rate: '2"', totalInvoiceCost: "500.00" });
    expect(rows[1].bill).toEqual({ accountNumber: "A1", rate: '6"', fireService: "120.00", totalInvoiceCost: "500.00" });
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
