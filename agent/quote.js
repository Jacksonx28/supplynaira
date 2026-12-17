// Textile FX RFQ v2 quote client: preview + levels.
// Both endpoints are free and keyless (checked live 25-27 Nov 2026).
// API reference: https://docs.textilecredit.com/api/v2/

import { TEXTILE_API_BASE, CHAIN_ID, USDT, CNGN } from './config.js';

async function postJson(path, body, fetchImpl) {
  const res = await fetchImpl(`${TEXTILE_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Textile ${path} failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  return json.data ?? json;
}

async function getJson(path, fetchImpl) {
  const res = await fetchImpl(`${TEXTILE_API_BASE}${path}`);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Textile ${path} failed: HTTP ${res.status} ${JSON.stringify(json).slice(0, 300)}`
    );
  }
  return json.data ?? json;
}

/** Normalise a raw Textile quote payload into the shape floor.js expects. */
export function normaliseQuote(raw) {
  if (!raw || raw.takerPays == null || raw.buyAmount == null) {
    throw new Error(`Unexpected quote payload: ${JSON.stringify(raw).slice(0, 300)}`);
  }
  return {
    status: raw.status ?? 'preview',
    sellAmount: raw.sellAmount ?? raw.takerPays,
    takerPays: raw.takerPays, // exact USDT debit, fee-inclusive
    buyAmount: raw.buyAmount, // cNGN the taker receives
    feeAmount: raw.feeAmount ?? null,
    rateRay: raw.rateRay ?? null,
    reactor: raw.reactor ?? null, // spender for the approval (firm quotes)
    expiresAt: raw.expiresAt ?? raw.quote?.expiresAt ?? null,
    raw,
  };
}

/**
 * Indicative preview quote. Exactly one of:
 *  - sellAmount (exact-in:  USDT base units in, cNGN out), or
 *  - buyAmount  (exact-out: cNGN base units out, USDT in)  <- SupplyNaira default,
 *    because the invoice amount is the fixed target.
 */
export async function previewQuote({ sellAmount, buyAmount } = {}, fetchImpl = fetch) {
  if ((sellAmount == null) === (buyAmount == null)) {
    throw new Error('previewQuote needs exactly one of sellAmount / buyAmount');
  }
  const body = {
    chainId: CHAIN_ID,
    sellToken: USDT.address,
    buyToken: CNGN.address,
  };
  if (sellAmount != null) body.sellAmount = String(sellAmount);
  if (buyAmount != null) body.buyAmount = String(buyAmount);
  return normaliseQuote(await postJson('/rfq/preview', body, fetchImpl));
}

/** Exact-out preview: how much USDT a given cNGN invoice amount costs. */
export async function previewExactOut(buyAmountCNGNBaseUnits, fetchImpl = fetch) {
  return previewQuote({ buyAmount: buyAmountCNGNBaseUnits }, fetchImpl);
}

/** Exact-in preview: how much cNGN a given USDT amount buys. */
export async function previewExactIn(sellAmountUSDTBaseUnits, fetchImpl = fetch) {
  return previewQuote({ sellAmount: sellAmountUSDTBaseUnits }, fetchImpl);
}

/** Price ladder for all pairs on a chain; returns the USDT->cNGN pair entry. */
export async function getLevels(fetchImpl = fetch) {
  const data = await getJson(`/rfq/levels?chainId=${CHAIN_ID}`, fetchImpl);
  const pairs = data.pairs ?? [];
  const pair = pairs.find(
    (p) =>
      p.sellToken?.toLowerCase() === USDT.address.toLowerCase() &&
      p.buyToken?.toLowerCase() === CNGN.address.toLowerCase()
  );
  return { asOf: data.asOf ?? null, pair: pair ?? null, pairs };
}
