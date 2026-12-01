const TEXTILE = 'https://api.textilecredit.com/v2';
const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
const CNGN = '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f';

export default async function handler(req, res) {
  try {
    const buyAmount = String(req.query.buyAmount || '');
    if (!/^\d{1,18}$/.test(buyAmount)) {
      return res.status(400).json({ error: 'buyAmount must be cNGN base units (integer)' });
    }
    const r = await fetch(`${TEXTILE}/rfq/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chainId: 42220, sellToken: USDT, buyToken: CNGN, buyAmount }),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: 'Textile preview failed', detail: json });
    const d = json.data ?? json;
    const takerPays = Number(d.takerPays) / 1e6;
    const buy = Number(d.buyAmount) / 1e6;
    const fee = d.feeAmount != null ? Number(d.feeAmount) / 1e6 : null;
    res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=30');
    return res.status(200).json({ takerPaysUSDT: takerPays, buyAmountCNGN: buy, feeUSDT: fee, effectiveRate: buy / takerPays });
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message || e) });
  }
}
