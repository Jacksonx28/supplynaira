const TEXTILE = 'https://api.textilecredit.com/v2';
const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
const CNGN = '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f';
const MAX_BUY_AMOUNT = 100_000_000_000_000n;
const MAX_SAFE_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);

function baseUnits(value, allowZero = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const text = String(value);
  if (!/^\d{1,16}$/.test(text)) return null;
  const amount = BigInt(text);
  return amount <= MAX_SAFE_AMOUNT && (allowZero ? amount >= 0n : amount > 0n) ? amount : null;
}

function groupThousands(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Whole-naira cap, rounded down so the message never overpromises.
function roundDownCap(units) {
  const whole = Number(units / 1_000_000n);
  if (!Number.isFinite(whole) || whole <= 0) return null;
  if (whole >= 1000) return Math.floor(whole / 100) * 100;
  if (whole >= 100) return Math.floor(whole / 10) * 10;
  return whole;
}

// Largest cNGN amount the corridor can currently quote, in whole naira.
// Prefers availability carried on the preview response itself; otherwise
// reads the live levels ladder for the USDT to cNGN pair. Returns null
// when the cap cannot be determined, so callers fall back gracefully.
async function currentBuyCapCNGN(preview) {
  const fromPreview = baseUnits(preview?.availableBuyAmount);
  if (fromPreview !== null) return roundDownCap(fromPreview);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const r = await fetch(`${TEXTILE}/rfq/levels?chainId=42220`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!r.ok) return null;
    const json = await r.json();
    const data = json?.data ?? json;
    const pairs = Array.isArray(data?.pairs) ? data.pairs : [];
    const pair = pairs.find(
      (p) =>
        typeof p?.sellToken === 'string' &&
        typeof p?.buyToken === 'string' &&
        p.sellToken.toLowerCase() === USDT.toLowerCase() &&
        p.buyToken.toLowerCase() === CNGN.toLowerCase()
    );
    const levels = Array.isArray(pair?.levels) ? pair.levels : [];
    let top = null;
    for (const level of levels) {
      const buy = baseUnits(level?.buyAmount);
      if (buy !== null && (top === null || buy > top)) top = buy;
    }
    return top === null ? null : roundDownCap(top);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Textile answers HTTP 200 with status "no_quote" when no maker is pricing
// the requested size. That is a legitimate answer, not a provider failure,
// so it gets its own honest message instead of a 502.
async function noQuoteResponse(res, preview) {
  const cap = await currentBuyCapCNGN(preview);
  const message =
    cap === null
      ? 'No quote is available for that amount right now. Please try a smaller amount.'
      : `No quote for that amount right now. Quotes are currently available up to about ₦${groupThousands(cap)}.`;
  return res.status(422).json({ error: message });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET to request a quote.' });
  }
  const requested = typeof req.query?.buyAmount === 'string' ? baseUnits(req.query.buyAmount) : null;
  if (requested === null || requested > MAX_BUY_AMOUNT) {
    return res.status(400).json({ error: 'buyAmount must be a positive cNGN base-unit integer, up to 100,000,000 cNGN.' });
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const r = await fetch(`${TEXTILE}/rfq/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chainId: 42220, sellToken: USDT, buyToken: CNGN, buyAmount: requested.toString() }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!r.ok) return res.status(502).json({ error: 'The quote provider is unavailable. Please try again.' });
    const json = await r.json();
    const d = json?.data ?? json;
    if (d?.status === 'no_quote') {
      return await noQuoteResponse(res, d);
    }
    const takerUnits = baseUnits(d?.takerPays);
    const buyUnits = baseUnits(d?.buyAmount);
    const feeUnits = d?.feeAmount == null ? null : baseUnits(d.feeAmount, true);
    if (takerUnits === null || buyUnits !== requested ||
        (d?.feeAmount != null && (feeUnits === null || feeUnits > takerUnits))) {
      // A payload that carries a non-preview status but no usable quote is
      // the same no-quote situation in another shape; anything else is a
      // genuinely invalid quote and keeps the 502.
      if (typeof d?.status === 'string' && d.status !== '' && d.status !== 'preview') {
        return await noQuoteResponse(res, d);
      }
      return res.status(502).json({ error: 'The quote provider returned an invalid quote. Please try again.' });
    }
    const takerPaysUSDT = Number(takerUnits) / 1e6;
    const buyAmountCNGN = Number(buyUnits) / 1e6;
    const effectiveRate = buyAmountCNGN / takerPaysUSDT;
    if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) {
      return res.status(502).json({ error: 'The quote provider returned an invalid rate. Please try again.' });
    }
    return res.status(200).json({ takerPaysUSDT, buyAmountCNGN, feeUSDT: feeUnits === null ? null : Number(feeUnits) / 1e6, effectiveRate, quotedAt: new Date().toISOString() });
  } catch {
    return res.status(controller.signal.aborted ? 504 : 502).json({
      error: controller.signal.aborted ? 'The quote request timed out. Please try again.' : 'Unable to retrieve a valid quote. Please try again.',
    });
  } finally {
    clearTimeout(timeout);
  }
}
