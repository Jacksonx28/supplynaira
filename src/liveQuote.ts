/** Read-only Textile pricing; this module never creates or submits a payment. */
export type LiveQuote = {
  takerPaysUSDT: number;
  buyAmountCNGN: number;
  feeUSDT: number | null;
  effectiveRate: number;
  quotedAt: string;
};

export type SavedCheck = {
  id: string;
  createdAt: string;
  invoice: number;
  floor: number;
  quote: LiveQuote;
  decision: 'meets-floor' | 'below-floor';
};

const STORAGE_KEY = 'supplynaira.saved-checks.v1';
const MAX_CHECKS = 30;
const MAX_QUOTE_AGE_MS = 120_000;
const receivedQuotes = new WeakMap<LiveQuote, { receivedAt: number; initialAge: number }>();

/** Quote age advances monotonically even if the device's wall clock changes. */
export function getQuoteAgeMs(quote: LiveQuote): number {
  const timing = receivedQuotes.get(quote);
  return timing ? timing.initialAge + Math.max(0, performance.now() - timing.receivedAt) : Infinity;
}

function parseAmount(value: string, max: number): { amount: number; baseUnits: string } | null {
  if (typeof value !== 'string' || value.length > 16 || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > max) return null;
  const [whole, fraction = ''] = value.split('.');
  const baseUnits = (BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))).toString();
  return { amount, baseUnits };
}

export function parseInvoice(value: string): { amount: number; baseUnits: string } | null {
  return parseAmount(value, 100_000_000);
}

export function parseFloor(value: string): number | null {
  return parseAmount(value, 1_000_000)?.amount ?? null;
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

function readQuote(value: unknown): LiveQuote | null {
  if (!record(value) || !positive(value.takerPaysUSDT) || !positive(value.buyAmountCNGN) ||
      value.buyAmountCNGN > 100_000_000 || !positive(value.effectiveRate) || !isoDate(value.quotedAt)) return null;
  const fee = value.feeUSDT;
  if (fee !== null && (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > value.takerPaysUSDT)) return null;
  const calculatedRate = value.buyAmountCNGN / value.takerPaysUSDT;
  if (!Number.isFinite(calculatedRate) || Math.abs(calculatedRate - value.effectiveRate) > Math.max(1, calculatedRate) * 1e-10) return null;
  return { takerPaysUSDT: value.takerPaysUSDT, buyAmountCNGN: value.buyAmountCNGN, feeUSDT: fee, effectiveRate: value.effectiveRate, quotedAt: value.quotedAt };
}

export async function fetchLiveQuote(invoice: string, signal?: AbortSignal): Promise<LiveQuote> {
  const parsed = parseInvoice(invoice);
  if (!parsed) throw new Error('Enter an invoice amount from 0.01 to 100,000,000 naira, with up to two decimal places.');
  const startedAt = performance.now();
  const response = await fetch(`/api/quote?buyAmount=${parsed.baseUnits}`, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', signal });
  let body: unknown;
  try { body = await response.json(); } catch { throw new Error('The quote service returned an unreadable response. Please try again.'); }
  if (!response.ok) {
    const message = record(body) && typeof body.error === 'string' && body.error.length <= 200 ? body.error : 'Unable to get a quote. Please try again.';
    throw new Error(message);
  }
  const quote = readQuote(body);
  if (!quote || quote.buyAmountCNGN !== parsed.amount) throw new Error('The quote did not match your invoice. Please request a new quote.');
  const receivedAt = performance.now();
  // Both timestamps originate at the server, so a mis-set device clock cannot
  // reject a fresh quote. HTTP Date has one-second precision. If unavailable,
  // this no-store endpoint's request duration is a conservative initial age.
  const serverDate = Date.parse(response.headers?.get('Date') ?? '');
  const age = Number.isFinite(serverDate) ? serverDate - Date.parse(quote.quotedAt) : Math.max(0, receivedAt - startedAt);
  if (age > MAX_QUOTE_AGE_MS || age < -30_000) throw new Error('This quote is out of date. Please request a new quote.');
  receivedQuotes.set(quote, { receivedAt, initialAge: Math.max(0, age) });
  return quote;
}

export function assessQuote(quote: LiveQuote, floor: number): SavedCheck['decision'] {
  return quote.effectiveRate >= floor ? 'meets-floor' : 'below-floor';
}

function readCheck(value: unknown): SavedCheck | null {
  if (!record(value) || typeof value.id !== 'string' || !value.id || value.id.length > 128 || !isoDate(value.createdAt) ||
      typeof value.invoice !== 'number' || !parseInvoice(String(value.invoice)) ||
      typeof value.floor !== 'number' || !parseFloor(String(value.floor))) return null;
  const quote = readQuote(value.quote);
  if (!quote || quote.buyAmountCNGN !== value.invoice || value.decision !== assessQuote(quote, value.floor)) return null;
  return { id: value.id, createdAt: value.createdAt, invoice: value.invoice, floor: value.floor, quote, decision: assessQuote(quote, value.floor) };
}

export function loadChecks(): SavedCheck[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    return stored.map(readCheck).filter((check): check is SavedCheck => {
      if (!check || seen.has(check.id)) return false;
      seen.add(check.id);
      return true;
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, MAX_CHECKS);
  } catch { return []; }
}

export function saveCheck(check: SavedCheck): boolean {
  const validated = readCheck(check);
  if (!validated) return false;
  try {
    const checks = [validated, ...loadChecks().filter(item => item.id !== validated.id)]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, MAX_CHECKS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(checks));
    return true;
  } catch { return false; }
}

export function makeCheck(quote: LiveQuote, floor: number): SavedCheck {
  const validated = readQuote(quote);
  if (!validated || !parseInvoice(String(quote.buyAmountCNGN)) || !parseFloor(String(floor))) throw new Error('A valid quote and floor are required to save a check.');
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), invoice: validated.buyAmountCNGN, floor, quote: validated, decision: assessQuote(validated, floor) };
}
