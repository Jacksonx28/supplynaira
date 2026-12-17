import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ExecutionBlocked,
  appendAttributionTag,
  buildAttributionSuffix,
  decodeAttribution,
  buildTakerControlTypedData,
  signTakerControl,
  requestFirmQuote,
  executePayment,
} from './execute.js';
import { USDT, CNGN, TEXTILE_LIMIT_ORDER_REACTOR } from './config.js';

const TAKER = '0x1111111111111111111111111111111111111111';
const SUPPLIER = '0x2222222222222222222222222222222222222222';
const TAG = 'celo_c0228acc2fa8';

// ---------------------------------------------------------------------------
// ERC-8021 suffix encoding (Schema 0), per celo-org/attribution-tags / ox
// ---------------------------------------------------------------------------

test('suffix: matches the ox/erc8021 worked example byte for byte', () => {
  // From wevm/ox src/erc8021/Attribution.ts documentation:
  // toDataSuffix({ codes: ['baseapp', 'morpho'] })
  assert.equal(
    buildAttributionSuffix(['baseapp', 'morpho']),
    '0x626173656170702c6d6f7270686f0e0080218021802180218021802180218021'
  );
});

test('suffix: our Loops tag encodes as codes || length || schema 0 || marker', () => {
  const suffix = buildAttributionSuffix(TAG);
  const codesHex = Buffer.from(TAG, 'utf8').toString('hex');
  assert.equal(
    suffix,
    `0x${codesHex}110080218021802180218021802180218021` // 0x11 = 17 bytes
  );
  assert.ok(suffix.endsWith('80218021802180218021802180218021'));
});

test('suffix: decode round-trips the codes back out of tagged calldata', () => {
  const tagged = appendAttributionTag('0xdeadbeef', TAG);
  assert.ok(tagged.startsWith('0xdeadbeef'));
  const decoded = decodeAttribution(tagged);
  assert.deepEqual(decoded, { codes: [TAG], schemaId: 0 });
  // Untagged calldata decodes to null, not garbage.
  assert.equal(decodeAttribution('0xdeadbeef'), null);
});

test('suffix: invalid codes are rejected (uppercase, spaces, commas, too long)', () => {
  assert.throws(() => buildAttributionSuffix('CELO_ABC'), /invalid code/);
  assert.throws(() => buildAttributionSuffix('has space'), /invalid code/);
  assert.throws(() => buildAttributionSuffix('has,comma'), /invalid code/);
  assert.throws(() => buildAttributionSuffix('a'.repeat(33)), /invalid code/);
  assert.throws(() => buildAttributionSuffix(''), /invalid code/);
  assert.throws(() => appendAttributionTag('0xzz', TAG), ExecutionBlocked);
});

// ---------------------------------------------------------------------------
// TakerControl proof (Textile v2 authentication docs)
// ---------------------------------------------------------------------------

