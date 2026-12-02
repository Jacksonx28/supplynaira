/**
 * Non-custodial P2P execution: the agent processes the transaction, the
 * user's wallet holds and moves the money.
 *
 * Sequence, mirroring the proven agent-side executePayment with the
 * taker changed to the importer's connected wallet:
 *   1. Guards: valid supplier wallet, supplier is not the taker.
 *   2. Firm quote from Textile, bound to the importer's wallet.
 *   3. Deterministic floor check on the firm quote, BEFORE any
 *      transaction is sent to the wallet. A refusal requests no
 *      approval, no swap and no transfer signature, and the RFQ is
 *      released.
 *   4. Balance and expiry checks.
 *   5. Approval, only when the standing allowance is short.
 *   6. Expiry re-check, because a slow approval can burn the quote.
 *   7. The tagged swap: USDT leaves the importer's wallet, the exact
 *      invoice amount of cNGN lands back in the importer's wallet.
 *   8. The payment leg: a plain cNGN transfer to the supplier.
 *   9. Best-effort report of the swap hash to Textile.
 *  10. The SupplyNaira fee leg, only when a fee applies (never before
 *      the supplier is paid).
 *
 * No wallet other than the importer's and the supplier's ever holds the
 * funds. If the session stops after step 7, the cNGN is in the
 * importer's own wallet and resumeSupplierTransfer finishes the job.
 */
import type { Address, Hex } from 'viem';
import { appendAttributionSuffix, ATTRIBUTION_TAG } from './attribution';
import {
  cancelRfq, firmQuoteNumbers, makeTakerProofSigner, requestFirmQuote, submitRfq,
  type FirmQuoteResult,
} from './textileClient';
import {
  AGENT_ID, AGENT_IDENTITY, AGENT_WALLET, CNGN_ADDRESS, FEE_WALLET, USDT_ADDRESS,
  ensureApproval, isWalletAddress, readTokenBalance, sendWalletTransaction,
  signTypedDataWithWallet, transferToken, WalletActionCancelled, type WalletSession,
} from './wallet';

/**
 * SupplyNaira fee in basis points of the invoice, collected as a
 * separate cNGN transfer after the supplier is paid. Ships at 0: no fee
 * is collected until the percentage is set here. Independently of the
 * percentage, every importer's first completed P2P payment is free.
 */
export const FEE_BPS = 0;

const COMPLETED_KEY = 'supplynaira.p2p-completed.v1';

/** The order details the payment step needs. Structurally matches PaymentInstruction. */
export type P2pOrderInput = {
  id: string;
  invoiceCNGN: number;
  floor: number;
  supplierWallet: string;
  supplierName: string;
};

export type P2pStage =
  | 'firm-quote' | 'floor-check' | 'approval' | 'swap' | 'transfer' | 'report' | 'fee' | 'done';

export type P2pProgress = { stage: P2pStage; message: string };

export type P2pAttestation = {
  scheme: 'EIP-191';
  /** The registered agent identity this attestation speaks for. */
  agentId: number;
  agentIdentity: string;
  agentWallet: string;
  /** Canonical receipt text the agent signs when the receipt is published. */
  payload: string;
  /** SHA-256 of the payload, hex. */
  payloadHash: string;
  /** Filled in when the agent signs at publication time. Null in the browser. */
  signature: string | null;
  status: 'pending-agent-signature';
};

export type P2pReceiptDraft = {
  mode: 'p2p';
  orderId: string;
  timestamp: string;
  rfqId: string | null;
  importerWallet: string;
  supplierWallet: string;
  invoiceCNGN: number;
  floor: number;
  effectiveRate: number;
  takerPaysUSDT: number;
  feeUSDT: number | null;
  approvalTx: string | null;
  swapTx: string;
  paymentTx: string;
  /** SupplyNaira fee actually collected, in cNGN. Zero on a first payment or while FEE_BPS is 0. */
  supplyNairaFeeCNGN: number;
  feeTx: string | null;
  attestation: P2pAttestation;
};

export type P2pResult =
  | { verdict: 'PAID'; receipt: P2pReceiptDraft; submitError?: string; feeError?: string }
  | { verdict: 'REFUSE'; effectiveRate: number; floor: number; rfqId: string | null }
  | { verdict: 'NO_QUOTE'; availableBuyAmountCNGN: number | null; rfqId: string | null };

