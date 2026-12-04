import Anthropic from '@anthropic-ai/sdk';
import { gasFieldProperties, powerFieldProperties } from './openai-pdf-extractor.js';

export const DEFAULT_CLAUDE_PDF_MODEL = 'claude-opus-5-5';

export class ClaudePdfError extends Error {
  constructor(code, message, statusCode = 502) {
    super(message);
    this.name = 'ClaudePdfError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

// Every bill type also reports the latest temperature printed on the bill.
const withTemperature = (keys) => {
  const index = keys.indexOf('totalUsage');
  return index < 0 ? [...keys, 'temperature'] : [...keys.slice(0, index + 1), 'temperature', ...keys.slice(index + 1)];
};

// Water and sewer bills extract exactly the tbl_Water_UtilityInvoices columns,
// in this order, with no temperature.
export const WATER_FIELD_KEYS = [
  'documentTitle', 'utilityAccountName', 'accountNumber', 'serviceRefPod', 'nameKey', 'meter',
  'serviceAddressLine1', 'serviceAddressLine2', 'city', 'state', 'zip', 'rate', 'utility', 'product',
  'statementDate', 'totalInvoiceCost', 'totalNewCharges', 'balanceForward', 'paymentDueDate', 'salesTax', 'lateFee',
  'readDateStart', 'readDateEnd', 'totalUsage', 'waterService', 'sewerService', 'fireService', 'complianceFee',
  'otherCharges', 'billCheck', 'readType', 'numberOfDays', 'peakDemand', 'nextReadDate', 'budgetBillAmount',
  'otherBillingAdjustment', 'secondMeter', 'autoPay', 'waterServiceFee', 'sewerServiceFee', 'waterUsageCost',
  'sewerSystemMaintenance', 'sewerSurchargeFee', 'sewerUsageCost'
];

// Required fields per bill type. Sewer bills use the water layout and solar
// bills use the power layout, matching how the CRM stores them.
export const requiredFieldsByBillType = {
  Gas: withTemperature(Object.keys(gasFieldProperties)),
  Power: withTemperature(['customerName', ...Object.keys(powerFieldProperties)]),
  Water: WATER_FIELD_KEYS,
  Sewer: WATER_FIELD_KEYS,
  Solar: withTemperature(['customerName', ...Object.keys(powerFieldProperties)]),
  Unknown: withTemperature(['customerName', 'accountNumber', 'meter', 'serviceAddressLine1', 'city', 'state', 'zip', 'utility',
    'product', 'statementDate', 'readDateStart', 'readDateEnd', 'totalUsage', 'totalNewCharges', 'totalInvoiceCost', 'paymentDueDate'])
};
const BILL_TYPES = Object.keys(requiredFieldsByBillType);
// Product is the bill type, Document Title is the PDF's file name and Bill
// Check is calculated from the amounts, so they are filled in by code rather
// than read from the PDF.
const DERIVED_FIELD_KEYS = ['product', 'documentTitle', 'billCheck'];
// Read from water/sewer bills only to build Total New Charges; not a column.
const HELPER_FIELD_KEYS = ['miscellaneousCharges'];
const ALL_FIELD_KEYS = [...new Set([...Object.values(requiredFieldsByBillType).flat(), ...HELPER_FIELD_KEYS])]
  .filter((key) => !DERIVED_FIELD_KEYS.includes(key));

// A flat list of found fields keeps the schema free of nullable unions (the
// structured-output grammar limits those) and lets each value carry its page.
export const claudeBillSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['billType', 'pageCount', 'fields', 'meters', 'status', 'issues'],
  properties: {
    billType: { type: 'string', enum: BILL_TYPES },
    pageCount: { type: 'integer' },
    fields: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'value', 'page', 'confidence'],
        properties: {
          key: { type: 'string', enum: ALL_FIELD_KEYS },
          value: { type: 'string' },
          page: { type: 'integer' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
        }
      }
    },
    // Every meter / service point on the bill, the primary one first.
    meters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['meter', 'serviceRefPod', 'page', 'fields'],
        properties: {
          meter: { type: 'string' },
          serviceRefPod: { type: 'string' },
          page: { type: 'integer' },
          // The values the bill prints for this meter alone (usage, demand, read dates, ...).
          fields: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['key', 'value', 'page', 'confidence'],
              properties: {
                key: { type: 'string', enum: ALL_FIELD_KEYS },
                value: { type: 'string' },
                page: { type: 'integer' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
              }
            }
          }
        }
      }
    },
    status: { type: 'string', enum: ['complete', 'needs_review'] },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'message'],
        properties: { field: { type: 'string' }, message: { type: 'string' } }
      }
    }
  }
};

