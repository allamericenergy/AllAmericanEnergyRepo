const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = /\b(?:avg\.?\s*|average\s+)?temp(?:erature)?\b/i;
const center = word => (word.bbox.x0 + word.bbox.x1) / 2;
const linesOf = data => (data.blocks ?? []).flatMap(block =>
  (block.paragraphs ?? []).flatMap(paragraph => paragraph.lines ?? []));
const monthIndex = text => months.findIndex(month => month.toLowerCase() === text.replace(/[^a-z]/gi, '').toLowerCase());
const temperatureValue = text => {
  const match = /^([-+−]?\d{1,3}(?:\.\d+)?)\s*°?(?:[FC])?\.?$/i.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1].replace('−', '-'));
  return Number.isFinite(value) && value >= -100 && value <= 150 ? value : null;
};

export function temperatureSeriesFromOcr(data, pageNumber) {
  const lines = linesOf(data);
  const detections = [];
  for (const labelLine of lines.filter(line => label.test(line.text))) {
    const labelCenterY = (labelLine.bbox.y0 + labelLine.bbox.y1) / 2;
    // Sparse-page OCR may return the label and temperature values as separate
    // lines even though they share the same visual row. Rejoin by vertical position.
    const temperatureLines = lines.filter(line => {
      const lineCenterY = (line.bbox.y0 + line.bbox.y1) / 2;
      return Math.abs(lineCenterY - labelCenterY) <= 18;
    });
    const temperatureText = temperatureLines.map(line => line.text.trim()).join(' ');
    const unitMatch = temperatureText.match(/°\s*([FC])\b|\b(Fahrenheit|Celsius)\b/i);
    const unit = unitMatch ? (/^(F|Fahrenheit)$/i.test(unitMatch[1] ?? unitMatch[2]) ? '°F' : '°C') : null;
    for (const monthLine of lines) {
      const monthWords = monthLine.words ?? [];
      if (monthWords.length < 2 || monthWords.some(word => word.confidence < 60)) continue;
      const sequence = monthWords.map(word => monthIndex(word.text));
      if (sequence.some(month => month < 0)) continue;
      if (monthLine.bbox.y1 > labelLine.bbox.y0 || labelLine.bbox.y0 - monthLine.bbox.y1 > 120) continue;
      const forward = sequence.slice(1).every((month, index) => month === (sequence[index] + 1) % 12);
      const backward = sequence.slice(1).every((month, index) => month === (sequence[index] + 11) % 12);
      if (!forward && !backward) continue;
      const valueWords = temperatureLines.flatMap(line => line.words ?? []).map(word => ({ word, value: temperatureValue(word.text) }))
        .filter(item => item.value !== null && item.word.confidence >= 60);
      const values = monthWords.map((monthWord, index) => {
        const x = center(monthWord);
        const leftGap = index ? x - center(monthWords[index - 1]) : Infinity;
        const rightGap = index < monthWords.length - 1 ? center(monthWords[index + 1]) - x : Infinity;
        const tolerance = Math.min(leftGap, rightGap) * 0.4;
        const aligned = valueWords.filter(item => Math.abs(center(item.word) - x) <= tolerance);
        if (aligned.length !== 1) return { month: months[sequence[index]], value: null, unit, confidence: null };
        return { month: months[sequence[index]], value: aligned[0].value, unit, confidence: aligned[0].word.confidence };
      });
      const latestIndex = forward ? values.length - 1 : 0;
      if (values[latestIndex].value === null) continue;
      detections.push({ values, latest: values[latestIndex], source: {
        pageNumber, method: 'local-ocr-position-matching', text: temperatureText, monthRow: monthLine.text.trim(),
        column: latestIndex + 1, confidences: values.map(value => value.confidence)
      } });
    }
  }
  const unique = new Map(detections.map(item => [JSON.stringify(item.values.map(value => [value.month, value.value])), item]));
  return unique.size === 1 ? unique.values().next().value : null;
}
