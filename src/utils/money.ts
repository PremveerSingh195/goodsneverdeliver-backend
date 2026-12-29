/**
 * Converts a decimal currency value (e.g. 199.99 INR/USD) to integer minor units (paise/cents)
 * to avoid floating-point arithmetic errors across totals, coupons, and Razorpay charges.
 */
export function toMinorUnits(amount: number | string | { toString(): string }): number {
  const numeric = typeof amount === 'number' ? amount : Number(amount.toString());
  if (!Number.isFinite(numeric)) {
    throw new Error(`Invalid monetary amount: ${String(amount)}`);
  }
  return Math.round(numeric * 100);
}

export function fromMinorUnits(minorUnits: number): number {
  return Math.round(minorUnits) / 100;
}

export function roundCurrency(amount: number): number {
  return fromMinorUnits(toMinorUnits(amount));
}

export function decimalToNumber(value: { toString(): string } | number | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  return typeof value === 'number' ? value : Number(value.toString());
}
