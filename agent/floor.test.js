import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFloor } from './floor.js';
import { parseUnits, formatUnits, effectiveRate } from './amounts.js';
import { USDT, CNGN } from './config.js';

// Mocked quote matching the live preview shape observed 27 Nov 2026:
// exact-out 1,441.57 cNGN costs 1.000834 USDT (fee-inclusive).
const MOCK_QUOTE = {
  takerPays: '1000834', // 1.000834 USDT, 6 dp
  buyAmount: '1441570000', // 1,441.57 cNGN, 6 dp
  feeAmount: '200',
};

test('pay case: rate above floor returns PAY', () => {
  const v = checkFloor(MOCK_QUOTE, 1400);
  assert.equal(v.verdict, 'PAY');
  assert.ok(v.effectiveRate > 1400);
  assert.equal(v.takerPaysUSDT, '1.000834');
  assert.equal(v.buyAmountCNGN, '1441.57');
});

test('refuse case: floor above market rate returns REFUSE with reasons', () => {
  const v = checkFloor(MOCK_QUOTE, 2000);
  assert.equal(v.verdict, 'REFUSE');
  assert.ok(v.reasons.some((r) => r.includes('below floor')));
  assert.ok(v.reasons.some((r) => r.includes('Shortfall')));
});

test('boundary: floor exactly at effective rate returns PAY', () => {
  const rate = effectiveRate({
    takerPays: MOCK_QUOTE.takerPays,
    buyAmount: MOCK_QUOTE.buyAmount,
    sellDecimals: USDT.decimals,
    buyDecimals: CNGN.decimals,
  });
  const v = checkFloor(MOCK_QUOTE, Math.floor(rate * 100) / 100);
  assert.equal(v.verdict, 'PAY');
});

test('exact-out math: effective rate = buyAmount / takerPays', () => {
  // 7,207.83 cNGN for exactly 5 USDT -> 1441.566
  const rate = effectiveRate({
    takerPays: '5000000',
    buyAmount: '7207830000',
    sellDecimals: 6,
    buyDecimals: 6,
  });
  assert.ok(Math.abs(rate - 1441.566) < 0.001, `got ${rate}`);
});

test('6-decimal handling: parse and format round-trip', () => {
  assert.equal(parseUnits('1.000834', USDT.decimals), 1000834n);
  assert.equal(parseUnits('1441.57', CNGN.decimals), 1441570000n);
  assert.equal(parseUnits('5', 6), 5000000n);
  assert.equal(parseUnits('0.000001', 6), 1n);
  assert.equal(formatUnits(1000834n, 6), '1.000834');
  assert.equal(formatUnits(1441570000n, 6), '1441.57');
  assert.equal(formatUnits(5000000n, 6), '5');
});

test('parseUnits rejects too many decimals and junk', () => {
  assert.throws(() => parseUnits('1.0000001', 6), /more than 6 decimal/);
  assert.throws(() => parseUnits('-5', 6), /Invalid decimal/);
  assert.throws(() => parseUnits('1e3', 6), /Invalid decimal/);
});

test('checkFloor rejects a non-positive floor and a malformed quote', () => {
  assert.throws(() => checkFloor(MOCK_QUOTE, 0), /positive number/);
  assert.throws(() => checkFloor(MOCK_QUOTE, -10), /positive number/);
  assert.throws(() => checkFloor({}, 1400), /takerPays and buyAmount/);
});

test('decimals are honoured, not hard-coded: 18-dp sell token', () => {
  // 1 whole 18-dp token paying for 1440 cNGN (6 dp) -> rate 1440
  const rate = effectiveRate({
    takerPays: '1000000000000000000',
    buyAmount: '1440000000',
    sellDecimals: 18,
    buyDecimals: 6,
  });
  assert.ok(Math.abs(rate - 1440) < 0.001, `got ${rate}`);
});