const fieldList = (type) => requiredFieldsByBillType[type].filter((key) => !DERIVED_FIELD_KEYS.includes(key)).join(', ');

export const CLAUDE_PDF_SYSTEM_PROMPT = `You extract data from US utility bills (electric, natural gas, water/sewer) for an energy brokerage CRM. Staff use the values to create and update customer meters and contracts, so a wrong value is worse than a missing one.

Read the whole PDF, including tables, charts, and scanned page images. Then:

1. Classify billType: Power (electric/electricity, including solar net-metering bills), Gas, Water, Sewer, or Solar. Use Unknown only when the bill type cannot be determined.
2. Return one entry in "fields" for each required field of that bill type that is printed on the bill. Omit a field that is not on the bill; do not guess, infer, or calculate account identifiers or amounts. A value printed in a summary may be used for a total; do not add up line items yourself.
3. Value formats: dates as YYYY-MM-DD; money, usage, and other numbers as plain numbers without currency symbols, units, or thousands separators (for example 1234.56); a credit balance as a negative number; Auto Pay as Yes or No; everything else exactly as printed. "page" is the 1-based page where the value appears.
4. Confidence: high when the value is clearly labeled and legible, medium when the label is implied by the layout, low when the text is hard to read or two places on the bill disagree. Add an issue for every low-confidence field and for any conflict, explaining what a reviewer should check.
5. status is complete when every required field that a bill of this kind normally shows was found with high or medium confidence; otherwise needs_review.
6. Bills with several meters or service points: report the first (primary) one in the fields, and put the second meter number in secondMeter. Also list EVERY meter on the bill in "meters" (the primary one first), each with its meter number and its own service reference / POD / service point ID / ESI ID exactly as printed ("" when the bill shows none for that meter). For a bill with a single meter, "meters" holds just that one; use [] when the bill shows no meter or service point at all. For every meter in "meters", also fill its own "fields" with the values the bill prints for that meter alone (for example usage, demand, read dates, read type and meter-level charges), using the same keys and value formats as the main fields. Do not repeat values that belong to the whole bill (account number, statement date, invoice totals) and do not copy another meter's numbers; use [] when the bill prints nothing separately for that meter.

Temperature (only for bill types that list it): "temperature" is the most recent month's temperature printed on the bill, as a plain number. Take it from the latest (rightmost or current-period) entry of the temperature row under the usage history chart, a weather or "average temperature" comparison, or the current period in a temperature table. If both a current-period average and a monthly chart are shown, use the current-period average. Omit it if the bill prints no temperature. Do not report "product", "documentTitle" or "billCheck"; they are filled in by the CRM.

Field keys are camelCase forms of the bill labels. Notes on less obvious keys: serviceRefPod = service reference / point of delivery / service point ID / ESI ID; nameKey = utility name key; utilityAccountName = the customer or account holder name the bill is addressed to; readDateStart and readDateEnd = service period; numberOfDays and billingDays = days in the billing period; readType = Actual or Estimated; the *Ess fields are electric supply service charges; neBank* = net-energy bank balances; avgTemp, heatingDegDays, coolingDegDays come from the usage or weather comparison section.

Required fields by bill type:
- Gas: ${fieldList('Gas')}
- Power: ${fieldList('Power')}
- Water: ${fieldList('Water')}, miscellaneousCharges
- Sewer: ${fieldList('Sewer')}, miscellaneousCharges

Water and sewer totals: totalNewCharges is the "Total Charges" / "Total Current Charges" amount exactly as printed. Some bills list "Miscellaneous Charges" (or "Misc. Charges") on a separate line below that total, not included in it; report that amount as miscellaneousCharges and do not add it to totalNewCharges yourself. Omit miscellaneousCharges if the bill has no such line or the total already includes it.
- Solar: ${fieldList('Solar')}
- Unknown: ${fieldList('Unknown')}`;

