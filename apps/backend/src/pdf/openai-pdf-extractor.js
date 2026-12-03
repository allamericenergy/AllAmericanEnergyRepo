export class OpenAiPdfError extends Error {
  constructor(code, message, statusCode = 502) {
    super(message);
    this.name = 'OpenAiPdfError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const nullableString = { type: ['string', 'null'] };
const nullableNumber = { type: ['number', 'null'] };
export const gasFieldProperties = {
  utilityAccountName: nullableString,
  accountNumber: nullableString,
  serviceRefPod: nullableString,
  nameKey: nullableString,
  meter: nullableString,
  serviceAddressLine1: nullableString,
  serviceAddressLine2: nullableString,
  city: nullableString,
  state: nullableString,
  zip: nullableString,
  rate: nullableString,
  utility: nullableString,
  product: nullableString,
  statementDate: nullableString,
  totalInvoiceCost: nullableNumber,
  totalNewCharges: nullableNumber,
  balanceForward: nullableNumber,
  paymentDueDate: nullableString,
  salesTax: nullableNumber,
  lateFee: nullableNumber,
  readDateStart: nullableString,
  readDateEnd: nullableString,
  totalUsage: nullableNumber,
  billedDemandCcf: nullableNumber,
  readDemandCcf: nullableNumber,
  totalDeliveryCharges: nullableNumber,
  currentSupplier: nullableString,
  supplyPrice: nullableNumber,
  supplyCost: nullableNumber,
  readType: nullableString,
  numberOfDays: nullableNumber,
  billingCycle: nullableString,
  nextReadDate: nullableString,
  budgetBillAmount: nullableNumber,
  otherBillingAdjustment: nullableNumber,
  secondMeter: nullableString,
  autoPay: { type: ['boolean', 'null'] },
  stateLocalConsumptionTax: nullableNumber,
  utilityTax: nullableNumber,
  groupAccountNumber: nullableString,
  storageBankingVolume: nullableNumber,
  avgTemp: nullableNumber,
  heatingDegDays: nullableNumber,
  coolingDegDays: nullableNumber,
  numberOfAccounts: nullableNumber,
  numberOfBills: nullableNumber
};
export const powerFieldProperties = {
  accountNumber: nullableString,
  serviceRefPod: nullableString,
  nameKey: nullableString,
  meter: nullableString,
  serviceAddressLine1: nullableString,
  serviceAddressLine2: nullableString,
  city: nullableString,
  state: nullableString,
  zip: nullableString,
  rate: nullableString,
  utility: nullableString,
  product: nullableString,
  statementDate: nullableString,
  totalInvoiceCost: nullableNumber,
  totalNewCharges: nullableNumber,
  balanceForward: nullableNumber,
  paymentDueDate: nullableString,
  salesTax: nullableNumber,
  lateFee: nullableNumber,
  readDateStart: nullableString,
  readDateEnd: nullableString,
  totalUsage: nullableNumber,
  kwhUsageOnPeak: nullableNumber,
  kwhUsageOffPeak: nullableNumber,
  kwUsageOnPeak: nullableNumber,
  kwUsageOffPeak: nullableNumber,
  totalKwhCostOnPeak: nullableNumber,
  totalKwhCostOffPeak: nullableNumber,
  totalKwCostOnPeak: nullableNumber,
  totalKwCostOffPeak: nullableNumber,
  distributionBasicService: nullableNumber,
  combinedPublicBenefitsCharge: nullableNumber,
  decouplingAdjustment: nullableNumber,
  totalDeliveryCharges: nullableNumber,
  supplyPrice: nullableNumber,
  currentSupplier: nullableString,
  supplyCost: nullableNumber,
  energyEfficiencyLoan: nullableNumber,
  readType: nullableString,
  billingCycle: nullableString,
  billingDays: nullableNumber,
  budgetBillAmount: nullableNumber,
  secondMeter: nullableString,
  numberOfLights: nullableNumber,
  lightCost: nullableNumber,
  salesAndUseSurcharge: nullableNumber,
  stateLocalConsumptionTax: nullableNumber,
  utilityTax: nullableNumber,
  electricSupplySvcEss: nullableNumber,
  demandChargeEss: nullableNumber,
  transmissionDemandCostEss: nullableNumber,
  fuel: nullableNumber,
  riderEss: nullableNumber,
  nextReadDate: nullableString,
  autoPay: { type: ['boolean', 'null'] },
  discountProgram: { type: ['string', 'number', 'null'] },
  solarMeterNumber: nullableString,
  solarMeterProduction: nullableNumber,
  solarOffPeak: nullableNumber,
  neBankBeginningKwhOnPeak: nullableNumber,
  neBankBeginningKwhOffPeak: nullableNumber,
  neBankEndingKwhOnPeak: nullableNumber,
  neBankEndingKwhOffPeak: nullableNumber
};
export const waterFieldProperties = {
  accountNumber: nullableString,
  serviceRefPod: nullableString,
  nameKey: nullableString,
  meter: nullableString,
  serviceAddressLine1: nullableString,
  serviceAddressLine2: nullableString,
  city: nullableString,
  state: nullableString,
  zip: nullableString,
  rate: nullableString,
  utility: nullableString,
  product: nullableString,
  statementDate: nullableString,
  totalInvoiceCost: nullableNumber,
  totalNewCharges: nullableNumber,
  balanceForward: nullableNumber,
  paymentDueDate: nullableString,
  salesTax: nullableNumber,
  lateFee: nullableNumber,
  readDateStart: nullableString,
  readDateEnd: nullableString,
  totalUsage: nullableNumber,
  waterService: nullableNumber,
  sewerService: nullableNumber,
  fireService: nullableNumber,
  complianceFee: nullableNumber,
  otherCharges: nullableNumber,
  readType: nullableString,
  numberOfDays: nullableNumber,
  peakDemand: nullableNumber,
  nextReadDate: nullableString,
  budgetBillAmount: nullableNumber,
  otherBillingAdjustment: nullableNumber,
  secondMeter: nullableString,
  autoPay: { type: ['boolean', 'null'] },
  waterServiceFee: nullableNumber,
  sewerServiceFee: nullableNumber,
  waterUsageCost: nullableNumber,
  sewerSystemMaintenance: nullableNumber,
  sewerSurchargeFee: nullableNumber,
  sewerUsageCost: nullableNumber
};

export const billExtractionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['pageCount', 'text', 'bill', 'status', 'issues'],
  properties: {
    pageCount: { type: 'integer' },
    text: { type: 'string' },
    bill: {
      type: 'object',
      additionalProperties: false,
      required: [
        'utilityProvider', 'customerName', 'accountNumber', 'serviceReference', 'meterNumber',
        'serviceAddress', 'billType', 'statementDate', 'dueDate', 'servicePeriodStart',
        'servicePeriodEnd', 'usageValue', 'usageUnit', 'currentCharges', 'totalAmountDue',
        'currency', 'supplier', 'rate', 'gasFields', 'powerFields', 'waterFields'
      ],
      properties: {
        utilityProvider: nullableString,
        customerName: nullableString,
        accountNumber: nullableString,
        serviceReference: nullableString,
        meterNumber: nullableString,
        serviceAddress: nullableString,
        billType: { type: ['string', 'null'], enum: ['Power', 'Gas', 'Water', 'Sewer', 'Solar', null] },
        statementDate: nullableString,
        dueDate: nullableString,
        servicePeriodStart: nullableString,
        servicePeriodEnd: nullableString,
        usageValue: nullableNumber,
        usageUnit: nullableString,
        currentCharges: nullableNumber,
        totalAmountDue: nullableNumber,
        currency: nullableString,
        supplier: nullableString,
        rate: nullableString,
        gasFields: {
          type: ['object', 'null'],
          additionalProperties: false,
          required: Object.keys(gasFieldProperties),
          properties: gasFieldProperties
        },
        powerFields: {
          type: ['object', 'null'],
          additionalProperties: false,
          required: Object.keys(powerFieldProperties),
          properties: powerFieldProperties
        },
        waterFields: {
          type: ['object', 'null'],
          additionalProperties: false,
          required: Object.keys(waterFieldProperties),
          properties: waterFieldProperties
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

function responseText(body) {
  for (const item of body?.output ?? []) {
    if (item.type !== 'message') continue;
    for (const content of item.content ?? []) {
      if (content.type === 'output_text' && typeof content.text === 'string') return content.text;
      if (content.type === 'refusal') throw new OpenAiPdfError('AZURE_OPENAI_REFUSAL', content.refusal ?? 'The model declined to process this PDF.', 422);
    }
  }
  throw new OpenAiPdfError('AZURE_OPENAI_EMPTY_RESPONSE', 'Azure OpenAI returned no structured bill data.');
}

async function apiError(response) {
  const body = await response.json().catch(() => ({}));
  return body?.error?.message ?? `Azure OpenAI returned HTTP ${response.status}.`;
}

export async function extractPdfWithOpenAi(buffer, fileName, config, dependencies = {}) {
  const apiKey = (config.apiKey ?? '').trim();
  const deployment = (config.deployment ?? '').trim();
  const endpoint = (config.endpoint ?? '').trim().replace(/\/+$/, '');
  if (!apiKey || !endpoint || !deployment) throw new OpenAiPdfError('AZURE_OPENAI_NOT_CONFIGURED', 'Azure OpenAI PDF extraction is not configured.', 503);
  let endpointUrl;
  try { endpointUrl = new globalThis.URL(endpoint); } catch { throw new OpenAiPdfError('AZURE_OPENAI_INVALID_ENDPOINT', 'Azure OpenAI endpoint is invalid.', 500); }
  if (endpointUrl.protocol !== 'https:') throw new OpenAiPdfError('AZURE_OPENAI_INVALID_ENDPOINT', 'Azure OpenAI endpoint must use HTTPS.', 500);
  const basePath = endpointUrl.pathname.replace(/\/+$/, '').endsWith('/openai/v1') ? endpoint : `${endpoint}/openai/v1`;

  const fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? 120000;
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${basePath}/responses`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: deployment,
        store: false,
        input: [{
          role: 'user',
          content: [
            { type: 'input_file', filename: fileName, file_data: `data:application/pdf;base64,${buffer.toString('base64')}`, detail: 'high' },
            { type: 'input_text', text: 'Extract the utility bill data exactly as printed. Classify electric/electricity bills as billType Power. Use null for missing or uncertain values. Dates must be YYYY-MM-DD when unambiguous. Include the full recognized document text. Mark needs_review and add an issue for ambiguous, conflicting, or unreadable fields. Do not infer account identifiers or financial values. If billType is Gas, populate every property in gasFields from explicit bill evidence, including Utility Account Name, Account Number, Service Ref/POD, Name Key, Meter, both service address lines, City, State, Zip, Rate, Utility, Product, Statement Date, Total Invoice Cost, Total New Charges, Balance Forward, Payment Due Date, Sales Tax, Late Fee, Read Date Start, Read Date End, Total Usage, Billed Demand CCF, Read Demand CCF, Total Delivery Charges, Current Supplier, Supply Price, Supply Cost, Read Type, Number of Days, Billing Cycle, Next Read Date, Budget Bill Amount, Other Billing Adjustment, Second Meter, Auto Pay, State/Local Consumption Tax, Utility Tax, Group Account Number, Storage Banking Volume, Avg Temp, Heating Degree Days, Cooling Degree Days, Number of Accounts, and Number of Bills. If billType is not Gas, gasFields must be null. If billType is Power, populate every property in powerFields from explicit bill evidence: Account Number, Service Ref/POD, Name Key, Meter, both Service Address lines, City, State, Zip, Rate, Utility, Product, Statement Date, Total Invoice Cost, Total New Charges, Balance Forward, Payment Due Date, Sales Tax, Late Fee, Read Date Start and End, Total Usage, on-peak and off-peak kWh Usage, on-peak and off-peak kW Usage, on-peak and off-peak total kWh Cost, on-peak and off-peak total kW Cost, Distribution Basic Service, Combined Public Benefits Charge, Decoupling Adjustment, Total Delivery Charges, Supply Price, Current Supplier, Supply Cost, Energy Efficiency Loan, Read Type, Billing Cycle, Billing Days, Budget Bill Amount, Second Meter, Number of Lights, Light Cost, Sales and Use Surcharge, State/Local Consumption Tax, Utility Tax, Electric Supply Service ESS, Demand Charge ESS, Transmission Demand Cost ESS, Fuel, Rider ESS, Next Read Date, Auto Pay, Discount Program, Solar Meter Number, Solar Meter Production, Solar Off Peak, and NE Bank beginning and ending kWh for on-peak and off-peak. If billType is not Power, powerFields must be null. If billType is Water, populate every property in waterFields from explicit bill evidence: Account Number, Service Ref/POD, Name Key, Meter, both Service Address lines, City, State, Zip, Rate, Utility, Product, Statement Date, Total Invoice Cost, Total New Charges, Balance Forward, Payment Due Date, Sales Tax, Late Fee, Read Date Start and End, Total Usage, Water Service, Sewer Service, Fire Service, Compliance Fee, Other Charges, Read Type, Number of Days, Peak Demand, Next Read Date, Budget Bill Amount, Other Billing Adjustment, Second Meter, Auto Pay, Water Service Fee, Sewer Service Fee, Water Usage Cost, Sewer System Maintenance, Sewer Surcharge Fee, and Sewer Usage Cost. If billType is not Water, waterFields must be null.' }
          ]
        }],
        text: { format: { type: 'json_schema', name: 'utility_bill_extraction', strict: true, schema: billExtractionSchema } },
        max_output_tokens: 8000
      })
    });
    if (!response.ok) throw new OpenAiPdfError('AZURE_OPENAI_REQUEST_FAILED', await apiError(response), response.status >= 500 ? 502 : response.status);
    const body = await response.json();
    let parsed;
    try { parsed = JSON.parse(responseText(body)); } catch (error) {
      if (error instanceof OpenAiPdfError) throw error;
      throw new OpenAiPdfError('AZURE_OPENAI_INVALID_RESPONSE', 'Azure OpenAI returned invalid structured bill data.');
    }
    const { gasFields, powerFields, waterFields, ...baseBill } = parsed.bill;
    const bill = parsed.bill.billType === 'Gas' && gasFields
      ? { ...baseBill, ...gasFields }
      : parsed.bill.billType === 'Power' && powerFields
        ? { ...baseBill, ...powerFields }
        : parsed.bill.billType === 'Water' && waterFields
          ? { ...baseBill, ...waterFields }
        : baseBill;
    return { ...parsed, bill, model: deployment, responseId: body.id ?? null };
  } catch (error) {
    if (error instanceof OpenAiPdfError) throw error;
    if (error?.name === 'AbortError') throw new OpenAiPdfError('AZURE_OPENAI_TIMEOUT', 'Azure OpenAI PDF extraction timed out.', 504);
    throw new OpenAiPdfError('AZURE_OPENAI_UNAVAILABLE', 'Unable to reach Azure OpenAI PDF extraction.');
  } finally {
    globalThis.clearTimeout(timeout);
  }
}
