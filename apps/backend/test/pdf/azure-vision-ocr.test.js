import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AzureVisionOcrError, azureLinesToBillRows, readPdfWithAzureVision } from '../../src/pdf/azure-vision-ocr.js';

const endpoint = 'https://example.cognitiveservices.azure.com';

test('submits a PDF, polls Azure Vision, and normalizes OCR lines', async () => {
  const calls = [];
  const responses = [
    new Response(null, { status: 202, headers: { 'Operation-Location': `${endpoint}/vision/v3.2/read/analyzeResults/operation-1` } }),
    Response.json({ status: 'running' }),
    Response.json({ status: 'succeeded', analyzeResult: { readResults: [{ page: 1, width: 100, height: 200, unit: 'pixel', lines: [{ text: 'Account Number: 12345', boundingBox: [1, 2, 90, 2, 90, 12, 1, 12], words: [{ text: 'Account', confidence: 0.99 }] }] }] } })
  ];
  const result = await readPdfWithAzureVision(Buffer.from('%PDF-test'), { endpoint, key: 'secret', pollIntervalMs: 0 }, {
    fetchImpl: async (url, options) => { calls.push({ url: String(url), options }); return responses.shift(); },
    sleep: async () => {}
  });
  assert.equal(calls[0].url, `${endpoint}/vision/v3.2/read/analyze?language=en&readingOrder=natural`);
  assert.equal(calls[0].options.headers['Ocp-Apim-Subscription-Key'], 'secret');
  assert.equal(result.text, 'Account Number: 12345');
  assert.equal(result.pages[0].lines[0].words[0].confidence, 0.99);
  assert.deepEqual(azureLinesToBillRows(result.pages)[0], {
    pageNumber: 1, text: 'Account Number: 12345', y: 2, cells: [{ x: 1, endX: 90, text: 'Account Number: 12345' }]
  });
});

test('requires Azure Vision configuration', async () => {
  await assert.rejects(() => readPdfWithAzureVision(Buffer.from('%PDF-test'), {}), error => {
    assert.ok(error instanceof AzureVisionOcrError);
    assert.equal(error.code, 'AZURE_VISION_NOT_CONFIGURED');
    assert.equal(error.statusCode, 503);
    return true;
  });
});

test('rejects an operation URL hosted outside the configured Azure endpoint', async () => {
  await assert.rejects(() => readPdfWithAzureVision(Buffer.from('%PDF-test'), { endpoint, key: 'secret' }, {
    fetchImpl: async () => new Response(null, { status: 202, headers: { 'Operation-Location': 'https://attacker.example/results/1' } })
  }), error => error instanceof AzureVisionOcrError && error.code === 'AZURE_VISION_INVALID_OPERATION');
});
