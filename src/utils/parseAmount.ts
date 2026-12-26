/**
 * Parse a bank amount in either Swedish ("-1 234,50") or English ("-1,234.50") format.
 * The last "," or "." is the decimal mark when one or two digits follow it;
 * every other separator is a thousands separator.
 */
export function parseAmount(raw: string | undefined): number {
  if (!raw) return NaN;
  const cleaned = raw.replace(/\u2212/g, '-').replace(/[^0-9.,-]/g, '');
  const decimal = cleaned.match(/[.,](\d{1,2})$/);
  const integer = (decimal ? cleaned.slice(0, decimal.index) : cleaned).replace(/[.,]/g, '');
  return parseFloat(decimal ? `${integer}.${decimal[1]}` : integer);
}
