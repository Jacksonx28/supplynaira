import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { verifyReceiptRecord, verifyAttestation } from './verify.js';

const PAID = {
  id: 'SN-TEST-1',
  status: 'PAID',
  supplier: '0x45Fe10b612fa17083acdeea80F9858796d473E99',
  rate: 1444.47,
  floor: 1400,
  swapTx: '0x' + 'a'.repeat(64),
  paymentTx: '0x' + 'b'.repeat(64),
};

test('verify: a complete paid record passes', () => {
  assert.equal(verifyReceiptRecord(PAID).ok, true);
});

test('verify: paid record below floor fails', () => {
  assert.equal(verifyReceiptRecord({ ...PAID, rate: 1300 }).ok, false);
});

test('verify: refused record with a payment hash fails', () => {
  const refused = { ...PAID, status: 'REFUSED', rate: 1300 };
  assert.equal(verifyReceiptRecord(refused).ok, false);
});

test('verify: attestation hash and signer check out', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const payload = 'supplynaira-receipt-v1|PAY-TEST||0xabc|0xdef|3000|1440.99|0x1|0x2';
  const payloadHash = createHash('sha256').update(payload).digest('hex');
  const signature = await account.signMessage({ message: payload });
  const result = await verifyAttestation({
    payload,
    payloadHash,
    signature,
    agentWallet: account.address,
  });
  assert.equal(result.ok, true);
});
