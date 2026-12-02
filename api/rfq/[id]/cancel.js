// POST /api/rfq/:id/cancel -> POST Textile /v2/rfq/:id/cancel
// Releases a firm quote the flow decided not to take, for example after
// the floor check refuses it.
import { forwardToTextile, isValidRfqId } from '../../_rfqProxy.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST to release a quote.' });
  }
  const id = req.query?.id;
  if (!isValidRfqId(id)) {
    return res.status(400).json({ error: 'That quote reference is not valid.' });
  }
  return forwardToTextile(req, res, {
    method: 'POST',
    path: `/rfq/${encodeURIComponent(id)}/cancel`,
    body: {},
    withClaim: true,
  });
}
