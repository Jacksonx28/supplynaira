import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateQuote, getAmountError, DEMO_RATES } from './quote.ts';

// All amounts, fees, limits, and rates in these tests are illustrative preview data.
test('selling deducts the input fee before converting to naira', () => {
  assert.deepEqual(calculateQuote('250', 'sell', 'USDC'), {
    direction: 'sell', asset: 'USDC', input: 250, rate: 1612.5,
    fee: 1.25, output: 401109.375,
  });
});

test('buying deducts a naira fee and divides by the selected asset rate', () => {
  const quote = calculateQuote('100000', 'buy', 'USDT');
  assert.equal(quote.direction, 'buy');
  assert.equal(quote.asset, 'USDT');
  assert.equal(quote.fee, 500);
  assert.equal(quote.rate, DEMO_RATES.USDT);
  assert.equal(quote.output, 99500 / 1610.5);
});

test('accepts both inclusive limits in each direction', () => {
  for (const [direction, amounts] of [
    ['sell', ['10', '10.00', '100000']],
    ['buy', ['15000', '15000.00', '100000000']],
  ]) {
    for (const amount of amounts) {
      assert.equal(getAmountError(amount, direction), null);
      assert.ok(calculateQuote(amount, direction, 'USDC'));
    }
  }
});

test('rejects values immediately outside each direction limit', () => {
  for (const [direction, amounts] of [
    ['sell', ['9.99', '100000.01']],
    ['buy', ['14999.99', '100000000.01']],
  ]) {
    for (const amount of amounts) {
      assert.equal(typeof getAmountError(amount, direction), 'string');
      assert.equal(calculateQuote(amount, direction, 'USDT'), null);
    }
  }
});

test('rejects malformed input rather than parsing a partial or exponent value', () => {
  for (const amount of [
    '', ' ', ' 250', '250 ', '1,000', '1e3', '-50', '+50', '.50',
    '50.', '50.001', '50usd', 'Infinity', 'NaN', '10\n', '0x100',
    '9'.repeat(400),
  ]) {
    assert.equal(typeof getAmountError(amount, 'sell'), 'string', amount);
    assert.equal(calculateQuote(amount, 'sell', 'USDC'), null, amount);
  }
});

test('two-decimal input is preserved and asset choice changes the estimate', () => {
  const usdc = calculateQuote('100.25', 'sell', 'USDC');
  const usdt = calculateQuote('100.25', 'sell', 'USDT');
  assert.equal(usdc.input, 100.25);
  assert.equal(usdc.fee, 0.50125);
  assert.equal(usdc.output, (100.25 - 0.50125) * 1612.5);
  assert.equal(usdt.output, (100.25 - 0.50125) * 1610.5);
  assert.ok(usdc.output > usdt.output);
});
