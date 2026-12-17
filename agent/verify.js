// Receipt verification for builders integrating SupplyNaira.
//
// Two layers, deliberately separate:
// 1. Record integrity: the public receipt's own fields agree with each
//    other (a PAID record carries both transaction hashes and a rate at
//    or above its floor; a REFUSED record carries no payment hash).
// 2. Attestation: when a receipt carries the agent's signed attestation,
//    the SHA-256 payload hash and the EIP-191 signature can be checked
//    against the registered agent wallet.
//
// On-chain settlement itself is verified on Celoscan / Celo RPC using the
// transaction hashes in the record; this module never moves money.

import { createHash } from 'node:crypto';
import { recoverMessageAddress } from 'viem';

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function verifyReceiptRecord(record) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  if (!record || typeof record !== 'object') {
    return { ok: false, checks: [{ name: 'record', ok: false, detail: 'Receipt is not an object.' }] };
  }

  add('id', typeof record.id === 'string' && record.id.length > 0, record.id ?? 'missing');
  add('supplier', ADDRESS.test(record.supplier ?? ''), record.supplier ?? 'missing');

  const rate = Number(record.rate);
  const floor = Number(record.floor);
  const hasRate = Number.isFinite(rate) && Number.isFinite(floor);
  add('rate-and-floor', hasRate, hasRate ? `${rate} vs floor ${floor}` : 'rate/floor missing');

  if (record.status === 'PAID') {
    add('swap-tx', TX_HASH.test(record.swapTx ?? ''), record.swapTx ?? 'missing');
    add('payment-tx', TX_HASH.test(record.paymentTx ?? ''), record.paymentTx ?? 'missing');
    add('floor-met', hasRate && rate >= floor, hasRate ? `rate ${rate} >= floor ${floor}` : 'cannot check');
  }

  if (record.status === 'REFUSED') {
    add('no-payment-tx', !record.paymentTx, record.paymentTx ?? 'none, as expected');
  }

  if (record.attestation) {
    const att = record.attestation;
    add(
      'attestation-shape',
      typeof att.payloadHash === 'string' && att.payloadHash.length > 0,
      att.status ?? 'present'
    );
  }

  return { ok: checks.every((c) => c.ok), checks };
}

export async function verifyAttestation({ payload, payloadHash, signature, agentWallet }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const computed = createHash('sha256').update(payload).digest('hex');
  add('payload-hash', computed === payloadHash, computed);

  if (!signature) {
    add('signature', false, 'pending-agent-signature');
    return { ok: false, checks };
  }

  const signer = await recoverMessageAddress({ message: payload, signature });
  add('signer', signer.toLowerCase() === String(agentWallet).toLowerCase(), signer);

  return { ok: checks.every((c) => c.ok), checks };
}
