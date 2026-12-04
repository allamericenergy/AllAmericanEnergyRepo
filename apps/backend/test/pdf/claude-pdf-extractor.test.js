import test from 'node:test';
import assert from 'node:assert/strict';
import { ClaudePdfError, billMeters, calculateBillCheck, claudeBillSchema, extractPdfWithClaude, requiredFieldsByBillType } from '../../src/pdf/claude-pdf-extractor.js';

function fakeClient(message, capture = {}) {
  return {
    beta: {
      messages: {
        stream(params) {
          capture.params = params;
          return { finalMessage: async () => message };
        }
      }
    }
  };
}

function reply(payload, overrides = {}) {
  return {
    id: 'msg_1',
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(payload) }],
    ...overrides
  };
}

test('sends the PDF as a document block with the structured bill schema', async () => {
  const capture = {};
  const client = fakeClient(reply({ billType: 'Gas', pageCount: 2, fields: [], status: 'needs_review', issues: [] }), capture);
  await extractPdfWithClaude(Buffer.from('%PDF-test'), 'gas.pdf', { model: 'claude-opus-5-5' }, { client });
  const { params } = capture;
  assert.equal(params.model, 'claude-opus-5-5');
  assert.equal(params.fallbacks, 'default');
  assert.deepEqual(params.output_config.format, { type: 'json_schema', schema: claudeBillSchema });
  const [document, prompt] = params.messages[0].content;
  assert.equal(document.type, 'document');
  assert.equal(document.source.media_type, 'application/pdf');
  assert.equal(document.source.data, Buffer.from('%PDF-test').toString('base64'));
  assert.equal(prompt.type, 'text');
});

test('maps fields to the bill, lists missing required fields, and flags low confidence', async () => {
  const client = fakeClient(reply({
    billType: 'Power',
    pageCount: 3,
    status: 'complete',
    issues: [],
    fields: [
      { key: 'accountNumber', value: '1234-5678', page: 1, confidence: 'high' },
      { key: 'totalUsage', value: '1520', page: 2, confidence: 'high' },
      { key: 'meter', value: 'M-1', page: 2, confidence: 'low' },
      { key: 'serviceRefPod', value: ' 51 0012/34#56 ', page: 1, confidence: 'high' },
      { key: 'temperature', value: '57', page: 1, confidence: 'high' },
      { key: 'accountNumber', value: '9999', page: 3, confidence: 'high' }
    ]
  }));
  const result = await extractPdfWithClaude(Buffer.from('%PDF-test'), 'power.pdf', {}, { client });
  assert.equal(result.billType, 'Power');
  // Identifiers keep only letters and digits.
  assert.equal(result.bill.accountNumber, '12345678');
  assert.equal(result.bill.meter, 'M1');
  assert.equal(result.bill.serviceRefPod, '5100123456');
  assert.equal(result.bill.temperature, '57');
  assert.equal(result.bill.product, 'Power');
  assert.ok(result.requiredFields.includes('temperature'));
  assert.equal(result.fields.length, 6);
  assert.deepEqual(result.requiredFields, requiredFieldsByBillType.Power);
  assert.ok(result.missingFields.includes('kwhUsageOnPeak'));
  assert.ok(!result.missingFields.includes('accountNumber'));
  assert.equal(result.status, 'needs_review');
  assert.ok(result.issues.some((issue) => issue.field === 'accountNumber'));
});

test('requires an API key', async () => {
  await assert.rejects(() => extractPdfWithClaude(Buffer.from('%PDF-test'), 'bill.pdf', {}),
    (error) => error instanceof ClaudePdfError && error.code === 'CLAUDE_NOT_CONFIGURED' && error.statusCode === 503);
});

test('reports refusals and truncated output', async () => {
  await assert.rejects(() => extractPdfWithClaude(Buffer.from('%PDF-test'), 'bill.pdf', {}, { client: fakeClient(reply({}, { stop_reason: 'refusal', content: [] })) }),
    (error) => error.code === 'CLAUDE_REFUSAL' && error.statusCode === 422);
  await assert.rejects(() => extractPdfWithClaude(Buffer.from('%PDF-test'), 'bill.pdf', {}, { client: fakeClient(reply({}, { stop_reason: 'max_tokens' })) }),
    (error) => error.code === 'CLAUDE_TRUNCATED');
});

