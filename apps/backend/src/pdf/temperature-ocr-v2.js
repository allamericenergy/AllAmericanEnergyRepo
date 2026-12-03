import { createWorker } from 'tesseract.js';
import english from '@tesseract.js-data/eng';
import { temperatureSeriesFromOcr } from './temperature-chart-ocr.js';

const label = /\b(?:average\s+|avg\.?\s+)?temp(?:erature)?s?\b\.?/i;
let busy = false;

export function temperatureOcrRegions(rows, pageCount = 0) {
  const regions = [];
  const pagesWithLabel = new Set();
  for (const row of rows.filter(row => label.test(row.text) && Number.isFinite(row.y))) {
    if (!rows.some(other => other.pageNumber === row.pageNumber && /usage\s+history/i.test(other.text))) continue;
    pagesWithLabel.add(row.pageNumber);
    regions.push({ pageNumber: row.pageNumber, x: row.cells?.[0]?.x ?? 0, y: row.y - 25, height: 32, psm: '6', detectedBy: 'temperature-label' });
  }
  // Some PDFs place the complete graph in an image. In that case the PDF text
  // layer may contain only the Usage History heading. The month and Average
  // Temperature rows sit directly beneath the bars, so OCR that lower strip.
  for (const row of rows.filter(row => /usage\s+history/i.test(row.text) && Number.isFinite(row.y))) {
    if (pagesWithLabel.has(row.pageNumber)) continue;
    regions.push({ pageNumber: row.pageNumber, x: row.cells?.[0]?.x ?? 0, y: row.y + 120, height: 58, psm: '6', detectedBy: 'usage-history-chart' });
  }
  // Last resort for an embedded chart with no usable PDF text layer: scan the
  // chart-sized upper-left area of the first pages. The OCR parser still
  // requires a month row and Average Temperature row, so bars cannot qualify.
  if (!regions.length) {
    for (let pageNumber = 1; pageNumber <= Math.min(pageCount, 3); pageNumber++) {
      regions.push({ pageNumber, x: 0, y: 100, height: 310, psm: '11', detectedBy: 'rendered-page-chart-scan' });
    }
  }
  return regions;
}

function replaceTemperatureIssues(structured, issue = null) {
  structured.extraction.issues = structured.extraction.issues.filter(item => item.field !== 'temperature' && item.field !== 'temperatureHistory');
  if (issue) structured.extraction.issues.push(issue);
  structured.extraction.status = structured.extraction.issues.length ? 'needs_review' : 'complete';
}

export async function addTemperatureChartOcr(parser, rows, structured, pageCount = 0) {
  if (structured.bill.temperature != null) return;
  const regions = temperatureOcrRegions(rows, pageCount);
  if (!regions.length) return;
  const unavailable = message => replaceTemperatureIssues(structured, { field: 'temperature', code: 'OCR_UNAVAILABLE', message });
  if (busy) { unavailable('Temperature OCR is busy. Retry extraction or review the Usage History graph.'); return; }
  busy = true;
  let worker;
  try {
    worker = await createWorker('eng', 1, { langPath: english.langPath, gzip: true, cacheMethod: 'none' });
    const results = [];
    for (const region of regions.slice(0, 3)) {
      await worker.setParameters({ tessedit_pageseg_mode: region.psm });
      const shot = (await parser.getScreenshot({ partial: [region.pageNumber], desiredWidth: 2448, imageBuffer: true })).pages[0];
      const scale = shot.scale || 1;
      const left = Math.max(0, Math.floor((region.x - 5) * scale));
      const top = Math.max(0, Math.floor(region.y * scale));
      const rectangle = { left, top, width: Math.min(Math.floor(shot.width / 2), shot.width - left),
        height: Math.min(Math.ceil(region.height * scale), shot.height - top) };
      if (rectangle.width <= 0 || rectangle.height <= 0) continue;
      const { data } = await worker.recognize(shot.data, { rectangle }, { text: true, blocks: true });
      const result = temperatureSeriesFromOcr(data, region.pageNumber);
      if (result) result.source.detectedBy = region.detectedBy;
      if (result) results.push(result);
    }
    const unique = new Map(results.map(result => [JSON.stringify(result.values.map(value => [value.month, value.value])), result]));
    if (unique.size !== 1 || regions.length > 3) {
      unavailable('Temperature OCR could not align the months and temperatures reliably. Review the Usage History graph.');
      return;
    }
    const result = unique.values().next().value;
    structured.bill.temperature = { month: result.latest.month, value: result.latest.value, unit: result.latest.unit };
    structured.bill.temperatureHistory = result.values.map(({ month, value, unit }) => ({ month, value, unit }));
    structured.extraction.sources.temperature = result.source;
    structured.extraction.sources.temperatureHistory = result.source;
    const unreadable = result.values.filter(value => value.value === null).map(value => value.month);
    replaceTemperatureIssues(structured, unreadable.length ? { field: 'temperatureHistory', code: 'PARTIAL_OCR',
      message: `Temperature OCR could not confidently read: ${unreadable.join(', ')}.` } : null);
  } catch {
    unavailable('Temperature OCR could not complete. Retry extraction or review the Usage History graph.');
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    busy = false;
  }
}
