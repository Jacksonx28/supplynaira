// Deterministic floor check. No LLM, no randomness, no network.
// Given a quote, decide PAY or REFUSE purely from the numbers.

import { effectiveRate, formatUnits } from './amounts.js';
import { USDT, CNGN } from './config.js';

/**
 * @param {object} quote  Normalised quote: { takerPays, buyAmount, feeAmount? }
 *                        amounts in base units (string or bigint).
 * @param {number|string} floorRate  Minimum acceptable cNGN per 1 USDT.
 * @returns {{ verdict: 'PAY'|'REFUSE', effectiveRate: number, floorRate: number,
 *             reasons: string[], takerPaysUSDT: string, buyAmountCNGN: string }}
 */
export function checkFloor(quote, floorRate) {
  const floor = Number(floorRate);
  if (!Number.isFinite(floor) || floor <= 0) {
    throw new Error(`Floor rate must be a positive number, got "${floorRate}"`);
  }
  if (quote == null || quote.takerPays == null || quote.buyAmount == null) {
    throw new Error('Quote must carry takerPays and buyAmount');
  }

  const rate = effectiveRate({
    takerPays: quote.takerPays,
    buyAmount: quote.buyAmount,
    sellDecimals: USDT.decimals,
    buyDecimals: CNGN.decimals,
  });

  const reasons = [];
  let verdict;
  if (rate >= floor) {
    verdict = 'PAY';
    reasons.push(
      `Effective rate ${rate.toFixed(2)} cNGN/USDT meets floor ${floor.toFixed(2)}`
    );
  } else {
    verdict = 'REFUSE';
    reasons.push(
      `Effective rate ${rate.toFixed(2)} cNGN/USDT is below floor ${floor.toFixed(2)}`
    );
    const shortfallPct = ((floor - rate) / floor) * 100;
    reasons.push(`Shortfall: ${shortfallPct.toFixed(2)}% below the floor`);
  }

  return {
    verdict,
    effectiveRate: rate,
    floorRate: floor,
    reasons,
    takerPaysUSDT: formatUnits(BigInt(quote.takerPays), USDT.decimals),
    buyAmountCNGN: formatUnits(BigInt(quote.buyAmount), CNGN.decimals),
  };
}