test('product comes from the bill type and is not requested from Claude', async () => {
  const keyEnum = claudeBillSchema.properties.fields.items.properties.key.enum;
  assert.ok(!keyEnum.includes('product'));
  assert.ok(keyEnum.includes('temperature'));
  const client = fakeClient(reply({ billType: 'Gas', pageCount: 1, fields: [], status: 'complete', issues: [] }));
  const result = await extractPdfWithClaude(Buffer.from('%PDF-test'), 'gas.pdf', {}, { client });
  assert.equal(result.bill.product, 'Gas');
  assert.ok(!result.missingFields.includes('product'));
});

test('water and sewer bills extract only the water invoice columns', async () => {
  assert.deepEqual(requiredFieldsByBillType.Sewer, requiredFieldsByBillType.Water);
  const water = requiredFieldsByBillType.Water;
  assert.equal(water[0], 'documentTitle');
  assert.ok(water.includes('utilityAccountName') && water.includes('billCheck'));
  assert.ok(!water.includes('customerName') && !water.includes('temperature'));
  assert.equal(water.length, 44);

  const client = fakeClient(reply({
    billType: 'Water',
    pageCount: 1,
    status: 'complete',
    issues: [],
    fields: [
      { key: 'utilityAccountName', value: 'ACME LLC', page: 1, confidence: 'high' },
      { key: 'accountNumber', value: '55-123', page: 1, confidence: 'high' }
    ]
  }));
  const result = await extractPdfWithClaude(Buffer.from('%PDF-test'), 'water-oct.pdf', {}, { client });
  assert.equal(result.bill.documentTitle, 'water-oct.pdf');
  assert.equal(result.bill.product, 'Water');
  assert.equal(result.bill.accountNumber, '55123');
  assert.ok(!result.missingFields.includes('documentTitle'));
});

