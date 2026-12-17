import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReceipt, receiptToMarkdown, appendReceiptToLedger } from './receipt.js';
import { appendAttributionTag, assertExecutable, ExecutionBlocked } from './execute.js';

const BASE = {
  supplierWallet: '0x1111111111111111111111111111111111111111',
  invoiceAmountCNGN: '1441570000', // 1,441.57 cNGN
  floorRate: 1400,
  effectiveRate: 1440.37,
  takerPaysUSDT: '1000834',
  timestamp: '2026-11-27T13:00:00.000Z',
};

test('receipt: PAID receipt carries amounts, rate vs floor and tx hashes', () => {
  const r = buildReceipt({
    ...BASE,
    status: 'PAID',
    conversionTx: '0xabc',
    paymentTx: '0xdef',
    reasons: ['ok'],
  });
  assert.equal(r.status, 'PAID');
  assert.equal(r.invoice.amountCNGN, '1441.57');
  assert.equal(r.quote.takerPaysUSDT, '1.000834');
  assert.equal(r.quote.effectiveRateCNGNPerUSDT, 1440.37);
  assert.equal(r.quote.floorRateCNGNPerUSDT, 1400);
  assert.equal(r.transactions.conversionTx, '0xabc');
  assert.equal(r.transactions.paymentTx, '0xdef');
  assert.match(r.id, /^SN-20261127-/);
});

test('receipt: REFUSED receipt has no tx hashes and keeps the reasons', () => {
  const r = buildReceipt({
    ...BASE,
    status: 'REFUSED',
    floorRate: 2000,
    reasons: ['Effective rate 1440.37 cNGN/USDT is below floor 2000.00'],
  });
  assert.equal(r.status, 'REFUSED');
  assert.equal(r.transactions.conversionTx, null);
  assert.equal(r.transactions.paymentTx, null);
  assert.ok(r.reasons[0].includes('below floor'));
});

test('receipt markdown renders the key fields', () => {
  const r = buildReceipt({ ...BASE, status: 'DRY_RUN', reasons: [] });
  const md = receiptToMarkdown(r);
  assert.match(md, /1441\.57 cNGN/);
  assert.match(md, /DRY_RUN/);
  assert.match(md, /0x1111111111111111111111111111111111111111/);
});

test('ledger append writes JSON ledger, markdown table and receipt file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'supplynaira-receipts-'));
  const r1 = buildReceipt({ ...BASE, status: 'REFUSED', reasons: ['x'] });
  const r2 = buildReceipt({ ...BASE, status: 'DRY_RUN', reasons: [] });
  const paths = await appendReceiptToLedger(r1, dir);
  await appendReceiptToLedger(r2, dir);
  const ledger = JSON.parse(await readFile(paths.jsonPath, 'utf8'));
  assert.equal(ledger.length, 2);
  assert.equal(ledger[0].status, 'REFUSED');
  const md = await readFile(paths.mdPath, 'utf8');
  assert.match(md, /REFUSED/);
  assert.match(md, /DRY_RUN/);
  const receiptMd = await readFile(paths.receiptPath, 'utf8');
  assert.match(receiptMd, /Receipt SN-/);
});

test('execution guard: refuses without attribution tag or wallet', () => {
  assert.throws(() => assertExecutable({}), ExecutionBlocked);
  assert.throws(
    () => assertExecutable({ attributionTag: 'celo_x' }),
    /No valid taker wallet/
  );
  assert.throws(
    () => assertExecutable({ takerWallet: BASE.supplierWallet }),
    /ATTRIBUTION_TAG is not set/
  );
  assert.equal(
    assertExecutable({
      attributionTag: 'celo_x',
      takerWallet: BASE.supplierWallet,
    }),
    true
  );
});

test('attribution tag is appended to calldata', () => {
  const tagged = appendAttributionTag('0xdeadbeef', 'celo_abc');
  assert.ok(tagged.startsWith('0xdeadbeef'));
  assert.ok(tagged.length > '0xdeadbeef'.length);
  assert.throws(() => appendAttributionTag('0xdeadbeef', ''), ExecutionBlocked);
});
