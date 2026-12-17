// Firm quote + execution, wired against the live Textile FX v2 docs
// (checked 27 Nov 2026):
//
//   - Proof of control: docs.textilecredit.com/api/v2/authentication.html
//     EIP-712 "Textile Taker Control" v1 (domain/types/message below).
//     Send the firm request unsigned first; on HTTP 401 with
//     error.details.reason == 'proof_of_control_required', sign and
//     resend with takerProof = { nonce, issuedAt, signature }. One
//     verified proof covers the wallet+chain for ~12h. With a partner
//     API key the proof is never sent.
//   - Firm quote + settlement: docs.textilecredit.com/api/v2/rfq.html
//     POST /v2/rfq/request returns { rfqId, claimToken, status, quote,
//     transactions: { approval, swap } }. Approve quote.takerPays to
//     quote.reactor (the API's transactions.approval is ready-made;
//     USDT-style tokens need a reset to 0 first when a nonzero allowance
//     is insufficient), wait for the approval to land, re-check
//     quote.expiresAt, broadcast transactions.swap exactly as returned
//     (plus our ERC-8021 suffix, see below), then report the hash via
//     POST /v2/rfq/{id}/submit with the X-Rfq-Claim header. Submit is a
//     courtesy: settlement is reconciled on chain either way.
//     A no-quote answer is HTTP 200 with status 'no_quote'.
//     Client timeout must exceed the ~70s worst-case server hold: 75s.
//   - Attribution: the ERC-8021 suffix is built in src/attribution.js
//     per celo-org/attribution-tags (Schema 0). Textile's own
//     includeAttribution tag exists only for partner API keys; keyless
//     callers get no suffix in transactions.swap.data, so ours is the
//     only tag on the swap. (If a Textile tag were already present we
//     must NOT append a second one - indexers read only the last tag.)
//
// Safety rules enforced here, in code:
//  - Execution refuses to start when ATTRIBUTION_TAG is unset (an
//    untagged mainnet conversion does not count for the hackathon, and
//    the tag cannot be added later).
//  - The deterministic floor check (src/floor.js) runs on the firm
//    quote BEFORE any transaction is signed or broadcast. A REFUSE
//    verdict touches nothing on chain.
//  - The supplier wallet must differ from the taker wallet (the payment
//    must reach a recipient outside the agent itself).
//  - This module never holds a private key. Signing is delegated to an
//    injected viem account / broadcaster supplied by the operator.

import { randomBytes } from 'node:crypto';
import { TEXTILE_API_BASE, CHAIN_ID, USDT, CNGN } from './config.js';
import { normaliseQuote } from './quote.js';
import { checkFloor } from './floor.js';
import {
  buildAttributionSuffix,
  appendAttributionSuffix,
  decodeAttribution,
} from './attribution.js';

export class ExecutionBlocked extends Error {}

export { buildAttributionSuffix, decodeAttribution };

// Firm requests can be held by the server for ~70s worst case (docs).
export const FIRM_QUOTE_TIMEOUT_MS = 75_000;

/**
 * Append the ERC-8021 attribution suffix for a tag code to calldata.
 * Kept under the v1 name; the encoding is now the real ERC-8021
 * Schema 0 suffix (see src/attribution.js), not a raw UTF-8 append.
 */
export function appendAttributionTag(calldata, tag) {
  if (!tag) throw new ExecutionBlocked('Attribution tag is empty');
  if (!/^0x[0-9a-fA-F]*$/.test(calldata ?? '')) {
    throw new ExecutionBlocked('Calldata must be a 0x hex string');
  }
  try {
    return appendAttributionSuffix(calldata, tag);
  } catch (e) {
    throw new ExecutionBlocked(e.message);
  }
}

/** Guard checks that must all pass before any firm quote is requested. */
export function assertExecutable({ attributionTag, takerWallet } = {}) {
  if (!attributionTag) {
    throw new ExecutionBlocked(
      'ATTRIBUTION_TAG is not set. Refusing to execute: an untagged mainnet ' +
        'conversion does not count for this entry and cannot be tagged later.'
    );
  }
  if (!takerWallet || !/^0x[0-9a-fA-F]{40}$/.test(takerWallet)) {
    throw new ExecutionBlocked(
      'No valid taker wallet specified (AGENT_WALLET_ADDRESS). Refusing to execute.'
    );
  }
  return true;
}

