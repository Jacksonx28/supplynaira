/** Illustrative preview data only. These are not live rates or executable quotes. */
export const DEMO_RATES = Object.freeze({ USDC: 1612.5, USDT: 1610.5 });

export type Asset = 'USDC' | 'USDT';
export type Direction = 'sell' | 'buy';

export interface Quote {
  direction: Direction;
  asset: Asset;
  input: number;
  rate: number;
  /** Illustrative 0.5% fee, expressed in the input currency. */
  fee: number;
  output: number;
}

const LIMITS = {
  sell: { min: 10, max: 100000, label: 'USD' },
  buy: { min: 15000, max: 100000000, label: 'naira' },
} as const;

/** Validate the preview amount without accepting exponent notation or partial input. */
export function getAmountError(amount: string, direction: Direction): string | null {
  if (amount === '') return 'Enter an amount to see your estimate.';
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    return 'Enter a number with up to 2 decimal places.';
  }

  const input = Number(amount);
  const { min, max, label } = LIMITS[direction];
  if (!Number.isFinite(input) || input > max) {
    return `The preview supports up to ${max.toLocaleString('en-US')} ${label}.`;
  }
  if (input < min) {
    return `Enter at least ${min.toLocaleString('en-US')} ${label} for this preview.`;
  }
  return null;
}

/** Calculate an illustrative estimate. No funds move and no rate is locked. */
export function calculateQuote(
  amount: string,
  direction: Direction,
  asset: Asset,
): Quote | null {
  if (getAmountError(amount, direction)) return null;
  const input = Number(amount);
  const rate = DEMO_RATES[asset];
  const fee = input * 0.005;
  const net = input - fee;

  return {
    direction,
    asset,
    input,
    rate,
    fee,
    output: direction === 'sell' ? net * rate : net / rate,
  };
}
