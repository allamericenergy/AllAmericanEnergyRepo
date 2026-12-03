/* import { createWorker } from 'tesseract.js';
import english from '@tesseract.js-data/eng';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = /\b(?:avg\.?\s*|average\s+)?temp(?:erature)?\b/i;
const center = word => (word.bbox.x0 + word.bbox.x1) / 2;

export function temperatureFromOcr(data, pageNumber) {
  const lines = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
  const candidates = [];
  for (const line of lines.filter(line => label.test(line.text))) {
    for (const monthLine of lines) {
      const words = monthLine.words;
      if (words.length < 2 || words.some(word => word.confidence < 60)) continue;
      const sequence = words.map(word => months.findIndex(month => month.toLowerCase() === word.text.toLowerCase()));
      if (sequence.some(month => month < 0)) continue;
      if (monthLine.bbox.y1 > line.bbox.y0 || line.bbox.y0 - monthLine.bbox.y1 > 120) continue;
      const forward = sequence.slice(1).every((month, i) => month === (sequence[i] + 1) % 12);
      const backward = sequence.slice(1).every((month, i) => month === (sequence[i] + 11) % 12);
      if (!forward && !backward) continue;
      const column = forward ? words.length - 1 : 0;
      const target = words[column];
      const neighbor = words[column === 0 ? 1 : column - 1];
      const tolerance = Math.abs(center(target) - center(neighbor)) / 3;
      const values = line.words.filter(word => Math.abs(center(word) - center(target)) < tolerance);
      if (values.length !== 1) continue;
      const valueWord = values[0];
      const match = /^([-+−]?\d{1,3}(?:\.\d+)?)°?$/.exec(valueWord.text);
      if (!match || valueWord.confidence < 60) continue;
      const value = Number(match[1].replace('−', '-'));
      if (value < -100 || value > 150) continue;
      const unitMatch = line.text.match(/°\s*([FC])\b|\b(Fahrenheit|Celsius)\b/i);
      candidates.push({ value: { month: months[sequence[column]], value,
        unit: unitMatch ? (/^(F|Fahrenheit)$/i.test(unitMatch[1] ?? unitMatch[2]) ? '°F' : '°C') : null },
      source: { pageNumber, method: 'local-ocr', text: line.text.trim(), monthRow: monthLine.text.trim(),
        column: column + 1, confidence: valueWord.confidence } });
    }
  }
  const unique = new Map(candidates.map(candidate => [JSON.stringify(candidate.value), candidate]));
  return unique.size === 1 ? unique.values().next().value : null;
}

// Limit CPU/memory pressure from concurrent uploads. A busy fallback leaves a
// review note; it never prevents the ordinary bill fields from being returned.
let busy = false;
export async function addTemperatureOcr(parser, rows, structured) {
  if (structured.bill.temperature != null) return;
  const anchors = rows.filter(row => label.test(row.text) && Number.isFinite(row.y)
    && rows.some(other => other.pageNumber === row.pageNumber && /usage\s+history/i.test(other.text)));
  if (!anchors.length) return;
  let worker;
  let timer;
  let expired = false;
  const unavailable = () => {
    structured.extraction.issues.push({ field: 'temperature', code: 'OCR_UNAVAILABLE',
      message: 'Temperature OCR could not complete. Retry extraction or review the history graph.' });
    structured.extraction.status = 'needs_review';
  };
  if (busy) { unavailable(); return; }
  busy = true;
  try {
    const work = async () => {
      worker = await createWorker('eng', 1, { langPath: english.langPath, gzip: true, cacheMethod: 'none' });
      await worker.setParameters({ tessedit_pageseg_mode: '6' });
      const results = [];
      for (const anchor of anchors.slice(0, 3)) {
        const shot = (await parser.getScreenshot({ partial: [anchor.pageNumber], desiredWidth: 2448, imageBuffer: true })).pages[0];
        const scale = shot.scale;
        const left = Math.max(0, Math.floor(((anchor.cells?.[0]?.x ?? 0) - 5) * scale));
        const top = Math.max(0, Math.floor((anchor.y - 25) * scale));
        const rectangle = { left, top, width: Math.min(Math.floor(shot.width / 2), shot.width - left),
          height: Math.min(Math.ceil(32 * scale), shot.height - top) };
        const { data } = await worker.recognize(shot.data, { rectangle }, { text: true, blocks: true });
        const result = temperatureFromOcr(data, anchor.pageNumber);
        if (result) results.push(result);
      }
      const unique = new Map(results.map(result => [JSON.stringify(result.value), result]));
      if (unique.size !== 1 || anchors.length > 3) return;
      const result = unique.values().next().value;
      structured.bill.temperature = result.value;
      structured.extraction.sources.temperature = result.source;
      structured.extraction.issues = structured.extraction.issues.filter(issue => issue.field !== 'temperature');
      structured.extraction.status = structured.extraction.issues.length ? 'needs_review' : 'complete';
    };
    await Promise.race([work(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('OCR timeout')), 60000);
    })]);
  } catch {
    unavailable();
  } finally {
    clearTimeout(timer);
    if (worker) await worker.terminate();
    busy = false;
  }
}
 */