/**
 * The EIP-712 TakerControl typed-data payload, exactly as specified in
 * the Textile v2 authentication docs (checked 27 Nov 2026):
 *   domain:  { name: 'Textile Taker Control', version: '1', chainId }
 *   type:    TakerControl { taker: address, chainId: uint256,
 *                           nonce: bytes32, issuedAt: uint256 }
 *   message: taker = the wallet the request names, chainId = the chain,
 *            nonce = 32 random bytes, issuedAt = Unix milliseconds now.
 * uint256 fields are BigInt, as in the docs' viem example.
 */
export function buildTakerControlTypedData({
  takerWallet,
  chainId = CHAIN_ID,
  nonce,
  issuedAt,
}) {
  return {
    domain: { name: 'Textile Taker Control', version: '1', chainId },
    types: {
      TakerControl: [
        { name: 'taker', type: 'address' },
        { name: 'chainId', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'issuedAt', type: 'uint256' },
      ],
    },
    primaryType: 'TakerControl',
    message: {
      taker: takerWallet,
      chainId: BigInt(chainId),
      nonce,
      issuedAt: BigInt(issuedAt),
    },
  };
}

// Backwards-compatible alias (v1 name).
export const buildTakerProofMessage = buildTakerControlTypedData;

/**
 * Sign a fresh TakerControl challenge with a viem-style account
 * ({ signTypedData }). Returns the takerProof body field:
 * { nonce, issuedAt, signature } - issuedAt as a JSON number (ms),
 * exactly as the docs' examples send it.
 */
export async function signTakerControl(
  account,
  { takerWallet, chainId = CHAIN_ID, now = Date.now(), nonceBytes = randomBytes(32) } = {}
) {
  if (!account || typeof account.signTypedData !== 'function') {
    throw new ExecutionBlocked(
      'signTakerControl needs an account with signTypedData (a viem LocalAccount).'
    );
  }
  const nonce = `0x${Buffer.from(nonceBytes).toString('hex')}`;
  const issuedAt = now;
  const payload = buildTakerControlTypedData({
    takerWallet: takerWallet ?? account.address,
    chainId,
    nonce,
    issuedAt,
  });
  const signature = await account.signTypedData(payload);
  return { nonce, issuedAt, signature };
}

