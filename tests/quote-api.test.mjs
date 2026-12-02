import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../api/quote.js';

function response() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
const validData = { takerPays: '100000000', buyAmount: '150000000000', feeAmount: '500000' };
const request = (buyAmount = '150000000000', method = 'GET') => ({ method, query: { buyAmount } });

test('returns a timestamped exact-output quote and disables caching', async t => {
  let captured;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    captured = { url, init };
    return { ok: true, json: async () => ({ data: validData }) };
  });
  const res = response();
  await handler(request(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.takerPaysUSDT, 100);
  assert.equal(res.body.buyAmountCNGN, 150000);
  assert.equal(res.body.feeUSDT, 0.5);
  assert.equal(res.body.effectiveRate, 1500);
  assert.equal(new Date(res.body.quotedAt).toISOString(), res.body.quotedAt);
  assert.equal(captured.url, 'https://api.textilecredit.com/v2/rfq/preview');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.cache, 'no-store');
  assert.equal(JSON.parse(captured.init.body).buyAmount, '150000000000');
  assert.match(res.headers['Cache-Control'], /no-store/);
  assert.equal(res.headers['Vercel-CDN-Cache-Control'], 'no-store');
});

test('rejects non-GET methods and malformed or out-of-range amounts without upstream requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  for (const method of ['POST', 'DELETE', 'HEAD']) {
    const res = response();
    await handler(request(undefined, method), res);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'GET');
  }
  for (const amount of ['', '0', '-1', '1.2', '1e6', ' 100', '100000000000001', '9007199254740992', ['100'], undefined]) {
    const res = response();
    await handler({ method: 'GET', query: { buyAmount: amount } }, res);
    assert.equal(res.statusCode, 400, String(amount));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('accepts maximum invoice and absent fee without inventing a fee', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ takerPays: 100000000, buyAmount: '100000000000000' }) }));
  const res = response();
  await handler(request('100000000000000'), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.buyAmountCNGN, 100000000);
  assert.equal(res.body.feeUSDT, null);
});

test('rejects malformed, nonfinite, unsafe, negative and mismatched provider fields', async t => {
  let current;
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => current }));
  for (const data of [null, [], {}, { ...validData, takerPays: '0' }, { ...validData, takerPays: Infinity },
    { ...validData, takerPays: '100.5' }, { ...validData, takerPays: '9007199254740992' },
    { ...validData, buyAmount: '150000000001' }, { ...validData, feeAmount: '-1' },
    { ...validData, feeAmount: '100000001' }, { ...validData, feeAmount: false }]) {
    current = { data };
    const res = response();
    await handler(request(), res);
    assert.equal(res.statusCode, 502, JSON.stringify(data));
    assert.equal(typeof res.body.error, 'string');
  }
});

test('provider failures and unreadable JSON never leak provider details', async t => {
  let mode = 'http';
  t.mock.method(globalThis, 'fetch', async () => {
    if (mode === 'throw') throw new Error('SECRET provider credentials');
    return { ok: mode !== 'http', json: async () => { throw new Error('SECRET provider content'); } };
  });
  for (mode of ['http', 'json', 'throw']) {
    const res = response();
    await handler(request(), res);
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(JSON.stringify(res.body), /SECRET/);
    assert.equal(res.body.detail, undefined);
  }
});

test('aborts a stalled upstream quote after eight seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  const res = response();
  const pending = handler(request(), res);
  t.mock.timers.tick(8000);
  await pending;
  assert.equal(res.statusCode, 504);
  assert.match(res.body.error, /timed out/);
});
