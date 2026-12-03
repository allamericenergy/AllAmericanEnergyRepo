/* const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthNumber = token => months.findIndex(month => month.toLowerCase() === token.replace(/\.$/, '').toLowerCase());
const temperatureLabel = /\b(?:average\s+|avg\.?\s+)?temp(?:erature)?s?\b\.?/i;

// Read printed temperature series, never graph-axis ticks or the usage series.
export function extractLatestTemperature(rows) {
  const candidates = [];
  let found = false;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!temperatureLabel.test(row.text)) continue;
    found = true;
    const nearby = rows.slice(Math.max(0, index - 4), index + 5)
      .filter(other => other.pageNumber === row.pageNumber);
    const monthRows = nearby.map(other => ({ row: other, months: other.text.trim().split(/\s+/).map(monthNumber) }))
      .filter(item => item.months.length >= 2 && item.months.every(month => month >= 0));
    if (monthRows.length !== 1) continue;
    const sequence = monthRows[0].months;
    const forward = sequence.slice(1).every((month, i) => month === (sequence[i] + 1) % 12);
    const backward = sequence.slice(1).every((month, i) => month === (sequence[i] + 11) % 12);
    if (!forward && !backward) continue;
    const unitMatch = row.text.match(/°\s*([FC])\b|\b(Fahrenheit|Celsius)\b|\(([FC])\)/i);
    const unit = unitMatch ? (/^(?:F|Fahrenheit)$/i.test(unitMatch[1] ?? unitMatch[2] ?? unitMatch[3]) ? '°F' : '°C') : null;
    let text = row.text.replace(temperatureLabel, '').replace(/°\s*[FC]\b|\b(?:Fahrenheit|Celsius)\b|\([FC]\)/gi, '').replace(/^[\s:()]+/, '').trim();
    let valueRow = row;
    // Some PDFs place the series label on its own line. Only accept the
    // immediately following numeric row, optionally after the month header.
    if (!text) {
      let next = index + 1;
      if (rows[next] === monthRows[0].row) next++;
      if (rows[next]?.pageNumber !== row.pageNumber) continue;
      valueRow = rows[next];
      text = valueRow.text.trim();
    }
    const tokens = text.split(/\s+/);
    if (tokens.length !== sequence.length || !tokens.every(token => /^[-+−]?\d+(?:\.\d+)?°?$/.test(token))) continue;
    const column = forward ? sequence.length - 1 : 0;
    candidates.push({ value: { month: months[sequence[column]], value: Number(tokens[column].replace('−', '-').replace('°', '')), unit },
      source: { pageNumber: row.pageNumber, text: row.text, valueRow: valueRow.text, monthRow: monthRows[0].row.text, column: column + 1 } });
  }
  const unique = new Map(candidates.map(candidate => [JSON.stringify(candidate.value), candidate]));
  if (unique.size === 1) return unique.values().next().value;
  return { value: null, ...(found ? { issue: { field: 'temperature', code: unique.size ? 'AMBIGUOUS' : 'NOT_FOUND',
    message: 'Latest history temperature could not be determined reliably from printed month and temperature values; review the graph.' } } : {}) };
}
 */




const months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const monthNumber = token =>
  months.findIndex(
    month =>
      month.toLowerCase() ===
      token.replace(/[.,:]$/, '').toLowerCase()
  );

const temperatureLabel =
  /\b(?:average\s+|avg\.?\s+)?temp(?:erature)?s?\b\.?/i;

const parseTemperature = token => {
  const match = /^([-+−]?\d{1,3}(?:\.\d+)?)\s*°?([FC])?\.?$/i.exec(
    token.trim()
  );

  if (!match) return null;

  const value = Number(match[1].replace('−', '-'));

  if (!Number.isFinite(value) || value < -100 || value > 150) {
    return null;
  }

  return {
    value,
    unit: match[2]
      ? match[2].toUpperCase() === 'F' ? '°F' : '°C'
      : null
  };
};

const tokensOf = text => text.trim().split(/\s+/).filter(Boolean);

const getMonthSequence = text => {
  const tokens = tokensOf(text);
  const sequence = tokens.map(monthNumber);

  if (tokens.length < 2 || sequence.some(month => month < 0)) {
    return null;
  }

  const forward = sequence.slice(1).every(
    (month, i) => month === (sequence[i] + 1) % 12
  );

  const backward = sequence.slice(1).every(
    (month, i) => month === (sequence[i] + 11) % 12
  );

  if (!forward && !backward) return null;

  return { tokens, sequence, forward, backward };
};