test('bill check: total new charges plus balance forward equals total invoice cost', () => {
  assert.equal(calculateBillCheck({ totalNewCharges: '120.45', balanceForward: '30.10', totalInvoiceCost: '150.55' }).value, 'OK');
  assert.equal(calculateBillCheck({ totalNewCharges: '100', balanceForward: '-25.50', totalInvoiceCost: '74.50' }).value, 'OK');
  const mismatch = calculateBillCheck({ totalNewCharges: '100.00', balanceForward: '20.00', totalInvoiceCost: '125.00' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.value, 'Mismatch: 100.00 + 20.00 = 120.00, invoice 125.00');
  assert.equal(calculateBillCheck({ totalNewCharges: '100.00', totalInvoiceCost: '100.00' }), null);
});

test('water bills get a calculated Bill Check and a mismatch needs review', async () => {
  const extract = (amounts) => extractPdfWithClaude(Buffer.from('%PDF-test'), 'water.pdf', {}, {
    client: fakeClient(reply({
      billType: 'Water',
      pageCount: 1,
      status: 'complete',
      issues: [],
      fields: [
        { key: 'totalNewCharges', value: amounts[0], page: 1, confidence: 'high' },
        { key: 'balanceForward', value: amounts[1], page: 1, confidence: 'high' },
        { key: 'totalInvoiceCost', value: amounts[2], page: 1, confidence: 'high' }
      ]
    }))
  });
  const ok = await extract(['80.00', '20.00', '100.00']);
  assert.equal(ok.bill.billCheck, 'OK');
  assert.equal(ok.status, 'complete');
  const bad = await extract(['80.00', '20.00', '90.00']);
  assert.match(bad.bill.billCheck, /^Mismatch/);
  assert.equal(bad.status, 'needs_review');
  assert.ok(bad.issues.some((issue) => issue.field === 'billCheck'));
});

test('water bills add Miscellaneous Charges into Total New Charges before the bill check', async () => {
  const extract = (fields) => extractPdfWithClaude(Buffer.from('%PDF-test'), 'water.pdf', {}, {
    client: fakeClient(reply({ billType: 'Water', pageCount: 1, status: 'complete', issues: [], fields }))
  });
  const withMisc = await extract([
    { key: 'totalNewCharges', value: '85.40', page: 1, confidence: 'high' },
    { key: 'miscellaneousCharges', value: '4.60', page: 1, confidence: 'medium' },
    { key: 'balanceForward', value: '10.00', page: 1, confidence: 'high' },
    { key: 'totalInvoiceCost', value: '100.00', page: 1, confidence: 'high' }
  ]);
  assert.equal(withMisc.bill.totalNewCharges, '90.00');
  assert.equal(withMisc.fields.find((field) => field.key === 'totalNewCharges').confidence, 'medium');
  assert.equal(withMisc.bill.billCheck, 'OK');
  assert.ok(withMisc.issues.some((issue) => issue.field === 'totalNewCharges' && /Miscellaneous Charges 4\.60/.test(issue.message)));

  const withoutMisc = await extract([
    { key: 'totalNewCharges', value: '90.00', page: 1, confidence: 'high' },
    { key: 'balanceForward', value: '10.00', page: 1, confidence: 'high' },
    { key: 'totalInvoiceCost', value: '100.00', page: 1, confidence: 'high' }
  ]);
  assert.equal(withoutMisc.bill.totalNewCharges, '90.00');
  assert.equal(withoutMisc.bill.billCheck, 'OK');
});

test('billMeters lists every meter with its Service Ref/POD, primary first, without repeats', () => {
  const meters = billMeters([
    { meter: '111-A', serviceRefPod: 'POD 1', page: 1 },
    { meter: '222', serviceRefPod: 'POD-2', page: 2 },
    { meter: '222', serviceRefPod: 'POD2', page: 3 },
    { meter: '', serviceRefPod: '', page: 3 }
  ], { meter: '111A', serviceRefPod: 'POD1' });
  assert.deepEqual(meters, [{ meter: '111A', serviceRefPod: 'POD1' }, { meter: '222', serviceRefPod: 'POD2' }]);
});

test('billMeters takes the primary Service Ref/POD from the meter list when the fields lack it', () => {
  assert.deepEqual(billMeters([{ meter: '111', serviceRefPod: 'P1', page: 1 }], { meter: '111' }), [{ meter: '111', serviceRefPod: 'P1' }]);
  assert.deepEqual(billMeters(undefined, {}), []);
});

test('the schema asks for meters and the extraction returns them', async () => {
  assert.ok(claudeBillSchema.required.includes('meters'));
  const client = fakeClient(reply({
    billType: 'Power', pageCount: 2, status: 'complete', issues: [],
    fields: [{ key: 'meter', value: '111', page: 1, confidence: 'high' }, { key: 'serviceRefPod', value: 'P1', page: 1, confidence: 'high' }],
    meters: [{ meter: '111', serviceRefPod: 'P1', page: 1 }, { meter: '222', serviceRefPod: 'P2', page: 2 }]
  }));
  const result = await extractPdfWithClaude(Buffer.from('%PDF-1.4'), 'bill.pdf', { apiKey: 'test' }, { client });
  assert.deepEqual(result.meters, [{ meter: '111', serviceRefPod: 'P1' }, { meter: '222', serviceRefPod: 'P2' }]);
  assert.ok(result.issues.some((issue) => issue.field === 'meter' && /2 meters/.test(issue.message)));
});

test('billMeters keeps the values printed for each additional meter', () => {
  const meters = billMeters([
    { meter: '111', serviceRefPod: 'P1', page: 1, fields: [{ key: 'totalUsage', value: '900', page: 1, confidence: 'high' }] },
    { meter: '222', serviceRefPod: 'P2', page: 2, fields: [
      { key: 'totalUsage', value: ' 1,250 ', page: 2, confidence: 'high' },
      { key: 'readType', value: 'Actual', page: 2, confidence: 'medium' },
      { key: 'accountNumber', value: '999', page: 2, confidence: 'high' },
      { key: 'meter', value: '333', page: 2, confidence: 'high' },
      { key: 'notAField', value: 'x', page: 2, confidence: 'high' },
      { key: 'peakDemand', value: '', page: 2, confidence: 'low' }
    ] }
  ], { meter: '111', serviceRefPod: 'P1' });
  assert.deepEqual(meters, [
    { meter: '111', serviceRefPod: 'P1' },
    { meter: '222', serviceRefPod: 'P2', values: { totalUsage: '1,250', readType: 'Actual' } }
  ]);
});

test('the meter schema carries per-meter fields', () => {
  assert.ok(claudeBillSchema.properties.meters.items.required.includes('fields'));
});
