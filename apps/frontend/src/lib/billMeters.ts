export interface BillMeter { meter: string; serviceRefPod: string }

interface SplittableResult {
  bill: Record<string, string>;
  fields?: Array<{ key: string; value: string; page: number | null; confidence: "high" | "medium" | "low" }>;
  meters?: BillMeter[];
}

/**
 * One extraction result per meter on the bill. Each copy keeps every bill
 * amount and detail, with that meter's Meter and Service Ref/POD, so it is
 * saved as its own invoice row. A bill with one meter (or none listed) is
 * returned unchanged as the only entry.
 */
export function splitBillByMeter<T extends SplittableResult>(result: T): T[] {
  const meters = result.meters ?? [];
  if (meters.length <= 1) return [result];
  return meters.map((item) => {
    const bill = { ...result.bill };
    for (const key of ["meter", "serviceRefPod"] as const) {
      if (item[key]) bill[key] = item[key];
      else delete bill[key];
    }
    const fields = result.fields
      ?.filter((field) => (field.key !== "meter" && field.key !== "serviceRefPod") || item[field.key as keyof BillMeter])
      .map((field) => field.key === "meter" || field.key === "serviceRefPod" ? { ...field, value: item[field.key] } : field);
    // Copies after the first get meter/serviceRefPod entries when the primary field list lacked them.
    if (fields) {
      for (const key of ["meter", "serviceRefPod"] as const) {
        if (item[key] && !fields.some((field) => field.key === key)) fields.push({ key, value: item[key], page: null, confidence: "medium" });
      }
    }
    return { ...result, bill, ...(fields ? { fields } : {}), meters: [item] };
  });
}

/** "Meter 2 of 3" label for a split row, or "" for a single-meter bill. */
export const meterOfLabel = (index: number, count: number) => count > 1 ? `Meter ${index + 1} of ${count}` : "";
