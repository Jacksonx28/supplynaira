// GET /api/rfq/:id -> GET Textile /v2/rfq/:id
// Reads one RFQ's status. The claim token travels in the X-Rfq-Claim
// header and is forwarded untouched.
import { forwardToTextile, isValidRfqId } from '../_rfqProxy.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET to read a quote status.' });
  }
  const id = req.query?.id;
  if (!isValidRfqId(id)) {
    return res.status(400).json({ error: 'That quote reference is not valid.' });
  }
  return forwardToTextile(req, res, { method: 'GET', path: `/rfq/${encodeURIComponent(id)}`, withClaim: true });
}
