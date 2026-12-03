// CCF and cubic metres are used by both gas and water utilities, so they
// cannot establish a bill type without a service label.
const rules = [
  ['Power', /\b(?:electric(?:ity)?|power)\s+(?:bill|service|usage|supply|delivery|charges?|consumption)\b|\b(?:kWh|MWh)\b/i],
  ['Gas', /\b(?:natural\s+gas|gas\s+(?:bill|service|usage|supply|delivery|charges?|consumption)|therms?)\b/i],
  ['Water', /\bwater\s+(?:bill|service|usage|supply|charges?|consumption)\b|\b(?:gallons?|aquarionwater\.com|themdc\.org)\b/i]
];

export function extractBillType(rows) {
  const matches = new Map();
  for (const row of rows) {
    for (const [type, pattern] of rules) {
      if (pattern.test(row.text) && !matches.has(type)) {
        matches.set(type, { pageNumber: row.pageNumber, text: row.text });
      }
    }
  }
  if (matches.size === 1) {
    const [value, source] = matches.entries().next().value;
    return { value, source };
  }
  return {
    value: null,
    issue: {
      field: 'billType',
      code: matches.size ? 'AMBIGUOUS' : 'NOT_FOUND',
      message: matches.size
        ? `Text indicates multiple bill types (${[...matches.keys()].join(', ')}); review the bill.`
        : 'Power, Gas, or Water could not be determined from the extracted text.'
    }
  };
}
