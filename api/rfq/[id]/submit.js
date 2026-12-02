// POST /api/rfq/:id/submit -> POST Textile /v2/rfq/:id/submit
// Reports the broadcast swap hash for an RFQ. Reporting is a courtesy;
// settlement reconciles on chain either way.
import { forwardToTextile, isValidRfqId, isValidTxHash, readJsonBody } from '../../_rfqProxy.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST to report a payment.' });
  }
  const id = req.query?.id;
  if (!isValidRfqId(id)) {
    return res.status(400).json({ error: 'That quote reference is not valid.' });
  }
  const body = readJsonBody(req);
  if (!body || !isValidTxHash(body.txHash)) {
    return res.status(400).json({ error: 'The payment report is missing its transaction reference. Please try again.' });
  }
  return forwardToTextile(req, res, {
    method: 'POST',
    path: `/rfq/${encodeURIComponent(id)}/submit`,
    body: { txHash: body.txHash },
    withClaim: true,
  });
}