import { latestTemperatureFromOcr } from './latest-temperature-ocr.js';
import { createWorker } from 'tesseract.js';
import english from '@tesseract.js-data/eng';

const months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const label =
  /\b(?:average\s+|avg\.?\s+)?temp(?:erature)?s?\b\.?/i;

const centerX = word => (word.bbox.x0 + word.bbox.x1) / 2;
const centerY = word => (word.bbox.y0 + word.bbox.y1) / 2;

const monthIndex = text => {
  const normalized = text.replace(/[^a-z]/gi, '').toLowerCase();

  return months.findIndex(
    month => month.toLowerCase() === normalized
  );
};

const parseTemperature = text => {
  const match = /^([-+−]?\d{1,3}(?:\.\d+)?)\s*°?[FC]?\.?$/i.exec(
    text.trim()
  );

  if (!match) return null;

  const value = Number(match[1].replace('−', '-'));

  return Number.isFinite(value) && value >= -100 && value <= 150
    ? value
    : null;
};

const flattenLines = data =>
  (data.blocks ?? []).flatMap(block =>
    (block.paragraphs ?? []).flatMap(paragraph =>
      paragraph.lines ?? []
    )
  );

/**
 * Extract monthly temperatures from a gas-usage history chart.
 * The chart typically displays month labels and temperatures
 * above the "Average Temperature" axis label.
 */
