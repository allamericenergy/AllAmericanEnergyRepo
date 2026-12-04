const clean = (value) => String(value ?? '').trim();
const same = (a, b) => clean(a).toUpperCase() === clean(b).toUpperCase();

/**
 * When the bill gives a city but no state and/or zip, fill them in from a
 * city lookup. `lookup(city)` resolves to rows of { stateCode, stateName, zipCode }
 * (zipCode may be empty). A state is only filled when the city belongs to exactly
 * one state (or the bill's own state narrows it down); a city with several zip
 * codes gets the first one, with a note asking staff to check it.
 */
export async function fillLocationFromCity(result, lookup) {
  const { bill, fields, issues } = result;
  const city = clean(bill.city);
  if (!city || (bill.state && bill.zip)) return result;

  let rows;
  try { rows = await lookup(city); } catch { return result; }
  const billState = clean(bill.state);
  const candidates = (rows ?? []).filter((row) => !billState || same(row.stateCode, billState) || same(row.stateName, billState));
  if (!candidates.length) return result;

  const add = (key, value, confidence) => {
    bill[key] = value;
    fields.push({ key, value, page: null, confidence });
  };

  if (!billState) {
    const codes = [...new Set(candidates.map((row) => clean(row.stateCode)))];
    if (codes.length !== 1) {
      issues.push({ field: 'state', message: `State not found on the bill and "${city}" exists in ${codes.length} states (${codes.join(', ')}); enter it by hand.` });
      return result;
    }
    add('state', codes[0], 'medium');
    issues.push({ field: 'state', message: `State not found on the bill; ${codes[0]} was taken from the city "${city}".` });
  }

  if (!bill.zip) {
    const stateCode = clean(bill.state);
    const zips = [...new Set(candidates
      .filter((row) => same(row.stateCode, stateCode) || same(row.stateName, stateCode))
      .map((row) => clean(row.zipCode).slice(0, 5))
      .filter(Boolean))].sort();
    if (zips.length) {
      add('zip', zips[0], 'medium');
      issues.push({
        field: 'zip',
        message: zips.length === 1
          ? `Zip not found on the bill; ${zips[0]} was taken from the city "${city}".`
          : `Zip not found on the bill; "${city}" has ${zips.length} zip codes, so ${zips[0]} (the first) was used. Check it.`
      });
    }
  }

  result.missingFields = (result.requiredFields ?? []).filter((key) => !(key in bill));
  return result;
}
