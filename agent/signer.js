// Agent signer: builds a viem account from the operator's environment.
//
// The private key is read ONLY from the AGENT_PRIVATE_KEY environment
// variable at runtime (the operator's .env is gitignored, or a secrets
// manager injects it). It is never hardcoded, never written to disk by
// this code, and never logged: error messages name the variable, never
// its value.

import { privateKeyToAccount } from 'viem/accounts';
import { ExecutionBlocked } from './execute.js';

/**
 * Load the agent account from env.AGENT_PRIVATE_KEY.
 * Throws ExecutionBlocked when the key is missing or malformed.
 * Returns a viem LocalAccount (address + signTypedData/signTransaction).
 */
export function loadAgentAccount(env = process.env) {
  const key = env.AGENT_PRIVATE_KEY;
  if (!key) {
    throw new ExecutionBlocked(
      'AGENT_PRIVATE_KEY is not set. Refusing to execute: the agent wallet ' +
        'key must be supplied via the environment (see .env.example).'
    );
  }
  const trimmed = key.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new ExecutionBlocked(
      'AGENT_PRIVATE_KEY is malformed: expected 0x followed by 64 hex characters.'
    );
  }
  return privateKeyToAccount(trimmed);
}
