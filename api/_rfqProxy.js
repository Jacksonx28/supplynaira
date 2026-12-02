// Shared forwarder for the SupplyNaira RFQ proxy routes (api/rfq/*).
// Textile's API does not document CORS for browser origins, so the site
// calls these same-origin routes and they forward to Textile, passing
// status codes and bodies through untouched. The firm-quote flow
// depends on that: the browser must see the raw 401 that asks for a
// proof of control, and the raw 200 that carries a firm quote or a
// no_quote.
//
// The underscore prefix keeps this file from becoming a route itself.

const TEXTILE = 'https://api.textilecredit.com/v2';

// Firm requests can be held by the server for about 70 seconds worst
// case (cold-corridor preflight), so the proxy waits longer than that.
// The matching Vercel function duration belongs in vercel.json:
//   "functions": { "api/rfq/**/*.js": { "maxDuration": 90 } }
const UPSTREAM_TIMEOUT_MS = 85_000;

const RFQ_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export function isValidRfqId(value) {
  return typeof value === 'string' && RFQ_ID_PATTERN.test(value);
}

export function isValidTxHash(value) {
  return typeof value === 'string' && TX_HASH_PATTERN.test(value);
}

function claimHeader(req) {
  const value = req.headers['x-rfq-claim'];
  return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : null;
}

/**
 * Forward one request to Textile and write the upstream status and
 * JSON body back verbatim. options: { method, path, body, withClaim }
 * body is forwarded as JSON when provided. Network and timeout
 * failures become a plain 502 sentence; upstream answers, including
 * errors, always pass through as they arrived.
 */
export async function forwardToTextile(req, res, { method, path, body, withClaim = false }) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  const headers = { 'Content-Type': 'application/json' };
  if (withClaim) {
    const claim = claimHeader(req);
    if (!claim) {
      return res.status(400).json({ error: 'This quote follow-up is missing its claim token. Please request a new quote.' });
    }
    headers['X-Rfq-Claim'] = claim;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${TEXTILE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    const text = await upstream.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (json === null) {
      return res.status(upstream.status).json({ error: 'The exchange returned a response we could not read. Please try again.' });
    }
    return res.status(upstream.status).json(json);
  } catch {
    return res.status(controller.signal.aborted ? 504 : 502).json({
      error: controller.signal.aborted
        ? 'The exchange took too long to answer. Please try again.'
        : 'The exchange is unavailable right now. Please try again.',
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Read a JSON request body with a size guard. Returns null when unreadable. */
export function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (req.body.length > 64_000) return null;
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return null;
}