// Read printed temperature series, never graph-axis ticks or bar heights.
export function extractLatestTemperature(rows) {
  const candidates = [];
  let foundLabel = false;

  for (let index = 0; index < rows.length; index++) {
    const labelRow = rows[index];

    if (!temperatureLabel.test(labelRow.text)) continue;
    foundLabel = true;

    const nearby = rows
      .map((row, rowIndex) => ({ row, rowIndex }))
      .filter(({ row, rowIndex }) =>
        row.pageNumber === labelRow.pageNumber &&
        Math.abs(rowIndex - index) <= 5
      );

    // Find the printed sequence of month labels near the temperature label.
    const monthRows = nearby
      .map(item => ({
        ...item,
        parsed: getMonthSequence(item.row.text)
      }))
      .filter(item => item.parsed !== null);

    for (const monthItem of monthRows) {
      const { row: monthRow, rowIndex: monthRowIndex, parsed } = monthItem;
      const { sequence, forward, backward } = parsed;

      // Find a nearby row containing one numeric temperature per month.
      // Search both above and below the month row because chart layouts vary.
      const valueRows = nearby
        .map(item => ({ ...item, row: { ...item.row, text: item.row.text
          .replace(temperatureLabel, '')
          .replace(/°\s*[FC]\b|\b(?:Fahrenheit|Celsius)\b|\([FC]\)/gi, '')
          .replace(/^[\s:()]+/, '').trim() } }))
        .filter(({ row, rowIndex: valueRowIndex }) => {
          if (valueRowIndex === monthRowIndex) return false;
          // Prefer explicitly labelled values or the row immediately after
          // the label/header. Else require degree marks to avoid usage totals.
          const directlyAfterLabel = valueRowIndex === index + 1
            || (monthRowIndex === index + 1 && valueRowIndex === index + 2);
          if (valueRowIndex !== index && !directlyAfterLabel && !row.text.includes('°')) return false;

          const tokens = tokensOf(row.text);

          if (tokens.length !== sequence.length) return false;

          return tokens.every(token => parseTemperature(token) !== null);
        })
        .map(item => ({
          ...item,
          distance: Math.abs(item.rowIndex - monthRowIndex)
        }))
        .sort((a, b) => a.distance - b.distance);

      if (!valueRows.length) continue;

      // If equally close numeric rows disagree, do not guess.
      const nearestDistance = valueRows[0].distance;
      const nearestRows = valueRows.filter(
        item => item.distance === nearestDistance
      );

      const parsedRows = nearestRows.map(({ row }) => {
        const values = tokensOf(row.text).map(parseTemperature);

        return {
          row,
          values,
          signature: JSON.stringify(
            values.map(item => item.value)
          )
        };
      });

      const distinctSeries = new Set(
        parsedRows.map(item => item.signature)
      );

      if (distinctSeries.size !== 1) continue;

      const { row: valueRow, values } = parsedRows[0];

      // In chronological ascending order, the final column is latest.
      // In descending order, the first column is latest.
      const column = forward
        ? sequence.length - 1
        : backward
          ? 0
          : -1;

      if (column < 0) continue;

      const temperature = values[column];

      // The chart may print a unit in a nearby label or numeric token.
      // Do not assume Fahrenheit if the source does not specify a unit.
      const unitText = [
        labelRow.text,
        monthRow.text,
        valueRow.text
      ].join(' ');

      const unitMatch = unitText.match(
        /°\s*([FC])\b|\b(Fahrenheit|Celsius)\b|\(([FC])\)/i
      );

      const unit = unitMatch
        ? /^(?:F|Fahrenheit)$/i.test(
            unitMatch[1] ?? unitMatch[2] ?? unitMatch[3]
          )
          ? '°F'
          : '°C'
        : temperature.unit;

      candidates.push({
        value: {
          month: months[sequence[column]],
          value: temperature.value,
          unit
        },
        source: {
          pageNumber: labelRow.pageNumber,
          method: 'printed-temperature-series',
          text: labelRow.text.trim(),
          monthRow: monthRow.text.trim(),
          valueRow: valueRow.text.trim(),
          column: column + 1
        }
      });
    }
  }

  // Return only if every valid detection agrees.
  const unique = new Map(
    candidates.map(candidate => [
      JSON.stringify(candidate.value),
      candidate
    ])
  );

  if (unique.size === 1) {
    return unique.values().next().value;
  }

  return {
    value: null,
    ...(foundLabel
      ? {
          issue: {
            field: 'temperature',
            code: unique.size ? 'AMBIGUOUS' : 'NOT_FOUND',
            message:
              'Latest history temperature could not be determined reliably from the printed month and temperature rows. Review the graph.'
          }
        }
      : {})
  };
}
