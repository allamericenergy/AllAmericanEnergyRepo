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
  for (const row of rows.filter(row => /usage\s+history/i.test(row.text) && Number.isFinite(row.y))) {
    if (pagesWithLabel.has(row.pageNumber)) continue;
    regions.push({ pageNumber: row.pageNumber, x: row.cells?.[0]?.x ?? 0, y: row.y + 120, height: 58, psm: '6', detectedBy: 'usage-history-chart' });
  }
  if (!regions.length) {
    for (let pageNumber = 1; pageNumber <= Math.min(pageCount, 3); pageNumber++) {
      regions.push({ pageNumber, x: 0, y: 100, height: 310, psm: '11', detectedBy: 'rendered-page-chart-scan' });
    }
  }
  return regions;
}

function unavailable(message) {
  return { temperature: null, temperatureHistory: null, source: null,
    issues: [{ field: 'temperature', code: 'OCR_UNAVAILABLE', message }] };
}

export async function extractChartTemperature(parser, rows, pageCount = 0) {
  const regions = temperatureOcrRegions(rows, pageCount);
  if (!regions.length) return null;
  if (busy) return unavailable('Temperature OCR is busy. Retry extraction or review the Usage History graph.');
  busy = true;
  let worker;
  try {
    worker = await createWorker('eng', 1, { langPath: english.langPath, gzip: true, cacheMethod: 'none' });
    const results = [];
    for (const region of regions.slice(0, 3)) {
      await worker.setParameters({ tessedit_pageseg_mode: region.psm });
      // Render at high resolution before cropping so small scanned labels remain legible.
      // Financial extraction never uses this image pass.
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
      return unavailable('Temperature OCR could not align the months and temperatures reliably. Review the Usage History graph.');
    }
    const result = unique.values().next().value;
    const unreadable = result.values.filter(value => value.value === null).map(value => value.month);
    return {
      temperature: { month: result.latest.month, value: result.latest.value, unit: result.latest.unit },
      temperatureHistory: result.values.map(({ month, value, unit }) => ({ month, value, unit })),
      source: result.source,
      issues: unreadable.length ? [{ field: 'temperatureHistory', code: 'PARTIAL_OCR',
        message: `Temperature OCR could not confidently read: ${unreadable.join(', ')}.` }] : [],
    };
  } catch {
    return unavailable('Temperature OCR could not complete. Retry extraction or review the Usage History graph.');
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    busy = false;
  }
}

export function mergeChartTemperature(structured, chart) {
  if (!chart) return structured;
  const issues = structured.extraction.issues
    .filter(item => item.field !== 'temperature' && item.field !== 'temperatureHistory')
    .concat(chart.issues ?? []);
  const sources = { ...structured.extraction.sources };
  if (chart.source && chart.temperature) sources.temperature = chart.source;
  if (chart.source && chart.temperatureHistory) sources.temperatureHistory = chart.source;
  return {
    ...structured,
    bill: { ...structured.bill, temperature: chart.temperature, temperatureHistory: chart.temperatureHistory },
    extraction: { ...structured.extraction, sources, issues, status: issues.length ? 'needs_review' : 'complete' },
  };
}