/** The conversion finished but the supplier leg did not. The cNGN is in the importer's wallet. */
export class P2pConvertedNotSent extends Error {
  readonly conversionTx: string;
  readonly buyAmountBaseUnits: string;
  constructor(conversionTx: string, buyAmountBaseUnits: string, cause?: unknown) {
    super('Your conversion finished, but the payment to your supplier did not go through. Your cNGN is in your own wallet, not with us. Tap finish to send it to your supplier.');
    this.name = 'P2pConvertedNotSent';
    this.conversionTx = conversionTx;
    this.buyAmountBaseUnits = buyAmountBaseUnits;
    if (cause !== undefined) this.cause = cause;
  }
}

/** Convert a whole-token amount (up to 6 decimal places) to base units. */
export function toBaseUnits(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('That amount is not valid. Check the invoice and try again.');
  const text = String(amount);
  const [whole, fraction = ''] = text.split('.');
  if (!/^\d+$/.test(whole) || (fraction !== '' && !/^\d+$/.test(fraction)) || fraction.length > 6) {
    throw new Error('That amount is not valid. Check the invoice and try again.');
  }
  return (BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))).toString();
}

export function fromBaseUnits(baseUnits: string): number {
  return Number(BigInt(baseUnits)) / 1e6;
}

/** Build the tagged swap calldata. Pure, so the dry run can decode and verify it. */
export function buildTaggedSwapData(swapData: string): string {
  return appendAttributionSuffix(swapData, ATTRIBUTION_TAG);
}

/** The fee for one payment, in cNGN base units, before the first-free rule. */
export function computeFeeCngnBaseUnits(buyAmountBaseUnits: bigint, bps: number = FEE_BPS): bigint {
  if (bps <= 0) return 0n;
  return (buyAmountBaseUnits * BigInt(bps)) / 10_000n;
}

/** A fee is due only from an importer's second completed payment onward, and only when switched on. */
export function feeApplies(completedPaymentsBefore: number, bps: number = FEE_BPS): boolean {
  return bps > 0 && completedPaymentsBefore >= 1;
}

function readCompletedMap(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(COMPLETED_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const map: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) map[key] = Math.floor(value);
    }
    return map;
  } catch { return {}; }
}

/** How many P2P payments this importer has completed, per this browser. */
export function getCompletedP2pCount(importerWallet: string): number {
  return readCompletedMap()[importerWallet.toLowerCase()] ?? 0;
}

function recordCompletedP2pPayment(importerWallet: string): void {
  try {
    const map = readCompletedMap();
    const key = importerWallet.toLowerCase();
    map[key] = (map[key] ?? 0) + 1;
    localStorage.setItem(COMPLETED_KEY, JSON.stringify(map));
  } catch { /* Counting is best-effort; the payment itself already settled. */ }
}

async function sha256Hex(text: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    let hex = '';
    new Uint8Array(digest).forEach(byte => { hex += byte.toString(16).padStart(2, '0'); });
    return hex;
  } catch {
    return '';
  }
}

async function buildReceipt(args: {
  order: P2pOrderInput;
  rfqId: string | null;
  importerWallet: string;
  effectiveRate: number;
  takerPaysUSDT: number;
  feeUSDT: number | null;
  approvalTx: string | null;
  swapTx: string;
  paymentTx: string;
  feeCNGN: number;
  feeTx: string | null;
}): Promise<P2pReceiptDraft> {
  const payload = [
    'supplynaira-receipt-v1', args.order.id, args.rfqId ?? '', args.importerWallet.toLowerCase(),
    args.order.supplierWallet.toLowerCase(), String(args.order.invoiceCNGN), String(args.effectiveRate),
    args.swapTx, args.paymentTx,
  ].join('|');
  return {
    mode: 'p2p',
    orderId: args.order.id,
    timestamp: new Date().toISOString(),
    rfqId: args.rfqId,
    importerWallet: args.importerWallet,
    supplierWallet: args.order.supplierWallet,
    invoiceCNGN: args.order.invoiceCNGN,
    floor: args.order.floor,
    effectiveRate: args.effectiveRate,
    takerPaysUSDT: args.takerPaysUSDT,
    feeUSDT: args.feeUSDT,
    approvalTx: args.approvalTx,
    swapTx: args.swapTx,
    paymentTx: args.paymentTx,
    supplyNairaFeeCNGN: args.feeCNGN,
    feeTx: args.feeTx,
    attestation: {
      scheme: 'EIP-191',
      agentId: AGENT_ID,
      agentIdentity: AGENT_IDENTITY,
      agentWallet: AGENT_WALLET,
      payload,
      payloadHash: await sha256Hex(payload),
      signature: null,
      status: 'pending-agent-signature',
    },
  };
}

