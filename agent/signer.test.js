import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePrivateKey } from 'viem/accounts';
import { verifyTypedData } from 'viem';
import { loadAgentAccount } from './signer.js';
import { ExecutionBlocked, signTakerControl, buildTakerControlTypedData } from './execute.js';
import { CHAIN_ID } from './config.js';

test('signer: missing AGENT_PRIVATE_KEY is a hard block', () => {
  assert.throws(() => loadAgentAccount({}), ExecutionBlocked);
  assert.throws(() => loadAgentAccount({}), /AGENT_PRIVATE_KEY is not set/);
});

test('signer: malformed key is refused and the value is never echoed', () => {
  const bad = 'not-a-real-key';
  try {
    loadAgentAccount({ AGENT_PRIVATE_KEY: bad });
    assert.fail('should have thrown');
  } catch (e) {
    assert.ok(e instanceof ExecutionBlocked);
    assert.match(e.message, /malformed/);
    assert.ok(!e.message.includes(bad), 'error must not contain the key material');
  }
});

test('signer: a valid env key yields the matching account', () => {
  const key = generatePrivateKey();
  const account = loadAgentAccount({ AGENT_PRIVATE_KEY: key });
  assert.match(account.address, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(typeof account.signTypedData, 'function');
});

test('signer + proof: a real TakerControl signature verifies against the account', async () => {
  // Throwaway key generated in-process; no funds, no network.
  const account = loadAgentAccount({ AGENT_PRIVATE_KEY: generatePrivateKey() });
  const proof = await signTakerControl(account, { takerWallet: account.address });
  assert.match(proof.nonce, /^0x[0-9a-f]{64}$/);
  assert.ok(Math.abs(Date.now() - proof.issuedAt) < 5000);
  const payload = buildTakerControlTypedData({
    takerWallet: account.address,
    chainId: CHAIN_ID,
    nonce: proof.nonce,
    issuedAt: proof.issuedAt,
  });
  const valid = await verifyTypedData({
    address: account.address,
    domain: payload.domain,
    types: payload.types,
    primaryType: payload.primaryType,
    message: payload.message,
    signature: proof.signature,
  });
  assert.equal(valid, true);
});