function toClaudeError(error) {
  if (error instanceof ClaudePdfError) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ClaudePdfError('CLAUDE_AUTH_FAILED', 'The Claude API key was rejected. Check ANTHROPIC_API_KEY.', 502);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ClaudePdfError('CLAUDE_RATE_LIMITED', 'Claude is rate limited right now. Try again in a minute.', 429);
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new ClaudePdfError('CLAUDE_REQUEST_REJECTED', error.message || 'Claude could not read this PDF.', 422);
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ClaudePdfError('CLAUDE_TIMEOUT', 'Claude PDF extraction timed out.', 504);
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ClaudePdfError('CLAUDE_UNAVAILABLE', 'Unable to reach the Claude API.', 502);
  }
  if (error instanceof Anthropic.APIError) {
    return new ClaudePdfError('CLAUDE_REQUEST_FAILED', error.message || `Claude API returned HTTP ${error.status}.`, 502);
  }
  return new ClaudePdfError('CLAUDE_UNAVAILABLE', 'Unable to complete Claude PDF extraction.');
}

// Identifiers are matched against the meter list, so they keep only letters and
// digits: "1234-567 89" and "1234 56789" are both stored as "123456789".
export const IDENTIFIER_FIELD_KEYS = ['accountNumber', 'serviceRefPod', 'meter'];
export const cleanIdentifier = (value) => String(value ?? '').replace(/[^A-Za-z0-9]/g, '');