function assertExecutableOrder(session: WalletSession, order: P2pOrderInput): Address {
  if (!isWalletAddress(order.supplierWallet)) {
    throw new Error('The supplier wallet for this order is not complete. Ask your supplier to confirm it, then try again.');
  }
  const supplier = order.supplierWallet as Address;
  if (supplier.toLowerCase() === session.address.toLowerCase()) {
    throw new Error('The supplier wallet is your own wallet. A payment must reach someone else, so this cannot run.');
  }
  return supplier;
}

function assertNotExpired(expiresAt: string | null, when: string): void {
  if (expiresAt && Date.now() >= Date.parse(expiresAt)) {
    throw new Error(`This quote expired ${when}. No money moved. Please run the payment again for a fresh quote.`);
  }
}

/** The supplier leg on its own, so a converted order can be finished later. */
export async function sendSupplierTransfer(
  session: WalletSession,
  supplierWallet: string,
  buyAmountBaseUnits: string,
): Promise<Hex> {
  if (!isWalletAddress(supplierWallet)) {
    throw new Error('The supplier wallet for this order is not complete. Ask your supplier to confirm it, then try again.');
  }
  return transferToken(session, CNGN_ADDRESS, supplierWallet as Address, BigInt(buyAmountBaseUnits));
}

/**
 * Finish an order whose conversion already landed (the resume action).
 * Sends only the supplier leg, then records the completion and returns
 * a receipt draft built from the stored conversion details.
 */
export async function resumeSupplierTransfer(args: {
  session: WalletSession;
  order: P2pOrderInput;
  conversionTx: string;
  rfqId: string | null;
  effectiveRate: number;
  takerPaysUSDT: number;
  feeUSDT: number | null;
  approvalTx: string | null;
  onProgress?: (progress: P2pProgress) => void;
}): Promise<P2pReceiptDraft> {
  const { session, order, onProgress } = args;
  const supplier = assertExecutableOrder(session, order);
  const buyAmount = toBaseUnits(order.invoiceCNGN);
  onProgress?.({ stage: 'transfer', message: `Sending ₦${order.invoiceCNGN.toLocaleString('en-NG')} to ${order.supplierName || 'your supplier'}…` });
  const paymentTx = await sendSupplierTransfer(session, supplier, buyAmount);
  recordCompletedP2pPayment(session.address);
  return buildReceipt({
    order, rfqId: args.rfqId, importerWallet: session.address, effectiveRate: args.effectiveRate,
    takerPaysUSDT: args.takerPaysUSDT, feeUSDT: args.feeUSDT, approvalTx: args.approvalTx,
    swapTx: args.conversionTx, paymentTx, feeCNGN: 0, feeTx: null,
  });
}

/**
 * Run one P2P payment end to end. Throws WalletActionCancelled when the
 * user closes a wallet prompt, P2pConvertedNotSent when the conversion
 * landed but the supplier leg did not, and plain Errors with full
 * sentences for everything else.
 */
