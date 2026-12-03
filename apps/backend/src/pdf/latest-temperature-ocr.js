const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = /\b(?:avg\.?\s*|average\s+)?temp(?:erature)?\b/i;
const center = word => (word.bbox.x0 + word.bbox.x1) / 2;

export function latestTemperatureFromOcr(data, pageNumber) {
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

