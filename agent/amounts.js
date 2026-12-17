// Exact decimal <-> base-unit conversion using BigInt only.
// Both USDT and cNGN use 6 decimals on Celo, but nothing here hard-codes
// 6: the decimals are always passed in, and tests cover the 6-dp path.

/**
 * Parse a human decimal string like "1441.57" into base units (bigint).
 * Rejects negatives, exponent notation, and more fractional digits
 * than the token supports.
 */
export function parseUnits(value, decimals) {
  if (typeof value !== 'string') value = String(value);
  const s = value.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) {
    throw new Error(`Invalid decimal amount: "${value}"`);
  }
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) {
    throw new Error(
      `Amount "${value}" has more than ${decimals} decimal places`
    );
  }
  const fracPadded = frac.padEnd(decimals, '0');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fracPadded || '0');
}

/** Format base units (bigint) back to a plain decimal string. */
export function formatUnits(units, decimals) {
  const u = BigInt(units);
  const base = 10n ** BigInt(decimals);
  const whole = u / base;
  const frac = u % base;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole.toString()}.${fracStr}`;
}

/**
 * Effective rate in cNGN per 1 USDT, as a JS number with full precision
 * carried through BigInt division first (scaled by 1e6, then divided).
 * rate = buyAmount / takerPays, both in their own base units.
 */
export function effectiveRate({ takerPays, buyAmount, sellDecimals, buyDecimals }) {
  const pays = BigInt(takerPays);
  const buys = BigInt(buyAmount);
  if (pays <= 0n) throw new Error('takerPays must be positive');
  if (buys < 0n) throw new Error('buyAmount must not be negative');
  // Normalise both to whole-token amounts scaled by 1e6:
  // rate = (buys / 10^buyDecimals) / (pays / 10^sellDecimals)
  const SCALE = 1_000_000n;
  const numerator = buys * 10n ** BigInt(sellDecimals) * SCALE;
  const denominator = pays * 10n ** BigInt(buyDecimals);
  const scaled = numerator / denominator; // integer, rate * 1e6
  return Number(scaled) / 1e6;
}
