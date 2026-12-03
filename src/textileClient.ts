/**
 * Browser-side Textile FX client for the firm-quote half of the P2P
 * flow. Ports the proven agent-side flow (src/execute.js) to TypeScript
 * with the signer changed from the agent key to the connected wallet.
 *
 * Transport goes through the same-origin proxy in api/rfq/ because
 * Textile's API does not document CORS for browser origins. The proxy
 * passes status codes and bodies through untouched, which the
 * proof-of-control dance below depends on.
 *
 * Keyless firm-quote flow (Textile v2 docs): send the request unsigned;
 * on HTTP 401 with reason proof_of_control_required, sign the
 * TakerControl EIP-712 payload with the connected wallet and resend with
 * takerProof. One verified proof covers the wallet and chain for about
 * 12 hours. A no-quote answer is HTTP 200 with status no_quote.
 */
import type { Address, Hex } from 'viem';
import { CELO_CHAIN_ID, CNGN_ADDRESS, USDT_ADDRESS, type TypedDataPayload } from './wallet';

export const RFQ_PROXY_BASE = '/api/rfq';

/** Firm requests can be held by the server for about 70 seconds worst case. */
export const FIRM_QUOTE_TIMEOUT_MS = 75_000;

export type TakerProof = { nonce: string; issuedAt: number; signature: string };

export type FirmQuote = {
  /** USDT the taker pays, base units, fee included. */
  takerPays: string;
  /** cNGN the taker receives, base units. */
  buyAmount: string;
  feeAmount: string | null;
  reactor: string | null;
  expiresAt: string | null;
};

export type FirmQuoteNumbers = {
  takerPaysUSDT: number;
  buyAmountCNGN: number;
  feeUSDT: number | null;
  effectiveRate: number;
};

export type TextileTx = { to: string; data: string; value?: string };

