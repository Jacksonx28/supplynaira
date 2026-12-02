import { useCallback, useEffect, useState } from 'react';

export type PublicReceipt = {
  id: string;
  timestamp: string;
  supplier: string;
  invoiceCNGN: number;
  usdtQuoted: number | null;
  usdtPaid: number | null;
  feeUSDT: number | null;
  rate: number;
  floor: number;
  benchmark: number | null;
  decision: string;
  status: string;
  reasons: string[];
  swapTx: string | null;
  paymentTx: string | null;
  /** Present only on records from the non-custodial P2P flow. */
  mode?: string;
  rfqId?: string | null;
  importer?: string;
  attestation?: { payloadHash: string; signature: string | null; status: string } | null;
};
export type PublicLedgerState = { receipts: PublicReceipt[]; loading: boolean; error: string; reload: () => void };
export type ReceiptKind = 'paid' | 'refused' | 'dry-run' | 'recorded';

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const nullableAmount = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
const nullableHash = (value: unknown): value is string | null => value === null || (typeof value === 'string' && value.length <= 256);

/** Keep source decimals intact; invalid data never becomes payment evidence. */
export function parsePublicLedger(value: unknown): PublicReceipt[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new Error('The public ledger has an unreadable format.');
  const ids = new Set<string>();
  return value.map((row): PublicReceipt => {
    if (!isRecord(row) || typeof row.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id) || ids.has(row.id) ||
      typeof row.timestamp !== 'string' || row.timestamp.length > 40 || !Number.isFinite(Date.parse(row.timestamp)) ||
      typeof row.supplier !== 'string' || !row.supplier || row.supplier.length > 256 ||
      !positive(row.invoiceCNGN) || !positive(row.rate) || !positive(row.floor) ||
      !nullableAmount(row.usdtQuoted) || !nullableAmount(row.usdtPaid) || !nullableAmount(row.feeUSDT) || !nullableAmount(row.benchmark) ||
      typeof row.decision !== 'string' || !/^[A-Z_]{1,40}$/.test(row.decision) ||
      typeof row.status !== 'string' || !/^[A-Z_]{1,40}$/.test(row.status) ||
      !Array.isArray(row.reasons) || row.reasons.length > 100 || !row.reasons.every(reason => typeof reason === 'string' && reason.length <= 2000) ||
      !nullableHash(row.swapTx) || !nullableHash(row.paymentTx)) throw new Error('A public receipt could not be validated. Please try again later.');
    ids.add(row.id);
    const receipt: PublicReceipt = { id: row.id, timestamp: row.timestamp, supplier: row.supplier, invoiceCNGN: row.invoiceCNGN,
      usdtQuoted: row.usdtQuoted, usdtPaid: row.usdtPaid, feeUSDT: row.feeUSDT, rate: row.rate, floor: row.floor,
      benchmark: row.benchmark, decision: row.decision, status: row.status, reasons: row.reasons as string[], swapTx: row.swapTx, paymentTx: row.paymentTx };
    if (row.mode !== undefined) {
      if (typeof row.mode !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(row.mode)) throw new Error('A public receipt could not be validated. Please try again later.');
      receipt.mode = row.mode;
    }
    if (row.rfqId !== undefined) {
      if (row.rfqId !== null && (typeof row.rfqId !== 'string' || row.rfqId.length > 256)) throw new Error('A public receipt could not be validated. Please try again later.');
      receipt.rfqId = row.rfqId;
    }
    if (row.importer !== undefined) {
      if (typeof row.importer !== 'string' || row.importer.length > 256) throw new Error('A public receipt could not be validated. Please try again later.');
      receipt.importer = row.importer;
    }
    if (row.attestation !== undefined) {
      const att = row.attestation;
      if (att !== null && (!isRecord(att) || typeof att.payloadHash !== 'string' || att.payloadHash.length > 256 ||
        (att.signature !== null && typeof att.signature !== 'string') ||
        typeof att.status !== 'string' || att.status.length > 80)) throw new Error('A public receipt could not be validated. Please try again later.');
      receipt.attestation = att === null ? null : {
        payloadHash: att.payloadHash as string,
        signature: att.signature as string | null,
        status: att.status as string,
      };
    }
    return receipt;
  }).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function celoscanTxUrl(hash: string | null): string | null {
  return hash && /^0x[a-fA-F0-9]{64}$/.test(hash) ? `https://celoscan.io/tx/${hash}` : null;
}
export function celoscanAddressUrl(address: string): string | null {
  return /^0x[a-fA-F0-9]{40}$/.test(address) ? `https://celoscan.io/address/${address}` : null;
}
export function getReceiptKind(receipt: PublicReceipt): ReceiptKind {
  if (receipt.status === 'DRY_RUN') return 'dry-run';
  if (receipt.decision === 'REFUSED' || receipt.status === 'REFUSED') return 'refused';
  if (['FAILED', 'PENDING', 'CANCELLED'].includes(receipt.status)) return 'recorded';
  if ((receipt.decision === 'PAY' || receipt.decision === 'PAID') && celoscanTxUrl(receipt.paymentTx)) return 'paid';
  return 'recorded';
}
export function getLedgerStats(receipts: PublicReceipt[]) {
  const live = receipts.filter(receipt => receipt.status !== 'DRY_RUN');
  const paid = live.filter(receipt => getReceiptKind(receipt) === 'paid');
  return { records: receipts.length, liveRecords: live.length, payments: paid.length,
    paidCNGN: paid.reduce((total, receipt) => total + receipt.invoiceCNGN, 0),
    refusals: live.filter(receipt => getReceiptKind(receipt) === 'refused').length,
    dryRuns: receipts.length - live.length };
}

/** Pass false when a parent supplies one shared ledger state to several views. */
export function usePublicLedger(enabled = true): PublicLedgerState {
  const [receipts, setReceipts] = useState<PublicReceipt[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    const controller = new AbortController();
    let cancelled = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    setLoading(true); setError('');
    void (async () => {
      try {
        const response = await fetch('/receipts.json', { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('The public ledger is unavailable right now. Please try again.');
        const validated = parsePublicLedger(await response.json());
        if (!cancelled) setReceipts(validated);
      } catch (problem) {
        if (!cancelled) setError(timedOut ? 'The public ledger took too long to respond. Please try again.' : problem instanceof Error && !(problem instanceof SyntaxError) ? problem.message : 'The public ledger returned an unreadable response. Please try again.');
      } finally {
        clearTimeout(timer);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, [enabled, revision]);
  return { receipts, loading, error, reload };
}