test('taker control: typed data matches the documented shape exactly', () => {
  const nonce = `0x${'11'.repeat(32)}`;
  const payload = buildTakerControlTypedData({
    takerWallet: TAKER,
    chainId: 42220,
    nonce,
    issuedAt: 1756400000000,
  });
  assert.deepEqual(payload.domain, {
    name: 'Textile Taker Control',
    version: '1',
    chainId: 42220,
  });
  assert.equal(payload.primaryType, 'TakerControl');
  assert.deepEqual(payload.types.TakerControl, [
    { name: 'taker', type: 'address' },
    { name: 'chainId', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
    { name: 'issuedAt', type: 'uint256' },
  ]);
  assert.equal(payload.message.taker, TAKER);
  assert.equal(payload.message.chainId, 42220n);
  assert.equal(payload.message.nonce, nonce);
  assert.equal(payload.message.issuedAt, 1756400000000n);
});

test('taker control: signTakerControl returns { nonce, issuedAt, signature }', async () => {
  let captured = null;
  const fakeAccount = {
    address: TAKER,
    async signTypedData(payload) {
      captured = payload;
      return `0x${'ab'.repeat(65)}`;
    },
  };
  const proof = await signTakerControl(fakeAccount, {
    takerWallet: TAKER,
    now: 1756400000000,
    nonceBytes: Buffer.alloc(32, 7),
  });
  assert.equal(proof.nonce, `0x${'07'.repeat(32)}`);
  assert.equal(proof.issuedAt, 1756400000000);
  assert.equal(proof.signature, `0x${'ab'.repeat(65)}`);
  assert.equal(captured.message.taker, TAKER);
  assert.equal(captured.domain.name, 'Textile Taker Control');
});

// ---------------------------------------------------------------------------
// Firm quote flow (mocked fetch)
// ---------------------------------------------------------------------------

const QUOTED_RESPONSE = {
  data: {
    rfqId: 'rfq_test1',
    claimToken: 'rfqc_test1',
    status: 'quoted',
    quote: {
      sellAmount: '1000834',
      buyAmount: '1441570000',
      feeAmount: '200',
      takerPays: '1000834',
      rateRay: '1440570000000000000000000000',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      reactor: TEXTILE_LIMIT_ORDER_REACTOR,
      taker: TAKER,
    },
    transactions: {
      approval: { to: USDT.address, data: '0x095ea7b3', value: '0', chainId: 42220 },
      swap: { to: TEXTILE_LIMIT_ORDER_REACTOR, data: '0x1234abcd', value: '0', chainId: 42220 },
    },
  },
};

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('firm quote: sends unsigned first, signs only on proof_of_control_required', async () => {
  const bodies = [];
  let calls = 0;
  const fetchImpl = async (url, opts) => {
    calls++;
    bodies.push(JSON.parse(opts.body));
    if (calls === 1) {
      return jsonResponse(401, {
        error: { details: { reason: 'proof_of_control_required' } },
      });
    }
    return jsonResponse(200, QUOTED_RESPONSE);
  };
  const firm = await requestFirmQuote(
    {
      buyAmount: '1441570000',
      takerWallet: TAKER,
      attributionTag: TAG,
      signProof: async () => ({
        nonce: `0x${'07'.repeat(32)}`,
        issuedAt: 1756400000000,
        signature: `0x${'ab'.repeat(65)}`,
      }),
    },
    fetchImpl
  );
  assert.equal(calls, 2);
  assert.equal(bodies[0].takerProof, undefined);
  assert.equal(bodies[0].buyAmount, '1441570000');
  assert.equal(bodies[0].taker, TAKER);
  assert.equal(bodies[1].takerProof.signature, `0x${'ab'.repeat(65)}`);
  assert.equal(firm.status, 'quoted');
  assert.equal(firm.rfqId, 'rfq_test1');
  assert.equal(firm.claimToken, 'rfqc_test1');
  assert.equal(firm.quote.takerPays, '1000834');
  assert.equal(firm.quote.reactor, TEXTILE_LIMIT_ORDER_REACTOR);
  assert.equal(firm.swapTx.data, '0x1234abcd');
  assert.equal(firm.approvalTx.to, USDT.address);
});

test('firm quote: no_quote is a 200 answer, not an error, and needs no proof', async () => {
  let proofCalled = false;
  const fetchImpl = async () =>
    jsonResponse(200, {
      data: { rfqId: 'rfq_nq', claimToken: 'rfqc_nq', status: 'no_quote', reason: 'no_valid_quote' },
    });
  const firm = await requestFirmQuote(
    {
      buyAmount: '1441570000',
      takerWallet: TAKER,
      attributionTag: TAG,
      signProof: async () => {
        proofCalled = true;
        throw new Error('must not be called');
      },
    },
    fetchImpl
  );
  assert.equal(firm.status, 'no_quote');
  assert.equal(firm.reason, 'no_valid_quote');
  assert.equal(proofCalled, false);
});

test('firm quote: API key path sends the key and never a proof', async () => {
  let seenHeaders = null;
  let seenBody = null;
  const fetchImpl = async (url, opts) => {
    seenHeaders = opts.headers;
    seenBody = JSON.parse(opts.body);
    return jsonResponse(200, QUOTED_RESPONSE);
  };
  const firm = await requestFirmQuote(
    { buyAmount: '1441570000', takerWallet: TAKER, attributionTag: TAG, apiKey: 'test-key' },
    fetchImpl
  );
  assert.equal(seenHeaders.Authorization, 'Bearer test-key');
  assert.equal(seenBody.takerProof, undefined);
  assert.equal(firm.status, 'quoted');
});

test('firm quote: guards fire before any network call', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    throw new Error('must not be called');
  };
  await assert.rejects(
    () => requestFirmQuote({ buyAmount: '1', takerWallet: TAKER, signProof: async () => ({}) }, fetchImpl),
    ExecutionBlocked
  );
  await assert.rejects(
    () =>
      requestFirmQuote(
        { buyAmount: '1', takerWallet: TAKER, attributionTag: TAG },
        fetchImpl
      ),
    /signer \(keyless EIP-712 proof\) or a Textile API key/
  );
  assert.equal(calls, 0);
});

// ---------------------------------------------------------------------------
// executePayment: floor gate + happy path (mocked broadcaster, no chain)
// ---------------------------------------------------------------------------

