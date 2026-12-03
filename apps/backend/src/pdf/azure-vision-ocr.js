const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 60000;

export class AzureVisionOcrError extends Error {
  constructor(code, message, statusCode = 502) {
    super(message);
    this.name = 'AzureVisionOcrError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function trimEndpoint(endpoint) {
  return endpoint.trim().replace(/\/+$/, '');
}

async function azureError(response) {
  const body = await response.json().catch(() => ({}));
  return body?.error?.message || body?.message || `Azure Vision returned HTTP ${response.status}.`;
}

function normalizeResults(result) {
  const readResults = result?.analyzeResult?.readResults ?? [];
  const pages = readResults.map((page, pageIndex) => {
    const lines = (page.lines ?? []).map((line, lineIndex) => ({
      lineNumber: lineIndex + 1,
      text: line.text ?? '',
      boundingBox: line.boundingBox ?? [],
      words: (line.words ?? []).map(word => ({
        text: word.text ?? '',
        confidence: word.confidence ?? null,
        boundingBox: word.boundingBox ?? []
      }))
    }));
    return {
      pageNumber: page.page ?? pageIndex + 1,
      angle: page.angle ?? 0,
      width: page.width ?? null,
      height: page.height ?? null,
      unit: page.unit ?? null,
      text: lines.map(line => line.text).join('\n'),
      lines
    };
  });
  const lines = pages.flatMap(page => page.lines.map(line => ({ pageNumber: page.pageNumber, ...line })));
  return { pages, lines, text: pages.map(page => page.text).join('\n\n') };
}

export function azureLinesToBillRows(pages) {
  return pages.flatMap(page => page.lines.map(line => {
    const box = line.boundingBox ?? [];
    const xs = box.filter((_, index) => index % 2 === 0);
    const ys = box.filter((_, index) => index % 2 === 1);
    const x = xs.length ? Math.min(...xs) : 0;
    const endX = xs.length ? Math.max(...xs) : x;
    const y = ys.length ? Math.min(...ys) : line.lineNumber;
    return { pageNumber: page.pageNumber, text: line.text, y, cells: [{ x, endX, text: line.text }] };
  }));
}

export async function readPdfWithAzureVision(buffer, config, dependencies = {}) {
  const endpoint = trimEndpoint(config.endpoint ?? '');
  const key = (config.key ?? '').trim();
  if (!endpoint || !key) throw new AzureVisionOcrError('AZURE_VISION_NOT_CONFIGURED', 'Azure AI Vision OCR is not configured.', 503);

  let endpointUrl;
  try { endpointUrl = new globalThis.URL(endpoint); } catch { throw new AzureVisionOcrError('AZURE_VISION_INVALID_ENDPOINT', 'Azure AI Vision endpoint is invalid.', 500); }
  if (endpointUrl.protocol !== 'https:') throw new AzureVisionOcrError('AZURE_VISION_INVALID_ENDPOINT', 'Azure AI Vision endpoint must use HTTPS.', 500);

  const fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
  const sleep = dependencies.sleep ?? (ms => new Promise(resolve => globalThis.setTimeout(resolve, ms)));
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const analyzeUrl = `${endpoint}/vision/v3.2/read/analyze?language=en&readingOrder=natural`;
  const headers = { 'Ocp-Apim-Subscription-Key': key };
  const submitted = await fetchImpl(analyzeUrl, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/pdf' }, body: buffer });
  if (submitted.status !== 202) throw new AzureVisionOcrError('AZURE_VISION_SUBMIT_FAILED', await azureError(submitted), submitted.status >= 500 ? 502 : submitted.status);

  const operationLocation = submitted.headers.get('operation-location');
  if (!operationLocation) throw new AzureVisionOcrError('AZURE_VISION_MISSING_OPERATION', 'Azure Vision did not return an operation URL.');
  const operationUrl = new globalThis.URL(operationLocation);
  if (operationUrl.origin !== endpointUrl.origin) throw new AzureVisionOcrError('AZURE_VISION_INVALID_OPERATION', 'Azure Vision returned an unexpected operation URL.');

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetchImpl(operationUrl, { headers });
    if (!response.ok) throw new AzureVisionOcrError('AZURE_VISION_RESULT_FAILED', await azureError(response), response.status >= 500 ? 502 : response.status);
    const result = await response.json();
    const status = String(result.status ?? '').toLowerCase();
    if (status === 'succeeded') return { ...normalizeResults(result), raw: result };
    if (status === 'failed') throw new AzureVisionOcrError('AZURE_VISION_OCR_FAILED', result?.error?.message ?? 'Azure Vision could not read the PDF.', 422);
    if (status !== 'running' && status !== 'notstarted') throw new AzureVisionOcrError('AZURE_VISION_UNKNOWN_STATUS', 'Azure Vision returned an unknown OCR status.');
    await sleep(pollIntervalMs);
  }
  throw new AzureVisionOcrError('AZURE_VISION_TIMEOUT', 'Azure Vision OCR did not finish before the timeout.', 504);
}
