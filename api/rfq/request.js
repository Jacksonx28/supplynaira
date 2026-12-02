// POST /api/rfq/request -> POST Textile /v2/rfq/request
// Firm-quote requests. The body passes through after shape checks, so
// the browser sees the venue's own answers: 401 asking for a proof of
// control, 200 with a firm quote, or 200 with a no_quote.
import { forwardToTextile, readJsonBody } from '../_rfqProxy.js';

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST to request a firm quote.' });
  }
  const body = readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'The quote request was not readable. Please try again.' });
  }
  const { chainId, sellToken, buyToken, buyAmount, sellAmount, taker, takerProof } = body;
  if (chainId !== 42220 ||
      typeof sellToken !== 'string' || !ADDRESS_PATTERN.test(sellToken) ||
      typeof buyToken !== 'string' || !ADDRESS_PATTERN.test(buyToken) ||
      typeof taker !== 'string' || !ADDRESS_PATTERN.test(taker) ||
      (buyAmount === undefined) === (sellAmount === undefined)) {
    return res.status(400).json({ error: 'The quote request is missing something. Please try again.' });
  }
  const amount = buyAmount ?? sellAmount;
  if (typeof amount !== 'string' || !/^\d{1,24}$/.test(amount)) {
    return res.status(400).json({ error: 'The quote amount is not valid. Please try again.' });
  }
  if (takerProof !== undefined) {
    const proof = takerProof;
    if (!proof || typeof proof !== 'object' ||
        typeof proof.nonce !== 'string' || typeof proof.signature !== 'string' ||
        typeof proof.issuedAt !== 'number') {
      return res.status(400).json({ error: 'The wallet proof was not readable. Please try again.' });
    }
  }
  return forwardToTextile(req, res, { method: 'POST', path: '/rfq/request', body });
}