export type FirmQuoteResult =
  | {
      status: 'quoted';
      rfqId: string | null;
      claimToken: string | null;
      quote: FirmQuote;
      approvalTx: TextileTx | null;
      swapTx: TextileTx | null;
      raw: Record<string, unknown>;
    }
  | {
      status: 'no_quote';
      reason: string;
      rfqId: string | null;
      claimToken: string | null;
      /** cNGN base units the corridor can currently fill, when shared. */
      availableBuyAmount: string | null;
      raw: Record<string, unknown>;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function amountString(value: unknown): string | null {
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

/** Normalise a raw Textile quote payload, mirroring the agent's normaliseQuote. */
export function normaliseFirmQuote(raw: Record<string, unknown>): FirmQuote {
  const takerPays = amountString(raw.takerPays);
  const buyAmount = amountString(raw.buyAmount);
  if (takerPays === null || buyAmount === null) {
    throw new Error('The exchange sent back a quote we could not read. Please try again.');
  }
  return {
    takerPays,
    buyAmount,
    feeAmount: raw.feeAmount == null ? null : amountString(raw.feeAmount),
    reactor: stringOrNull(raw.reactor),
    expiresAt: stringOrNull(raw.expiresAt),
  };
}

/** Display and floor-check numbers for a firm quote. */
export function firmQuoteNumbers(quote: FirmQuote): FirmQuoteNumbers {
  const takerPaysUSDT = Number(BigInt(quote.takerPays)) / 1e6;
  const buyAmountCNGN = Number(BigInt(quote.buyAmount)) / 1e6;
  return {
    takerPaysUSDT,
    buyAmountCNGN,
    feeUSDT: quote.feeAmount === null ? null : Number(BigInt(quote.feeAmount)) / 1e6,
    effectiveRate: buyAmountCNGN / takerPaysUSDT,
  };
}

/**
 * The EIP-712 TakerControl typed-data payload, exactly as the Textile
 * v2 authentication docs specify and as the agent builds it:
 * domain { name: 'Textile Taker Control', version: '1', chainId },
 * message { taker, chainId, nonce, issuedAt } with uint256 fields as
 * BigInt and issuedAt in Unix milliseconds.
 */
export function buildTakerControlTypedData({
  takerWallet, chainId = CELO_CHAIN_ID, nonce, issuedAt,
}: {
  takerWallet: Address;
  chainId?: number;
  nonce: Hex;
  issuedAt: number;
}): TypedDataPayload {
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

function randomNonce(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let hex = '0x';
  bytes.forEach(byte => { hex += byte.toString(16).padStart(2, '0'); });
  return hex as Hex;
}

/**
 * Build the signProof callback requestFirmQuote needs, from any
 * typed-data signer. In the product that signer is the connected
 * wallet (signTypedDataWithWallet in wallet.ts).
 */
export function makeTakerProofSigner(
  sign: (payload: TypedDataPayload) => Promise<Hex>,
  takerWallet: Address,
): () => Promise<TakerProof> {
  return async () => {
    const nonce = randomNonce();
    const issuedAt = Date.now();
    const payload = buildTakerControlTypedData({ takerWallet, nonce, issuedAt });
    const signature = await sign(payload);
    return { nonce, issuedAt, signature };
  };
}

async function postRfq(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${RFQ_PROXY_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body == null ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(FIRM_QUOTE_TIMEOUT_MS),
  });
  const json: unknown = await response.json().catch(() => ({}));
  return { status: response.status, json: isRecord(json) ? json : {} };
}

function claimHeaders(claimToken: string | null): Record<string, string> {
  if (!claimToken) throw new Error('This quote is missing its claim token, so we cannot follow it up. Please request a new quote.');
  return { 'X-Rfq-Claim': claimToken };
}

/**
 * Request a firm quote bound to the taker's wallet (exact-out: the
 * invoice amount is fixed). Signs the proof of control with the
 * connected wallet only when the venue asks for it.
 */
export async function requestFirmQuote({
  buyAmount, takerWallet, signProof,
}: {
  /** Invoice amount in cNGN base units. */
  buyAmount: string;
  takerWallet: Address;
  signProof: () => Promise<TakerProof>;
}): Promise<FirmQuoteResult> {
  const body = {
    chainId: CELO_CHAIN_ID,
    sellToken: USDT_ADDRESS,
    buyToken: CNGN_ADDRESS,
    buyAmount: String(buyAmount),
    taker: takerWallet,
  };
  let { status, json } = await postRfq('/request', body);
  if (status === 401) {
    const error = isRecord(json.error) ? json.error : null;
    const details = error && isRecord(error.details) ? error.details : null;
    if (!details || details.reason !== 'proof_of_control_required') {
      throw new Error('The exchange would not accept this wallet for a quote. Please try again.');
    }
    const takerProof = await signProof();
    ({ status, json } = await postRfq('/request', { ...body, takerProof }));
  }
  if (status < 200 || status >= 300) {
    // Surface the venue's own reason for the two cases a user can act
    // on; everything else keeps the generic line.
    const errRec = isRecord(json.error) ? json.error : null;
    const errMsg = errRec ? stringOrNull(errRec.message) : null;
    const errDetails = errRec && isRecord(errRec.details) ? errRec.details : null;
    if (errDetails && errDetails.reason === 'insufficient_funds') {
      const needed = amountString(errDetails.required);
      const held = amountString(errDetails.available);
      if (needed && held) {
        const fmt = (a: string) => (Number(BigInt(a)) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 4 });
        throw new Error(`Your wallet does not hold enough USDT for this payment. It needs about ${fmt(needed)} USDT and your wallet holds ${fmt(held)} USDT. Top up your wallet and try again.`);
      }
    }
    if (errMsg && errMsg.includes('below the RFQ minimum')) {
      const match = errMsg.match(/(\d+)\s*atomic units/);
      if (match) {
        const minCngn = Math.round(Number(BigInt(match[1])) / 1e6).toLocaleString('en-US');
        throw new Error(`This invoice is below the exchange's minimum for a firm payment, about ₦${minCngn} right now. A larger invoice will go through.`);
      }
    }
    throw new Error('We could not get a firm quote from the exchange. Please try again.');
  }
  const data = isRecord(json.data) ? json.data : json;
  if (data.status === 'no_quote') {
    return {
      status: 'no_quote',
      reason: stringOrNull(data.reason) ?? 'no_valid_quote',
      rfqId: stringOrNull(data.rfqId),
      claimToken: stringOrNull(data.claimToken),
      availableBuyAmount: amountString(data.availableBuyAmount),
      raw: data,
    };
  }
  const rawQuote = isRecord(data.quote) ? data.quote : data;
  const quote = normaliseFirmQuote(rawQuote);
  const transactions = isRecord(data.transactions) ? data.transactions : {};
  const approvalTx = isRecord(transactions.approval) ? (transactions.approval as TextileTx) : null;
  const swapTx = isRecord(transactions.swap) ? (transactions.swap as TextileTx) : null;
  return {
    status: 'quoted',
    rfqId: stringOrNull(data.rfqId),
    claimToken: stringOrNull(data.claimToken),
    quote: {
      ...quote,
      reactor: stringOrNull(rawQuote.reactor) ?? quote.reactor,
      expiresAt: stringOrNull(rawQuote.expiresAt) ?? quote.expiresAt,
    },
    approvalTx,
    swapTx,
    raw: data,
  };
}

/** Report the broadcast swap hash for an RFQ. A courtesy; settlement reconciles on chain. */
export async function submitRfq({ rfqId, claimToken, txHash }: { rfqId: string; claimToken: string | null; txHash: string }): Promise<Record<string, unknown>> {
  const { status, json } = await postRfq(`/${encodeURIComponent(rfqId)}/submit`, { txHash }, claimHeaders(claimToken));
  if (status < 200 || status >= 300) {
    throw new Error('We could not report this payment to the exchange. The payment itself is still on chain.');
  }
  return isRecord(json.data) ? json.data : json;
}

/** Release a firm quote we decided not to take, for example after a floor refusal. */
export async function cancelRfq({ rfqId, claimToken }: { rfqId: string; claimToken: string | null }): Promise<Record<string, unknown>> {
  const { status, json } = await postRfq(`/${encodeURIComponent(rfqId)}/cancel`, {}, claimHeaders(claimToken));
  if (status < 200 || status >= 300) {
    throw new Error('We could not release this quote. It expires on its own shortly.');
  }
  return isRecord(json.data) ? json.data : json;
}

/** Read an RFQ's status (quoted, submitted, filled, failed). */
export async function getRfqStatus({ rfqId, claimToken }: { rfqId: string; claimToken: string | null }): Promise<Record<string, unknown>> {
  const response = await fetch(`${RFQ_PROXY_BASE}/${encodeURIComponent(rfqId)}`, {
    headers: claimHeaders(claimToken),
    cache: 'no-store',
    signal: AbortSignal.timeout(FIRM_QUOTE_TIMEOUT_MS),
  });
  const json: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error('We could not read the status of this quote. Please try again.');
  }
  const record = isRecord(json) ? json : {};
  return isRecord(record.data) ? record.data : record;
}