export function temperatureFromOcr(data, pageNumber) {
  const lines = flattenLines(data);
  const words = lines.flatMap(line =>
    (line.words ?? []).map(word => ({
      ...word,
      lineText: line.text,
    }))
  );

  const labelLines = lines.filter(line => label.test(line.text));

  if (!labelLines.length) return null;

  const results = [];

  for (const labelLine of labelLines) {
    const labelY = (labelLine.bbox.y0 + labelLine.bbox.y1) / 2;

    // Find month labels immediately above "Average Temperature".
    const monthWords = words.filter(word => {
      const index = monthIndex(word.text);
      const y = centerY(word);

      return (
        index >= 0 &&
        word.confidence >= 45 &&
        y < labelY &&
        labelY - y <= 100
      );
    });

    for (const monthWord of monthWords) {
      const index = monthIndex(monthWord.text);
      const monthX = centerX(monthWord);
      const monthY = centerY(monthWord);

      // Find the closest numeric temperature near this month.
      const candidates = words
        .map(word => {
          const value = parseTemperature(word.text);

          if (value === null || word.confidence < 45) {
            return null;
          }

          const dx = Math.abs(centerX(word) - monthX);
          const dy = Math.abs(centerY(word) - monthY);

          // Allow vertically stacked or same-row OCR labels.
          if (dx > 65 || dy > 45) return null;

          return {
            word,
            value,
            distance: dx + dy * 1.5,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.distance - b.distance);

      if (!candidates.length) continue;

      const best = candidates[0];

      // Reject ambiguous matches when two values are equally close.
      if (
        candidates.length > 1 &&
        Math.abs(candidates[1].distance - best.distance) < 3
      ) {
        continue;
      }

      const unitMatch = (
        `${monthWord.text} ${best.word.text} ${labelLine.text}`
      ).match(/°\s*([FC])\b|\b(Fahrenheit|Celsius)\b/i);

      const unit = unitMatch
        ? (/^(F|Fahrenheit)$/i.test(
            unitMatch[1] ?? unitMatch[2]
          )
            ? '°F'
            : '°C')
        : null;

      results.push({
        month: months[index],
        value: best.value,
        unit,
        confidence: Math.min(
          monthWord.confidence,
          best.word.confidence
        ),
        x: monthX,
      });
    }
  }

  // Remove duplicate detections of the same month at the same position.
  const unique = new Map();

  for (const result of results) {
    const key = `${result.month}:${Math.round(result.x / 10)}`;

    if (
      !unique.has(key) ||
      result.confidence > unique.get(key).confidence
    ) {
      unique.set(key, result);
    }
  }

  const temperatures = [...unique.values()]
    .sort((a, b) => a.x - b.x)
    .map(({ month, value, unit, confidence }) => ({
      month,
      value,
      unit,
      confidence,
    }));

  // A chart history should contain multiple monthly values.
  if (temperatures.length < 2) return null;

  return {
    value: temperatures,
    source: {
      pageNumber,
      method: 'local-ocr',
      text: labelLines.map(line => line.text.trim()).join(' | '),
      count: temperatures.length,
    },
  };
}

// Prevent concurrent OCR jobs from consuming excessive resources.
let busy = false;

export async function addTemperatureOcr(parser, rows, structured) {
  if (
    structured.bill.temperature != null
  ) {
    return;
  }

  const anchors = rows.filter(row =>
    label.test(row.text) &&
    Number.isFinite(row.y) &&
    rows.some(
      other =>
        other.pageNumber === row.pageNumber &&
        /usage\s+history/i.test(other.text)
    )
  );

  if (!anchors.length) return;

  let worker;
  let timer;

  let expired = false;
  const unavailable = () => {
    structured.extraction.issues.push({
      field: 'temperature',
      code: 'OCR_UNAVAILABLE',
      message:
        'Temperature OCR could not complete. Retry extraction or review the usage history chart.',
    });

    structured.extraction.status = 'needs_review';
  };

  if (busy) {
    unavailable();
    return;
  }

  busy = true;

  try {
    const work = async () => {
      worker = await createWorker('eng', 1, {
        langPath: english.langPath,
        gzip: true,
        cacheMethod: 'none',
      });
      if (expired) { await worker.terminate(); return; }

      await worker.setParameters({
        tessedit_pageseg_mode: '6',
      });

      const results = [];

      for (const anchor of anchors.slice(0, 3)) {
        const shot = (
          await parser.getScreenshot({
            partial: [anchor.pageNumber],
            desiredWidth: 2448,
            imageBuffer: true,
          })
        ).pages[0];
        if (expired) return;

        const scale = shot.scale || 1;

        // Include the month/temperature row and the label beneath it.
        const left = Math.max(0, Math.floor(((anchor.cells?.[0]?.x ?? 0) - 5) * scale));
        const top = Math.max(
          0,
          Math.floor((anchor.y - 25) * scale)
        );

        const rectangle = {
          left,
          top,
          width: Math.min(Math.floor(shot.width / 2), shot.width - left),
          height: Math.min(
            Math.ceil(32 * scale),
            shot.height - top
          ),
        };

        if (rectangle.height <= 0) continue;

        const { data } = await worker.recognize(
          shot.data,
          { rectangle },
          { text: true, blocks: true }
        );
        if (expired) return;

        const result = latestTemperatureFromOcr(
          data,
          anchor.pageNumber
        );

        if (result) results.push(result);
      }

      // Require successful results to agree when multiple charts
      // or anchors are detected.
      if (!results.length) {
        unavailable();
        return;
      }

      const signatures = results.map(result =>
        JSON.stringify(
          result.value
        )
      );

      const uniqueSignatures = new Set(signatures);

      if (
        uniqueSignatures.size !== 1 ||
        anchors.length > 3
      ) {
        unavailable();
        return;
      }

      const result = results[0];

      structured.bill.temperature = result.value;
      structured.extraction.sources.temperature =
        result.source;

      structured.extraction.issues =
        structured.extraction.issues.filter(
          issue =>
            issue.field !== 'temperature'
        );

      structured.extraction.status =
        structured.extraction.issues.length
          ? 'needs_review'
          : 'complete';
    };

    await Promise.race([
      work(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => { expired = true; reject(new Error('OCR timeout')); },
          60000
        );
      }),
    ]);
  } catch {
    unavailable();
  } finally {
    clearTimeout(timer);

    if (worker) {
      await worker.terminate().catch(() => {});
    }

    busy = false;
  }
}