function mockFirm(overrides = {}) {
  return {
    status: 'quoted',
    rfqId: 'rfq_test1',
    claimToken: 'rfqc_test1',
    quote: {
      takerPays: '1000834',
      buyAmount: '1441570000',
      feeAmount: '200',
      reactor: TEXTILE_LIMIT_ORDER_REACTOR,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    approvalTx: { to: USDT.address, data: '0x095ea7b3', value: '0', chainId: 42220 },
    swapTx: { to: TEXTILE_LIMIT_ORDER_REACTOR, data: '0x1234abcd', value: '0', chainId: 42220 },
    ...overrides,
  };
}

function mockBroadcaster({ balance = 10_000_000n } = {}) {
  const calls = [];
  return {
    calls,
    async readBalance() {
      calls.push(['readBalance']);
      return balance;
    },
    async ensureApproval(args) {
      calls.push(['ensureApproval', args]);
      return '0xapprovehash';
    },
    async send(args) {
      calls.push(['send', args]);
      return '0xswaphash';
    },
    async transfer(args) {
      calls.push(['transfer', args]);
      return '0xpayhash';
    },
  };
}

test('execute: floor REFUSE returns before the broadcaster is touched at all', async () => {
  const broadcaster = mockBroadcaster();
  const result = await executePayment({
    firm: mockFirm(),
    floorRate: 99999,
    supplierWallet: SUPPLIER,
    attributionTag: TAG,
    takerWallet: TAKER,
    broadcaster,
    submitFn: async () => {
      throw new Error('must not submit a refusal');
    },
  });
  assert.equal(result.verdict, 'REFUSE');
  assert.equal(result.conversionTx, null);
  assert.equal(broadcaster.calls.length, 0);
});

test('execute: PAY path approves, sends the TAGGED swap, pays exact cNGN, submits', async () => {
  const broadcaster = mockBroadcaster();
  let submitted = null;
  const result = await executePayment({
    firm: mockFirm(),
    floorRate: 1400,
    supplierWallet: SUPPLIER,
    attributionTag: TAG,
    takerWallet: TAKER,
    broadcaster,
    submitFn: async ({ txHash }) => {
      submitted = txHash;
    },
  });
  assert.equal(result.verdict, 'PAY');
  assert.equal(result.conversionTx, '0xswaphash');
  assert.equal(result.paymentTx, '0xpayhash');
  const order = broadcaster.calls.map((c) => c[0]);
  assert.deepEqual(order, ['readBalance', 'ensureApproval', 'send', 'transfer']);
  const sendArgs = broadcaster.calls[2][1];
  assert.equal(sendArgs.to, TEXTILE_LIMIT_ORDER_REACTOR);
  assert.ok(sendArgs.data.startsWith('0x1234abcd'));
  assert.deepEqual(decodeAttribution(sendArgs.data), { codes: [TAG], schemaId: 0 });
  const transferArgs = broadcaster.calls[3][1];
  assert.equal(transferArgs.token, CNGN.address);
  assert.equal(transferArgs.to, SUPPLIER);
  assert.equal(transferArgs.amount, '1441570000');
  assert.equal(submitted, '0xswaphash');
});

test('execute: underfunded wallet blocks before approval or swap', async () => {
  const broadcaster = mockBroadcaster({ balance: 5n });
  await assert.rejects(
    () =>
      executePayment({
        firm: mockFirm(),
        floorRate: 1400,
        supplierWallet: SUPPLIER,
        attributionTag: TAG,
        takerWallet: TAKER,
        broadcaster,
      }),
    /underfunded/
  );
  assert.deepEqual(broadcaster.calls.map((c) => c[0]), ['readBalance']);
});

test('execute: supplier == taker is refused (payment must leave the team)', async () => {
  await assert.rejects(
    () =>
      executePayment({
        firm: mockFirm(),
        floorRate: 1400,
        supplierWallet: TAKER,
        attributionTag: TAG,
        takerWallet: TAKER,
        broadcaster: mockBroadcaster(),
      }),
    /outside the team/
  );
});

test('execute: an expired firm quote is refused, not sent', async () => {
  const broadcaster = mockBroadcaster();
  const firm = mockFirm();
  firm.quote.expiresAt = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(
    () =>
      executePayment({
        firm,
        floorRate: 1400,
        supplierWallet: SUPPLIER,
        attributionTag: TAG,
        takerWallet: TAKER,
        broadcaster,
      }),
    /expired/
  );
  assert.equal(broadcaster.calls.length, 0);
});

test('execute: a failed submit report does not fail the payment', async () => {
  const result = await executePayment({
    firm: mockFirm(),
    floorRate: 1400,
    supplierWallet: SUPPLIER,
    attributionTag: TAG,
    takerWallet: TAKER,
    broadcaster: mockBroadcaster(),
    submitFn: async () => {
      throw new Error('HTTP 500 venue down');
    },
  });
  assert.equal(result.verdict, 'PAY');
  assert.match(result.submitError, /venue down/);
});
