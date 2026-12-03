import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiPdfError, billExtractionSchema, extractPdfWithOpenAi } from '../../src/pdf/openai-pdf-extractor.js';

const extracted = {
  pageCount: 1,
  text: 'Account Number 12345',
  bill: {
    utilityProvider: 'Example Utility', customerName: null, accountNumber: '12345', serviceReference: null,
    meterNumber: null, serviceAddress: null, billType: 'Power', statementDate: '2026-11-01',
    dueDate: '2026-11-20', servicePeriodStart: null, servicePeriodEnd: null, usageValue: 100,
    usageUnit: 'kWh', currentCharges: 25.5, totalAmountDue: 25.5, currency: 'USD', supplier: null, rate: null
  },
  status: 'complete',
  issues: []
};

test('sends a PDF to Responses with strict structured output', async () => {
  let request;
  const result = await extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'bill.pdf', { endpoint: 'https://example.openai.azure.com', apiKey: 'secret', deployment: 'bill-model' }, {
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return Response.json({ id: 'resp_123', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(extracted) }] }] });
    }
  });
  assert.equal(request.url, 'https://example.openai.azure.com/openai/v1/responses');
  assert.equal(request.options.headers['api-key'], 'secret');
  assert.equal(request.body.model, 'bill-model');
  assert.match(request.body.input[0].content[0].file_data, /^data:application\/pdf;base64,/);
  assert.equal(request.body.text.format.type, 'json_schema');
  assert.equal(request.body.text.format.strict, true);
  assert.equal(request.body.store, false);
  assert.equal(result.bill.accountNumber, '12345');
  assert.equal(result.responseId, 'resp_123');
});

test('requires an API key', async () => {
  await assert.rejects(() => extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'bill.pdf', {}), error => {
    assert.ok(error instanceof OpenAiPdfError);
    assert.equal(error.code, 'AZURE_OPENAI_NOT_CONFIGURED');
    assert.equal(error.statusCode, 503);
    return true;
  });
});

test('maps API errors without exposing credentials', async () => {
  await assert.rejects(() => extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'bill.pdf', { endpoint: 'https://example.openai.azure.com', apiKey: 'secret', deployment: 'bill-model' }, {
    fetchImpl: async () => Response.json({ error: { message: 'Unsupported model' } }, { status: 400 })
  }), error => error instanceof OpenAiPdfError && error.code === 'AZURE_OPENAI_REQUEST_FAILED' && error.message === 'Unsupported model');
});

test('flattens all Gas-specific fields into the returned bill', async () => {
  const gasFields = {
    utilityAccountName: 'Example Gas Account', accountNumber: 'G-100', serviceRefPod: null, nameKey: null,
    meter: 'M-1', serviceAddressLine1: '1 Main St', serviceAddressLine2: null, city: 'Hartford', state: 'CT', zip: '06103',
    rate: 'G1', utility: 'Example Gas', product: 'Natural Gas', statementDate: '2026-11-01', totalInvoiceCost: 120,
    totalNewCharges: 100, balanceForward: 20, paymentDueDate: '2026-11-20', salesTax: 2, lateFee: 0,
    readDateStart: '2026-10-01', readDateEnd: '2026-11-01', totalUsage: 50, billedDemandCcf: 50, readDemandCcf: 49,
    totalDeliveryCharges: 30, currentSupplier: 'Supplier', supplyPrice: 0.75, supplyCost: 37.5, readType: 'Actual',
    numberOfDays: 31, billingCycle: '11', nextReadDate: '2026-12-01', budgetBillAmount: null, otherBillingAdjustment: null,
    secondMeter: null, autoPay: true, stateLocalConsumptionTax: 1, utilityTax: 1, groupAccountNumber: null,
    storageBankingVolume: null, avgTemp: 42, heatingDegDays: 300, coolingDegDays: 0, numberOfAccounts: 1, numberOfBills: 1
  };
  const gasResult = { ...extracted, bill: { ...extracted.bill, billType: 'Gas', gasFields } };
  const result = await extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'gas.pdf', {
    endpoint: 'https://example.openai.azure.com', apiKey: 'secret', deployment: 'bill-model'
  }, {
    fetchImpl: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(gasResult) }] }] })
  });
  assert.equal(result.bill.utilityAccountName, 'Example Gas Account');
  assert.equal(result.bill.billedDemandCcf, 50);
  assert.equal(result.bill.autoPay, true);
  assert.equal('gasFields' in result.bill, false);
});

test('requires and flattens the complete Power-specific field set', async () => {
  const powerSchema = billExtractionSchema.properties.bill.properties.powerFields;
  for (const field of ['kwhUsageOnPeak', 'totalKwCostOffPeak', 'combinedPublicBenefitsCharge', 'electricSupplySvcEss', 'solarMeterProduction', 'neBankEndingKwhOffPeak']) {
    assert.ok(powerSchema.required.includes(field), `${field} must be required`);
    assert.ok(powerSchema.properties[field], `${field} must have a schema`);
  }
  assert.deepEqual(new Set(powerSchema.required), new Set(Object.keys(powerSchema.properties)));

  const powerResult = {
    ...extracted,
    bill: {
      ...extracted.bill,
      billType: 'Power',
      gasFields: null,
      powerFields: { accountNumber: 'E-100', kwhUsageOnPeak: 250, neBankEndingKwhOffPeak: 40 }
    }
  };
  const result = await extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'power.pdf', {
    endpoint: 'https://example.openai.azure.com', apiKey: 'secret', deployment: 'bill-model'
  }, {
    fetchImpl: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(powerResult) }] }] })
  });
  assert.equal(result.bill.accountNumber, 'E-100');
  assert.equal(result.bill.kwhUsageOnPeak, 250);
  assert.equal(result.bill.neBankEndingKwhOffPeak, 40);
  assert.equal('powerFields' in result.bill, false);
});

test('requires and flattens the complete Water-specific field set', async () => {
  const waterSchema = billExtractionSchema.properties.bill.properties.waterFields;
  for (const field of ['waterService', 'sewerService', 'fireService', 'complianceFee', 'peakDemand', 'waterUsageCost', 'sewerSystemMaintenance', 'sewerSurchargeFee', 'sewerUsageCost']) {
    assert.ok(waterSchema.required.includes(field), `${field} must be required`);
    assert.ok(waterSchema.properties[field], `${field} must have a schema`);
  }
  assert.deepEqual(new Set(waterSchema.required), new Set(Object.keys(waterSchema.properties)));

  const waterResult = {
    ...extracted,
    bill: {
      ...extracted.bill,
      billType: 'Water',
      gasFields: null,
      powerFields: null,
      waterFields: { accountNumber: 'W-100', totalUsage: 18, waterUsageCost: 42.5, sewerUsageCost: 31.25 }
    }
  };
  const result = await extractPdfWithOpenAi(Buffer.from('%PDF-test'), 'water.pdf', {
    endpoint: 'https://example.openai.azure.com', apiKey: 'secret', deployment: 'bill-model'
  }, {
    fetchImpl: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(waterResult) }] }] })
  });
  assert.equal(result.bill.accountNumber, 'W-100');
  assert.equal(result.bill.waterUsageCost, 42.5);
  assert.equal(result.bill.sewerUsageCost, 31.25);
  assert.equal('waterFields' in result.bill, false);
});
