import assert from 'node:assert/strict';
import test from 'node:test';
import { parseInvoice, parseFloor, fetchLiveQuote, getQuoteAgeMs, assessQuote, makeCheck, loadChecks, saveCheck } from './liveQuote.ts';

const quote = (overrides = {}) => ({ takerPaysUSDT: 100, buyAmountCNGN: 150000, feeUSDT: 0.5, effectiveRate: 1500, quotedAt: new Date().toISOString(), ...overrides });
const STORAGE_KEY = 'supplynaira.saved-checks.v1';
function storage(t) {
  const data = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const value = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value });
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'localStorage', prior); else delete globalThis.localStorage; });
  return { data, value };
}

test('parses invoice amounts as exact six-decimal base units at both boundaries', () => {
  assert.deepEqual(parseInvoice('0.01'), { amount: 0.01, baseUnits: '10000' });
  assert.deepEqual(parseInvoice('150000.25'), { amount: 150000.25, baseUnits: '150000250000' });
  assert.deepEqual(parseInvoice('100000000.00'), { amount: 100000000, baseUnits: '100000000000000' });
  assert.deepEqual(parseInvoice('000100.10'), { amount: 100.1, baseUnits: '100100000' });
  assert.equal(parseInvoice('100000000.01'), null);
  assert.equal(parseFloor('1000000.00'), 1000000);
  assert.equal(parseFloor('1000000.01'), null);
});

test('rejects malformed, nonpositive and overprecise amounts', () => {
  for (const amount of ['', ' ', ' 100', '100 ', '1e3', '0', '-1', '+1', '.5', '1.', '1.001', '1,000', 'NaN', 'Infinity', '1usd', '1\n', '9'.repeat(500)]) {
    assert.equal(parseInvoice(amount), null, amount);
    assert.equal(parseFloor(amount), null, amount);
  }
});

test('floor equality meets the floor; amounts below it do not', () => {
  assert.equal(assessQuote(quote(), 1500), 'meets-floor');
  assert.equal(assessQuote(quote(), 1499.99), 'meets-floor');
  assert.equal(assessQuote(quote(), 1500.01), 'below-floor');
});

test('fetches a fresh exact-output quote with caller cancellation and caching disabled', async t => {
  const expected = quote();
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/quote?buyAmount=150000000000');
    assert.equal(init.method, 'GET');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.signal, controller.signal);
    return { ok: true, json: async () => expected };
  });
  assert.deepEqual(await fetchLiveQuote('150000', controller.signal), expected);
});

test('rejects missing, inconsistent, mismatched and stale quotes', async t => {
  let result;
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, headers: new Headers({ Date: new Date().toUTCString() }), json: async () => result }));
  for (const invalid of [null, {}, quote({ feeUSDT: undefined }), quote({ feeUSDT: -1 }), quote({ takerPaysUSDT: Infinity }),
    quote({ buyAmountCNGN: 150001 }), quote({ effectiveRate: 1600 }), quote({ quotedAt: 'today' }),
    quote({ quotedAt: new Date(Date.now() - 121000).toISOString() }), quote({ quotedAt: new Date(Date.now() + 60000).toISOString() })]) {
    result = invalid;
    await assert.rejects(fetchLiveQuote('150000'));
  }
  result = quote({ feeUSDT: null });
  assert.equal((await fetchLiveQuote('150000')).feeUSDT, null);
});

test('freshness uses server time then monotonic elapsed time despite device clock skew', async t => {
  const serverTime = Date.UTC(2026, 11, 1, 12, 0, 0);
  let elapsed = 100;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(Date, 'now', () => serverTime - 45000);
  const data = quote({ quotedAt: new Date(serverTime).toISOString() });
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, headers: new Headers({ Date: new Date(serverTime).toUTCString() }), json: async () => data }));
  const result = await fetchLiveQuote('150000');
  assert.equal(result.quotedAt, data.quotedAt, 'source timestamp is preserved');
  assert.equal(getQuoteAgeMs(result), 0);
  Date.now.mock.mockImplementation(() => serverTime - 86400000);
  elapsed += 60000;
  assert.equal(getQuoteAgeMs(result), 60000, 'clock rollback cannot extend freshness');
  assert.equal(getQuoteAgeMs(quote()), Infinity, 'historical/unfetched values are never treated as fresh');
});

test('missing server Date uses request duration without trusting the device clock', async t => {
  let elapsed = 500;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(Date, 'now', () => 0);
  const data = quote();
  t.mock.method(globalThis, 'fetch', async () => { elapsed += 2000; return { ok: true, json: async () => data }; });
  const result = await fetchLiveQuote('150000');
  assert.equal(getQuoteAgeMs(result), 2000);
  elapsed += 1000;
  assert.equal(getQuoteAgeMs(result), 3000);
});

test('does not request invalid invoices, and preserves useful service/cancellation errors', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, json: async () => ({ error: 'The quote request timed out. Please try again.' }) }));
  await assert.rejects(fetchLiveQuote('0'), /Enter an invoice/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(fetchLiveQuote('150000'), /timed out/);
  fetch.mock.mockImplementation(async () => { throw new DOMException('Aborted', 'AbortError'); });
  await assert.rejects(fetchLiveQuote('150000'), { name: 'AbortError' });
});

test('makes a detached saved check and retains historical quote dates', t => {
  storage(t);
  const original = quote({ quotedAt: '2020-01-01T00:00:00.000Z' });
  const check = makeCheck(original, 1500);
  assert.equal(check.invoice, 150000);
  assert.equal(check.decision, 'meets-floor');
  assert.equal(typeof check.id, 'string');
  assert.notEqual(check.quote, original);
  assert.equal(saveCheck(check), true);
  assert.deepEqual(loadChecks(), [check]);
  assert.throws(() => makeCheck(quote(), 0));
});

test('filters malformed history and deduplicates entries without trusting saved decisions', t => {
  const { data } = storage(t);
  const good = makeCheck(quote(), 1500);
  for (const malformed of ['{broken', '{}', 'null']) {
    data.set(STORAGE_KEY, malformed);
    assert.deepEqual(loadChecks(), []);
  }
  data.set(STORAGE_KEY, JSON.stringify([good, null, good, { ...good, id: 'bad', decision: 'below-floor' }, { ...good, id: 'bad-quote', quote: {} }]));
  assert.deepEqual(loadChecks(), [good]);
  assert.equal(saveCheck({ ...good, floor: -1 }), false);
});

test('keeps the 30 newest checks and replaces existing IDs', t => {
  storage(t);
  for (let index = 0; index < 35; index++) {
    const check = { ...makeCheck(quote(), 1500), id: String(index), createdAt: new Date(1700000000000 + index * 1000).toISOString() };
    assert.equal(saveCheck(check), true);
  }
  const checks = loadChecks();
  assert.equal(checks.length, 30);
  assert.equal(checks[0].id, '34');
  assert.equal(checks.at(-1).id, '5');
  assert.equal(saveCheck(checks[0]), true);
  assert.equal(loadChecks().length, 30);
});

test('storage restrictions return safe fallback values', t => {
  const { value } = storage(t);
  value.getItem = () => { throw new Error('Access denied'); };
  value.setItem = () => { throw new Error('Quota exceeded'); };
  assert.deepEqual(loadChecks(), []);
  assert.equal(saveCheck(makeCheck(quote(), 1500)), false);
});