export async function executeP2pPayment(args: {
  session: WalletSession;
  order: P2pOrderInput;
  onProgress?: (progress: P2pProgress) => void;
}): Promise<P2pResult> {
  const { session, order, onProgress } = args;
  const supplier = assertExecutableOrder(session, order);
  const buyAmount = toBaseUnits(order.invoiceCNGN);

  onProgress?.({ stage: 'firm-quote', message: 'Checking the live rate against your floor…' });
  const signProof = makeTakerProofSigner(
    payload => signTypedDataWithWallet(session, payload),
    session.address,
  );
  const firm: FirmQuoteResult = await requestFirmQuote({ buyAmount, takerWallet: session.address, signProof });

  if (firm.status === 'no_quote') {
    return {
      verdict: 'NO_QUOTE',
      availableBuyAmountCNGN: firm.availableBuyAmount !== null ? fromBaseUnits(firm.availableBuyAmount) : null,
      rfqId: firm.rfqId,
    };
  }

  const numbers = firmQuoteNumbers(firm.quote);

  // THE FLOOR CHECK. Before any transaction is offered to the wallet.
  onProgress?.({ stage: 'floor-check', message: 'Checking the live rate against your floor…' });
  if (numbers.effectiveRate < order.floor) {
    if (firm.rfqId) {
      try { await cancelRfq({ rfqId: firm.rfqId, claimToken: firm.claimToken }); } catch { /* The quote expires on its own. */ }
    }
    return { verdict: 'REFUSE', effectiveRate: numbers.effectiveRate, floor: order.floor, rfqId: firm.rfqId };
  }

  assertNotExpired(firm.quote.expiresAt, 'before it could be used');
  if (!firm.swapTx || !firm.swapTx.to || !firm.swapTx.data) {
    throw new Error('The exchange quote did not include the conversion step. No money moved. Please try again.');
  }
  if (!firm.quote.reactor || !isWalletAddress(firm.quote.reactor)) {
    throw new Error('The exchange quote did not say who may take your USDT. No money moved. Please try again.');
  }
  const reactor = firm.quote.reactor as Address;

  const usdtBalance = await readTokenBalance(session, USDT_ADDRESS);
  if (usdtBalance < BigInt(firm.quote.takerPays)) {
    throw new Error('Your wallet does not hold enough USDT for this payment. Add USDT on Celo, then try again.');
  }

  onProgress?.({ stage: 'approval', message: 'Step 1 of 2: approve in your wallet. This lets the exchange take exactly the amount shown, nothing more.' });
  const approvalTx = await ensureApproval(session, {
    token: USDT_ADDRESS,
    reactor,
    amount: BigInt(firm.quote.takerPays),
    approvalTx: firm.approvalTx,
  });

  assertNotExpired(firm.quote.expiresAt, 'while the approval was confirming');

  onProgress?.({ stage: 'swap', message: 'Step 2 of 2: confirm the conversion in your wallet.' });
  if (!isWalletAddress(firm.swapTx.to) || !/^0x(?:[0-9a-fA-F]{2})*$/.test(firm.swapTx.data)) {
    throw new Error('The conversion step from the exchange looks wrong. No money moved. Please try again.');
  }
  const taggedData = buildTaggedSwapData(firm.swapTx.data);
  const conversionTx = await sendWalletTransaction(session, {
    to: firm.swapTx.to as Address,
    data: taggedData as Hex,
    value: firm.swapTx.value ? BigInt(firm.swapTx.value) : 0n,
  });

  onProgress?.({ stage: 'transfer', message: `Sending ₦${order.invoiceCNGN.toLocaleString('en-NG')} to ${order.supplierName || 'your supplier'}…` });
  let paymentTx: Hex;
  try {
    paymentTx = await sendSupplierTransfer(session, supplier, firm.quote.buyAmount);
  } catch (error) {
    if (error instanceof WalletActionCancelled) throw new P2pConvertedNotSent(conversionTx, firm.quote.buyAmount, error);
    throw new P2pConvertedNotSent(conversionTx, firm.quote.buyAmount, error);
  }

  let submitError: string | undefined;
  if (firm.rfqId) {
    onProgress?.({ stage: 'report', message: 'Recording your payment…' });
    try {
      await submitRfq({ rfqId: firm.rfqId, claimToken: firm.claimToken, txHash: conversionTx });
    } catch (error) {
      // Reporting is a courtesy. Settlement reconciles on chain either way.
      submitError = error instanceof Error ? error.message : 'The payment report did not go through.';
    }
  }

  const completedBefore = getCompletedP2pCount(session.address);
  let feeTx: string | null = null;
  let feeCngn = 0n;
  let feeError: string | undefined;
  if (feeApplies(completedBefore)) {
    feeCngn = computeFeeCngnBaseUnits(BigInt(firm.quote.buyAmount));
    if (feeCngn > 0n) {
      onProgress?.({ stage: 'fee', message: 'Confirm the SupplyNaira fee in your wallet. Your supplier has already been paid.' });
      try {
        feeTx = await transferToken(session, CNGN_ADDRESS, FEE_WALLET, feeCngn);
      } catch {
        // The supplier is paid. A declined or failed fee leg never
        // unwinds the payment; it is simply recorded as not collected.
        feeError = 'The fee step did not go through. Your supplier was still paid in full.';
        feeCngn = 0n;
      }
    }
  }

  recordCompletedP2pPayment(session.address);
  const receipt = await buildReceipt({
    order, rfqId: firm.rfqId, importerWallet: session.address, effectiveRate: numbers.effectiveRate,
    takerPaysUSDT: numbers.takerPaysUSDT, feeUSDT: numbers.feeUSDT, approvalTx,
    swapTx: conversionTx, paymentTx, feeCNGN: fromBaseUnits(feeCngn.toString()), feeTx,
  });
  onProgress?.({ stage: 'done', message: 'Done. Your supplier has been paid.' });
  return { verdict: 'PAID', receipt, ...(submitError ? { submitError } : {}), ...(feeError ? { feeError } : {}) };
}
