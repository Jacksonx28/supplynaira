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
    const takerUnits = baseUnits(d?.takerPays);
    const buyUnits = baseUnits(d?.buyAmount);
    const feeUnits = d?.feeAmount == null ? null : baseUnits(d.feeAmount, true);
    if (takerUnits === null || buyUnits !== requested ||
        (d?.feeAmount != null && (feeUnits === null || feeUnits > takerUnits))) {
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
