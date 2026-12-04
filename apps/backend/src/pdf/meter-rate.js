const clean = (value) => String(value ?? '').trim();
const alnum = (value) => clean(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
// "Ameren Illinois" matches "AMEREN ILLINOIS COMPANY"; short names must match exactly.
const sameUtility = (billUtility, name) => {
  const a = alnum(billUtility);
  const b = alnum(name);
  if (!a || !b) return false;
  return a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)));
};

/**
 * When the bill has no rate, take the rate already set on the customer's meters
 * for this account number and utility. `lookup(accountNumber)` resolves to rows of
 * { utility, meter, rate } (rate is the rate name). A rate is only filled when
 * the matching meters agree on one; otherwise a note asks staff to choose.
 */
export async function fillRateFromMeters(result, lookup) {
  const { bill, fields, issues } = result;
  const account = alnum(bill.accountNumber);
  if (clean(bill.rate) || !account) return result;

  let rows;
  try { rows = await lookup(account); } catch { return result; }
  let matches = (rows ?? []).filter((row) => clean(row.rate));
  if (clean(bill.utility)) matches = matches.filter((row) => sameUtility(bill.utility, row.utility));
  if (!matches.length) return result;

  const meter = alnum(bill.meter);
  const sameMeter = meter ? matches.filter((row) => alnum(row.meter) === meter) : [];
  if (sameMeter.length) matches = sameMeter;

  const rates = [...new Set(matches.map((row) => clean(row.rate)))];
  if (rates.length !== 1) {
    issues.push({ field: 'rate', message: `Rate not found on the bill and account ${bill.accountNumber} has ${rates.length} different rates on its meters (${rates.join('; ')}); choose one.` });
    return result;
  }
  bill.rate = rates[0];
  fields.push({ key: 'rate', value: rates[0], page: null, confidence: 'medium' });
  issues.push({ field: 'rate', message: `Rate not found on the bill; "${rates[0]}" was taken from the meters of account ${bill.accountNumber}${clean(bill.utility) ? ` (${bill.utility})` : ''}.` });
  result.missingFields = (result.requiredFields ?? []).filter((key) => !(key in bill));
  return result;
}