/** Turns Claude's field list into the bill object the CRM grid shows. */
export function normalizeClaudeBill(parsed, { fileName } = {}) {
  const billType = BILL_TYPES.includes(parsed.billType) ? parsed.billType : 'Unknown';
  const requiredFields = requiredFieldsByBillType[billType];
  const issues = [...(parsed.issues ?? [])];
  const bill = { billType };
  const fields = [];
  for (const field of parsed.fields ?? []) {
    const raw = String(field.value ?? '').trim();
    const value = IDENTIFIER_FIELD_KEYS.includes(field.key) ? cleanIdentifier(raw) : raw;
    if (!value || !ALL_FIELD_KEYS.includes(field.key)) continue;
    if (field.key in bill && field.key !== 'billType') {
      if (bill[field.key] !== value) {
        issues.push({ field: field.key, message: `Bill shows more than one value (${bill[field.key]} and ${value}); review.` });
      }
      continue;
    }
    bill[field.key] = value;
    fields.push({ key: field.key, value, page: field.page, confidence: field.confidence });
  }
  if (billType !== 'Unknown') {
    bill.product = billType;
    fields.push({ key: 'product', value: billType, page: null, confidence: 'high' });
  }
  const documentTitle = String(fileName ?? '').trim();
  if (requiredFields.includes('documentTitle') && documentTitle) {
    bill.documentTitle = documentTitle;
    fields.push({ key: 'documentTitle', value: documentTitle, page: null, confidence: 'high' });
  }
  // Water/sewer bills may print Miscellaneous Charges below Total Charges;
  // together they make up Total New Charges.
  if (requiredFields === WATER_FIELD_KEYS && bill.miscellaneousCharges != null && bill.totalNewCharges != null) {
    const totalCents = toCents(bill.totalNewCharges);
    const miscCents = toCents(bill.miscellaneousCharges);
    if (totalCents != null && miscCents != null && miscCents !== 0) {
      const combined = formatCents(totalCents + miscCents);
      const totalField = fields.find((field) => field.key === 'totalNewCharges');
      const miscField = fields.find((field) => field.key === 'miscellaneousCharges');
      bill.totalNewCharges = combined;
      if (totalField) {
        totalField.value = combined;
        // The combined value is only as reliable as its less certain part.
        if (miscField && CONFIDENCE_RANK[miscField.confidence] < CONFIDENCE_RANK[totalField.confidence]) totalField.confidence = miscField.confidence;
      }
      issues.push({ field: 'totalNewCharges', message: `Total New Charges ${combined} = Total Charges ${formatCents(totalCents)} + Miscellaneous Charges ${formatCents(miscCents)}.` });
    }
  }
  let billCheckFailed = false;
  if (requiredFields.includes('billCheck')) {
    const check = calculateBillCheck(bill);
    if (check) {
      bill.billCheck = check.value;
      fields.push({ key: 'billCheck', value: check.value, page: null, confidence: 'high' });
      if (!check.ok) {
        billCheckFailed = true;
        issues.push({ field: 'billCheck', message: `Total New Charges + Balance Forward (${check.expected}) does not equal Total Invoice Cost (${check.actual}); review the amounts.` });
      }
    }
  }
  const meters = billMeters(parsed.meters, bill);
  if (meters.length > 1) {
    issues.push({ field: 'meter', message: `Bill lists ${meters.length} meters: ${meters.map((item) => [item.meter, item.serviceRefPod].filter(Boolean).join(' / ')).join(', ')}.` });
  }
  const missingFields = requiredFields.filter((key) => !(key in bill));
  const hasLowConfidence = fields.some((field) => field.confidence === 'low');
  const status = parsed.status === 'complete' && !hasLowConfidence && !billCheckFailed ? 'complete' : 'needs_review';
  return { billType, pageCount: parsed.pageCount, bill, fields, meters, requiredFields, missingFields, status, issues, confidence: extractionConfidence(fields) };
}

// Identifiers and bill-wide keys never belong to a single meter's values.
const NON_METER_VALUE_KEYS = [...IDENTIFIER_FIELD_KEYS, 'secondMeter'];

/** { key: value } for the values a bill prints for one meter. */
function meterValues(rawFields) {
  const values = {};
  for (const field of Array.isArray(rawFields) ? rawFields : []) {
    const value = String(field?.value ?? '').trim();
    if (!value || !ALL_FIELD_KEYS.includes(field?.key) || NON_METER_VALUE_KEYS.includes(field.key) || field.key in values) continue;
    values[field.key] = value;
  }
  return values;
}

/**
 * The bill's meters as cleaned { meter, serviceRefPod } pairs, the primary
 * (the bill's own meter / Service Ref/POD) first and without repeats.
 */
export function billMeters(rawMeters, bill) {
  const meters = [];
  const seen = new Set();
  const add = (meter, serviceRefPod, rawFields) => {
    const item = { meter: cleanIdentifier(meter), serviceRefPod: cleanIdentifier(serviceRefPod) };
    const values = meterValues(rawFields);
    if (Object.keys(values).length) item.values = values;
    const key = `${item.meter.toUpperCase()}|${item.serviceRefPod.toUpperCase()}`;
    if ((!item.meter && !item.serviceRefPod) || seen.has(key)) return;
    seen.add(key);
    meters.push(item);
  };
  const listed = Array.isArray(rawMeters) ? rawMeters : [];
  // A listed entry for the primary meter may carry its Service Ref/POD when the fields lack it.
  const primary = listed.find((item) => cleanIdentifier(item?.meter) && cleanIdentifier(item.meter).toUpperCase() === String(bill.meter ?? '').toUpperCase());
  add(bill.meter, bill.serviceRefPod || primary?.serviceRefPod);
  for (const item of listed) add(item?.meter, item?.serviceRefPod, item?.fields);
  // Drop a primary entry with only one identifier when a listed entry fills in the other.
  if (meters.length > 1) {
    const [first, ...rest] = meters;
    const covered = rest.some((item) => (first.meter && item.meter === first.meter && !first.serviceRefPod)
      || (first.serviceRefPod && item.serviceRefPod === first.serviceRefPod && !first.meter));
    if (covered) meters.shift();
  }
  return meters;
}