async function postRfq(path, { body, headers = {}, fetchImpl }) {
  const res = await fetchImpl(`${TEXTILE_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body == null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(FIRM_QUOTE_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

/**
 * Request a firm quote bound to the taker wallet (exact-out).
 *
 * Keyless flow (docs): POST unsigned first; if the venue answers 401
 * proof_of_control_required, sign TakerControl and resend with
 * takerProof. With `apiKey`, the key is sent instead and no proof is
 * ever produced. A signer can be supplied either as a viem `account`
 * or as a custom `signProof({ takerWallet, chainId })` function.
 *
 * Returns one of:
 *   { status: 'quoted', rfqId, claimToken, quote, approvalTx, swapTx, raw }
 *   { status: 'no_quote', reason, rfqId, claimToken, raw }
 * quote is the normalised quote plus { reactor, expiresAt }.
 */
export async function requestFirmQuote(
  {
    buyAmount,
    takerWallet,
    attributionTag,
    account = null,
    signProof = null,
    apiKey = null,
  } = {},
  fetchImpl = fetch
) {
  assertExecutable({ attributionTag, takerWallet });
  if (!apiKey && !signProof && !account) {
    throw new ExecutionBlocked(
      'Firm quote needs either a signer (keyless EIP-712 proof) or a Textile API key. Neither supplied.'
    );
  }
  const proofSigner =
    signProof ??
    (account
      ? ({ takerWallet: tw, chainId }) =>
          signTakerControl(account, { takerWallet: tw, chainId })
      : null);

  const body = {
    chainId: CHAIN_ID,
    sellToken: USDT.address,
    buyToken: CNGN.address,
    buyAmount: String(buyAmount), // exact-out: invoice amount is fixed
    taker: takerWallet,
  };
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};

  let { res, json } = await postRfq('/rfq/request', { body, headers, fetchImpl });

  if (res.status === 401 && !apiKey) {
    const reason = json?.error?.details?.reason;
    if (reason !== 'proof_of_control_required') {
      throw new Error(
        `Firm quote failed: HTTP 401 ${JSON.stringify(json).slice(0, 300)}`
      );
    }
    const takerProof = await proofSigner({ takerWallet, chainId: CHAIN_ID });
    ({ res, json } = await postRfq('/rfq/request', {
      body: { ...body, takerProof },
      headers,
      fetchImpl,
    }));
  }
  if (!res.ok) {
    throw new Error(
      `Firm quote failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  const data = json.data ?? json;
  if (data.status === 'no_quote') {
    return {
      status: 'no_quote',
      reason: data.reason ?? 'no_valid_quote',
      rfqId: data.rfqId ?? null,
      claimToken: data.claimToken ?? null,
      raw: data,
    };
  }
  const quote = normaliseQuote(data.quote ?? data);
  return {
    status: 'quoted',
    rfqId: data.rfqId ?? null,
    claimToken: data.claimToken ?? null,
    quote: {
      ...quote,
      reactor: data.quote?.reactor ?? null,
      expiresAt: data.quote?.expiresAt ?? quote.expiresAt ?? null,
    },
    approvalTx: data.transactions?.approval ?? null,
    swapTx: data.transactions?.swap ?? null,
    raw: data,
  };
}

function claimHeaders({ claimToken, apiKey }) {
  if (apiKey) return { Authorization: `Bearer ${apiKey}` };
  if (claimToken) return { 'X-Rfq-Claim': claimToken };
  throw new ExecutionBlocked(
    'RFQ follow-up calls need the claim token from the firm quote (or an API key).'
  );
}

/** Report the broadcast swap tx hash for an RFQ. Idempotent per docs. */
export async function submitRfq(
  { rfqId, claimToken, txHash, apiKey = null } = {},
  fetchImpl = fetch
) {
  const { res, json } = await postRfq(`/rfq/${rfqId}/submit`, {
    body: { txHash },
    headers: claimHeaders({ claimToken, apiKey }),
    fetchImpl,
  });
  if (!res.ok) {
    throw new Error(
      `RFQ submit failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  return json.data ?? json;
}

/** Release a firm quote we decided not to take (e.g. floor refusal). */
export async function cancelRfq(
  { rfqId, claimToken, apiKey = null } = {},
  fetchImpl = fetch
) {
  const { res, json } = await postRfq(`/rfq/${rfqId}/cancel`, {
    body: {},
    headers: claimHeaders({ claimToken, apiKey }),
    fetchImpl,
  });
  if (!res.ok) {
    throw new Error(
      `RFQ cancel failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  return json.data ?? json;
}

/** Read an RFQ's status (quoted / submitted / filled / failed / ...). */
export async function getRfqStatus(
  { rfqId, claimToken, apiKey = null } = {},
  fetchImpl = fetch
) {
  const res = await fetchImpl(`${TEXTILE_API_BASE}/rfq/${rfqId}`, {
    headers: claimHeaders({ claimToken, apiKey }),
    signal: AbortSignal.timeout(FIRM_QUOTE_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `RFQ status failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  return json.data ?? json;
}

/**
 * Execute a firm quote end-to-end.
 *
 * Order of operations (the safety-critical part):
 *   1. Guards (tag, wallets, supplier != taker).
 *   2. DETERMINISTIC FLOOR CHECK on the firm quote. REFUSE returns
 *      immediately: no balance read, no approval, no signature, no
 *      broadcast. The caller should cancel the RFQ.
 *   3. Expiry check, balance check.
 *   4. Approval (via the broadcaster; waits for it to land).
 *   5. Expiry re-check (docs: a slow approval can burn the 60s TTL).
 *   6. Broadcast the swap with the ERC-8021 suffix appended.
 *   7. Transfer the exact cNGN buy amount to the supplier wallet.
 *   8. Report the swap hash to Textile (best-effort: per docs a failed
 *      submit does not mean a failed swap, so errors are recorded on
 *      the result, not thrown).
 *
 * The broadcaster interface (see src/broadcaster.js for the viem one):
 *   readBalance(token) -> bigint
 *   ensureApproval({ token, reactor, amount, approvalTx }) -> txHash|null
 *   send({ to, data, value }) -> txHash        (waits for receipt)
 *   transfer({ token, to, amount }) -> txHash  (waits for receipt)
 */
export async function executePayment({
  firm,
  floorRate,
  supplierWallet,
  attributionTag,
  takerWallet,
  broadcaster = null,
  submitFn = null,
} = {}) {
  assertExecutable({ attributionTag, takerWallet });
  if (!supplierWallet || !/^0x[0-9a-fA-F]{40}$/.test(supplierWallet)) {
    throw new ExecutionBlocked('Supplier wallet missing or invalid. Refusing.');
  }
  if (supplierWallet.toLowerCase() === takerWallet.toLowerCase()) {
    throw new ExecutionBlocked(
      'Supplier wallet is the agent wallet itself. The payment must reach a recipient outside the team. Refusing.'
    );
  }
  if (!firm || firm.status !== 'quoted') {
    throw new ExecutionBlocked(
      `No live firm quote to execute (status: ${firm?.status ?? 'none'}). Refusing.`
    );
  }
  const quote = firm.quote;

  // THE FLOOR CHECK. Before anything is signed or sent.
  const verdict = checkFloor(quote, floorRate);
  if (verdict.verdict === 'REFUSE') {
    return {
      verdict: 'REFUSE',
      reasons: verdict.reasons,
      effectiveRate: verdict.effectiveRate,
      quote,
      approveTx: null,
      conversionTx: null,
      paymentTx: null,
    };
  }

  if (quote.expiresAt && Date.now() >= Date.parse(quote.expiresAt)) {
    throw new ExecutionBlocked(
      `Firm quote already expired at ${quote.expiresAt}. Request a new quote instead of sending.`
    );
  }
  if (!firm.swapTx?.to || !firm.swapTx?.data) {
    throw new ExecutionBlocked('Firm quote carries no swap transaction. Refusing.');
  }
  if (!quote.reactor) {
    throw new ExecutionBlocked('Firm quote carries no reactor (spender). Refusing.');
  }
  if (!broadcaster) {
    throw new ExecutionBlocked(
      'No broadcaster wired: cannot send transactions. Refusing.'
    );
  }

  const balance = await broadcaster.readBalance(USDT.address);
  if (BigInt(balance) < BigInt(quote.takerPays)) {
    throw new ExecutionBlocked(
      `Taker wallet is underfunded: balance ${balance} < takerPays ${quote.takerPays} (USDT base units). Refusing.`
    );
  }

  const approveTx = await broadcaster.ensureApproval({
    token: USDT.address,
    reactor: quote.reactor,
    amount: quote.takerPays,
    approvalTx: firm.approvalTx,
  });

  if (quote.expiresAt && Date.now() >= Date.parse(quote.expiresAt)) {
    throw new ExecutionBlocked(
      `Firm quote expired at ${quote.expiresAt} during approval. Do not send the swap; request a new quote.`
    );
  }

  const taggedData = appendAttributionTag(firm.swapTx.data, attributionTag);
  const conversionTx = await broadcaster.send({
    to: firm.swapTx.to,
    data: taggedData,
    value: firm.swapTx.value ?? '0',
  });
  const paymentTx = await broadcaster.transfer({
    token: CNGN.address,
    to: supplierWallet,
    amount: quote.buyAmount,
  });

  let submitError = null;
  const doSubmit =
    submitFn ??
    (({ txHash }) =>
      submitRfq({ rfqId: firm.rfqId, claimToken: firm.claimToken, txHash }));
  if (firm.rfqId) {
    try {
      await doSubmit({ txHash: conversionTx });
    } catch (e) {
      // Per docs, reporting is a courtesy; settlement reconciles on
      // chain. Record and continue rather than failing the payment.
      submitError = e.message;
    }
  }

  return {
    verdict: 'PAY',
    reasons: verdict.reasons,
    effectiveRate: verdict.effectiveRate,
    quote,
    approveTx,
    conversionTx,
    paymentTx,
    ...(submitError ? { submitError } : {}),
  };
}
