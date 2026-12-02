/** Payment instructions: shared, agreed, then funded. This module never moves money. */
import type { LiveQuote } from './liveQuote';

export const AGENT_WALLET = '0xEaf286E0A356685D0A0B313304eF41882528811E';

export type PaymentInstruction = {
  id: string;
  createdAt: string;
  importerName: string;
  supplierName: string;
  supplierWallet: string;
  invoiceRef: string;
  invoiceCNGN: number;
  floor: number;
  quote: LiveQuote;
  status: 'awaiting-agreement' | 'agreed' | 'funded' | 'cancelled'
    | 'converting' | 'converted' | 'paying' | 'paid' | 'refused';
  /** Set on orders paid through the non-custodial P2P flow. Absent on custodial-era orders. */
  mode?: 'p2p';
  rfqId?: string | null;
  approvalTx?: string | null;
  swapTx?: string | null;
  paymentTx?: string | null;
  takerWallet?: string;
  effectiveRatePaid?: number;
};

/** The fields carried in a supplier share link. */
export type SharePayload = {
  id: string;
  createdAt: string;
  importerName: string;
  supplierName: string;
  supplierWallet: string;
  invoiceRef: string;
  invoiceCNGN: number;
  floor: number;
  quote: LiveQuote;
};

export type CounterOffer = {
  instructionId: string;
  proposer: 'importer' | 'supplier';
  proposedRate: number;
  invoiceCNGN: number;
  floor: number;
  supplierWallet: string;
  importerName: string;
  supplierName: string;
  quote: LiveQuote;
};

const STORAGE_KEY = 'supplynaira.payments.v1';
const MAX_INSTRUCTIONS = 20;
const WALLET_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export function isValidWalletAddress(value: string): boolean {
  return WALLET_PATTERN.test(value);
}

/** Display maths only: the USDT an invoice needs at a given rate. */
export function usdtForRate(invoiceCNGN: number, rate: number): number {
  return invoiceCNGN / rate;
}

/** Remove thousand separator commas from a money input's displayed text. */
export function stripGrouping(value: string): string {
  return value.replace(/,/g, '');
}

/**
 * Display formatting for money inputs: group the whole part with commas
 * (en-US) so long amounts stay readable while typing. The value stored by
 * callers stays the plain number text; this only shapes what is shown.
 * Partial input such as a trailing decimal point is preserved, the fraction
 * is left exactly as typed, and anything that is not a partial number is
 * returned unchanged so existing validation can flag it.
 */
export function formatGroupedInput(raw: string): string {
  const clean = stripGrouping(raw);
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!match || (match[1] === '' && match[2] === undefined)) return clean;
  const whole = match[1].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return match[2] === undefined ? whole : `${whole}.${match[2]}`;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isoDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function shortText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function walletOrEmpty(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || WALLET_PATTERN.test(value));
}

function readQuote(value: unknown): LiveQuote | null {
  if (!record(value) || !positive(value.takerPaysUSDT) || !positive(value.buyAmountCNGN) ||
      value.buyAmountCNGN > 100_000_000 || !positive(value.effectiveRate) || !isoDate(value.quotedAt)) return null;
  const fee = value.feeUSDT;
  if (fee !== null && (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > value.takerPaysUSDT)) return null;
  const calculatedRate = value.buyAmountCNGN / value.takerPaysUSDT;
  if (!Number.isFinite(calculatedRate) || Math.abs(calculatedRate - value.effectiveRate) > Math.max(1, calculatedRate) * 1e-10) return null;
  return { takerPaysUSDT: value.takerPaysUSDT, buyAmountCNGN: value.buyAmountCNGN, feeUSDT: fee, effectiveRate: value.effectiveRate, quotedAt: value.quotedAt };
}

function encodeJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeJson(value: string): unknown {
  try {
    if (!value || value.length > 20000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch { return null; }
}

export function encodeSharePayload(instr: PaymentInstruction): string {
  const payload: SharePayload = {
    id: instr.id, createdAt: instr.createdAt, importerName: instr.importerName, supplierName: instr.supplierName,
    supplierWallet: instr.supplierWallet, invoiceRef: instr.invoiceRef, invoiceCNGN: instr.invoiceCNGN,
    floor: instr.floor, quote: instr.quote,
  };
  return encodeJson(payload);
}

export function decodeSharePayload(value: string): SharePayload | null {
  const data = decodeJson(value);
  if (!record(data) || typeof data.id !== 'string' || !data.id || data.id.length > 128 || !isoDate(data.createdAt) ||
      !shortText(data.importerName, 200) || !data.importerName.trim() || !shortText(data.supplierName, 200) ||
      !walletOrEmpty(data.supplierWallet) || !positive(data.invoiceCNGN) || data.invoiceCNGN > 100_000_000 ||
      !positive(data.floor) || data.floor > 1_000_000) return null;
  const invoiceRef = typeof data.invoiceRef === 'string' && data.invoiceRef.length <= 200 ? data.invoiceRef : '';
  const quote = readQuote(data.quote);
  if (!quote || quote.buyAmountCNGN !== data.invoiceCNGN) return null;
  return {
    id: data.id, createdAt: data.createdAt, importerName: data.importerName, supplierName: data.supplierName,
    supplierWallet: data.supplierWallet, invoiceRef, invoiceCNGN: data.invoiceCNGN, floor: data.floor, quote,
  };
}

export function encodeCounterOffer(offer: CounterOffer): string {
  return encodeJson(offer);
}

export function decodeCounterOffer(value: string): CounterOffer | null {
  const data = decodeJson(value);
  if (!record(data) || typeof data.instructionId !== 'string' || !data.instructionId || data.instructionId.length > 128 ||
      (data.proposer !== 'importer' && data.proposer !== 'supplier') ||
      !positive(data.proposedRate) || data.proposedRate > 1_000_000 ||
      !positive(data.invoiceCNGN) || data.invoiceCNGN > 100_000_000 ||
      !positive(data.floor) || data.floor > 1_000_000 ||
      !walletOrEmpty(data.supplierWallet) || !shortText(data.importerName, 200) || !shortText(data.supplierName, 200)) return null;
  const quote = readQuote(data.quote);
  if (!quote || quote.buyAmountCNGN !== data.invoiceCNGN) return null;
  return {
    instructionId: data.instructionId, proposer: data.proposer, proposedRate: data.proposedRate,
    invoiceCNGN: data.invoiceCNGN, floor: data.floor, supplierWallet: data.supplierWallet,
    importerName: data.importerName, supplierName: data.supplierName, quote,
  };
}

function fnv1a(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type ConfirmationInput = Pick<PaymentInstruction, 'id' | 'supplierWallet' | 'invoiceCNGN' | 'floor' | 'quote'>;

/** Deterministic 6 character code over the agreed terms and the final supplier wallet. */
export function confirmationCode(input: ConfirmationInput): string {
  const canonical = [input.id, input.supplierWallet.toLowerCase(), String(input.invoiceCNGN), String(input.floor),
    String(input.quote.takerPaysUSDT), String(input.quote.effectiveRate)].join('|');
  const words = [fnv1a(canonical, 0x811c9dc5), fnv1a(canonical, 0x9e3779b9 ^ 0x811c9dc5)];
  let code = '';
  for (let index = 0; index < 6; index++) {
    const word = words[Math.floor(index / 3)];
    code += CODE_ALPHABET[(word >>> ((index % 3) * 10)) & 31];
  }
  return code;
}

export function makeInstructionId(): string {
  const alphabet = '0123456789ABCDEF';
  let suffix = '';
  try {
    const bytes = new Uint8Array(3);
    crypto.getRandomValues(bytes);
    bytes.forEach(byte => { suffix += alphabet[byte >> 4] + alphabet[byte & 15]; });
  } catch {
    for (let index = 0; index < 6; index++) suffix += alphabet[Math.floor(Math.random() * 16)];
  }
  return `PAY-${suffix}`;
}

const STATUSES: ReadonlyArray<PaymentInstruction['status']> = [
  'awaiting-agreement', 'agreed', 'funded', 'cancelled',
  'converting', 'converted', 'paying', 'paid', 'refused',
];

const HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/** Optional transaction hash: absent stays absent, null stays null, anything else must be a hash. */
function optionalHash(value: unknown): { ok: boolean; hash?: string | null } {
  if (value === undefined) return { ok: true };
  if (value === null) return { ok: true, hash: null };
  if (typeof value === 'string' && HASH_PATTERN.test(value)) return { ok: true, hash: value };
  return { ok: false };
}

function readInstruction(value: unknown): PaymentInstruction | null {
  if (!record(value) || typeof value.id !== 'string' || !value.id || value.id.length > 128 || !isoDate(value.createdAt) ||
      !shortText(value.importerName, 200) || !shortText(value.supplierName, 200) || !walletOrEmpty(value.supplierWallet) ||
      !shortText(value.invoiceRef, 200) || !positive(value.invoiceCNGN) || value.invoiceCNGN > 100_000_000 ||
      !positive(value.floor) || value.floor > 1_000_000 ||
      typeof value.status !== 'string' || !STATUSES.includes(value.status as PaymentInstruction['status'])) return null;
  const quote = readQuote(value.quote);
  if (!quote || quote.buyAmountCNGN !== value.invoiceCNGN) return null;
  const instr: PaymentInstruction = {
    id: value.id, createdAt: value.createdAt, importerName: value.importerName, supplierName: value.supplierName,
    supplierWallet: value.supplierWallet, invoiceRef: value.invoiceRef, invoiceCNGN: value.invoiceCNGN,
    floor: value.floor, quote, status: value.status as PaymentInstruction['status'],
  };
  if (value.mode !== undefined) {
    if (value.mode !== 'p2p') return null;
    instr.mode = 'p2p';
  }
  if (value.rfqId !== undefined) {
    if (value.rfqId !== null && (typeof value.rfqId !== 'string' || !value.rfqId || value.rfqId.length > 256)) return null;
    instr.rfqId = value.rfqId;
  }
  for (const field of ['approvalTx', 'swapTx', 'paymentTx'] as const) {
    const parsed = optionalHash(value[field]);
    if (!parsed.ok) return null;
    if (parsed.hash !== undefined) instr[field] = parsed.hash;
  }
  if (value.takerWallet !== undefined) {
    if (typeof value.takerWallet !== 'string' || !WALLET_PATTERN.test(value.takerWallet)) return null;
    instr.takerWallet = value.takerWallet;
  }
  if (value.effectiveRatePaid !== undefined) {
    if (!positive(value.effectiveRatePaid) || value.effectiveRatePaid > 1_000_000) return null;
    instr.effectiveRatePaid = value.effectiveRatePaid;
  }
  return instr;
}

export function loadInstructions(): PaymentInstruction[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    return stored.map(readInstruction).filter((instr): instr is PaymentInstruction => {
      if (!instr || seen.has(instr.id)) return false;
      seen.add(instr.id);
      return true;
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, MAX_INSTRUCTIONS);
  } catch { return []; }
}

export function saveInstruction(instr: PaymentInstruction): boolean {
  const validated = readInstruction(instr);
  if (!validated) return false;
  try {
    const instructions = [validated, ...loadInstructions().filter(item => item.id !== validated.id)]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, MAX_INSTRUCTIONS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(instructions));
    return true;
  } catch { return false; }
}

export function updateInstructionStatus(id: string, status: PaymentInstruction['status']): boolean {
  const existing = loadInstructions().find(item => item.id === id);
  if (!existing) return false;
  return saveInstruction({ ...existing, status });
}

/** Merge a P2P outcome (status, transaction hashes, rate paid) onto a stored instruction and save it. */
export function saveP2pOutcome(instr: PaymentInstruction, patch: Partial<PaymentInstruction>): PaymentInstruction | null {
  const updated: PaymentInstruction = { ...instr, ...patch, mode: 'p2p' };
  return saveInstruction(updated) ? updated : null;
}