const toCents = (value) => {
  const number = Number(String(value ?? '').replace(/[$,\s]/g, ''));
  return String(value ?? '').trim() !== '' && Number.isFinite(number) ? Math.round(number * 100) : null;
};
const formatCents = (cents) => (cents / 100).toFixed(2);

/**
 * Bill Check: Total New Charges + Balance Forward must equal Total Invoice
 * Cost (to the cent). Returns null when any of the three amounts is missing.
 */
export function calculateBillCheck(bill) {
  const newCharges = toCents(bill.totalNewCharges);
  const balanceForward = toCents(bill.balanceForward);
  const invoiceCost = toCents(bill.totalInvoiceCost);
  if (newCharges == null || balanceForward == null || invoiceCost == null) return null;
  const expected = newCharges + balanceForward;
  const ok = expected === invoiceCost;
  const sum = `${formatCents(newCharges)} + ${formatCents(balanceForward)} = ${formatCents(expected)}`;
  return {
    ok,
    expected: formatCents(expected),
    actual: formatCents(invoiceCost),
    value: ok ? 'OK' : `Mismatch: ${sum}, invoice ${formatCents(invoiceCost)}`
  };
}

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 };
const CONFIDENCE_SCORES = { high: 100, medium: 75, low: 40 };

/**
 * Overall extraction confidence from 0 to 100: the average score of the fields
 * read from the bill (high 100, medium 75, low 40). Fields filled in by code,
 * such as product, are left out. Null when nothing was read.
 */
export function extractionConfidence(fields) {
  const scores = fields
    .filter((field) => !DERIVED_FIELD_KEYS.includes(field.key))
    .map((field) => CONFIDENCE_SCORES[field.confidence])
    .filter((score) => score != null);
  if (!scores.length) return null;
  return Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100;
}

export async function extractPdfWithClaude(buffer, fileName, config = {}, dependencies = {}) {
  const apiKey = (config.apiKey ?? '').trim();
  if (!apiKey && !dependencies.client) {
    throw new ClaudePdfError('CLAUDE_NOT_CONFIGURED', 'Claude PDF extraction is not configured. Set ANTHROPIC_API_KEY.', 503);
  }
  const model = (config.model ?? '').trim() || DEFAULT_CLAUDE_PDF_MODEL;
  const client = dependencies.client ?? new Anthropic({ apiKey, timeout: config.timeoutMs ?? 300000, maxRetries: 2 });

  try {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 32000,
      // On a safety decline, the API re-runs the request on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: claudeBillSchema } },
      system: CLAUDE_PDF_SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') }, title: fileName },
          { type: 'text', text: 'Extract the required fields from this utility bill.' }
        ]
      }]
    });
    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') {
      throw new ClaudePdfError('CLAUDE_REFUSAL', 'Claude declined to process this PDF.', 422);
    }
    if (message.stop_reason === 'max_tokens') {
      throw new ClaudePdfError('CLAUDE_TRUNCATED', 'Claude ran out of output space before finishing this bill.', 502);
    }
    const text = message.content.find((block) => block.type === 'text')?.text;
    let parsed;
    try { parsed = JSON.parse(text ?? ''); } catch {
      throw new ClaudePdfError('CLAUDE_INVALID_RESPONSE', 'Claude returned invalid structured bill data.');
    }
    return { ...normalizeClaudeBill(parsed, { fileName }), model: message.model, responseId: message.id };
  } catch (error) {
    throw toClaudeError(error);
  }
}
