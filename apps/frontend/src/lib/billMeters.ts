export interface BillMeter {
  meter: string;
  serviceRefPod: string;
  /** Values the bill prints for this meter alone (usage, demand, read dates, ...). */
  values?: Record<string, string>;
}

type Confidence = "high" | "medium" | "low";

interface SplittableResult {
  bill: Record<string, string>;
  fields?: Array<{ key: string; value: string; page: number | null; confidence: Confidence }>;
  meters?: BillMeter[];
}

const IDENTITY_KEYS = ["meter", "serviceRefPod"] as const;

// Readings that belong to one meter. The bill's own values for these describe its
// first meter, so another meter never inherits them: it shows its own or none.
const METER_READING_KEY = /^(totalUsage|kwh|kw|totalKwh|totalKw|billedDemand|readDemand|peakDemand|readDate|readType|nextReadDate|solarMeter|solarOff|neBank)/;

// Charges of one service (a water meter or a fire line), never shared between rows.
const SERVICE_CHARGE_KEY = /^(waterService|waterServiceFee|waterUsageCost|sewerService|sewerServiceFee|sewerUsageCost|fireService)$/;

/**
 * One extraction result per meter on the bill. Every row keeps the bill-wide
 * details and amounts (account, statement date, totals), and shows that meter's
 * own Meter, Service Ref/POD and the values the bill prints for it. A bill with
 * one meter (or none listed) is returned unchanged as the only entry.
 */
export function splitBillByMeter<T extends SplittableResult>(result: T): T[] {
  const meters = result.meters ?? [];
  if (meters.length <= 1) return [result];
  return meters.map((item, index) => {
    const own = item.values ?? {};
    const bill = { ...result.bill };
    for (const key of IDENTITY_KEYS) {
      if (item[key]) bill[key] = item[key];
      else delete bill[key];
    }
    // Readings from the first meter are not another meter's readings.
    if (index > 0) for (const key of Object.keys(bill)) if (METER_READING_KEY.test(key) && !(key in own)) delete bill[key];
    // A charge another row claims as its own (a fire line's amount) is not repeated on this one.
    for (const key of Object.keys(bill)) {
      if (SERVICE_CHARGE_KEY.test(key) && !(key in own) && (index > 0 || meters.some((other, at) => at !== index && key in (other.values ?? {})))) delete bill[key];
    }
    Object.assign(bill, own);

    // Keep the field order: identity fields take this meter's values, readings come from the meter.
    const fields = result.fields
      ?.filter((field) => (IDENTITY_KEYS as readonly string[]).includes(field.key)
        ? Boolean(item[field.key as keyof BillMeter])
        : field.key in bill && !(field.key in own))
      .map((field) => (IDENTITY_KEYS as readonly string[]).includes(field.key) ? { ...field, value: item[field.key as "meter" | "serviceRefPod"] } : { ...field });
    if (fields) {
      for (const key of IDENTITY_KEYS) if (item[key] && !fields.some((field) => field.key === key)) fields.push({ key, value: item[key], page: null, confidence: "medium" });
      for (const [key, value] of Object.entries(own)) fields.push({ key, value, page: null, confidence: "medium" });
    }
    return { ...result, bill, ...(fields ? { fields } : {}), meters: [item] };
  });
}

/** "Meter 2 of 3" label for a split row, or "" for a single-meter bill. */
export const meterOfLabel = (index: number, count: number) => count > 1 ? `Meter ${index + 1} of ${count}` : "";
