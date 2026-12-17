// Public receipts: one JSON object + one markdown rendering per payment
// attempt (paid or refused), appended to a ledger in receipts/.

import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { formatUnits } from './amounts.js';
import { USDT, CNGN } from './config.js';

import { randomBytes } from 'node:crypto';

function receiptId(timestamp) {
  const d = new Date(timestamp);
  const ymd = d.toISOString().slice(0, 10).replaceAll('-', '');
  // Random suffix: receipt IDs must be unique across separate CLI
  // processes, so a per-process counter is not enough.
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `SN-${ymd}-${suffix}`;
}

/**
 * Build a receipt object.
 * @param {object} p
 * @param {'PAID'|'REFUSED'|'DRY_RUN'} p.status
 * @param {string} p.supplierWallet
 * @param {string|bigint} p.invoiceAmountCNGN  base units
 * @param {number} p.floorRate
 * @param {number|null} p.effectiveRate
 * @param {string|bigint|null} p.takerPaysUSDT base units, if quoted
 * @param {string|null} p.conversionTx
 * @param {string|null} p.paymentTx
 * @param {string[]} p.reasons
 * @param {string} [p.timestamp] ISO string; defaults to now
 */
export function buildReceipt(p) {
  const timestamp = p.timestamp ?? new Date().toISOString();
  return {
    id: receiptId(timestamp),
    project: 'SupplyNaira',
    status: p.status,
    timestamp,
    supplierWallet: p.supplierWallet,
    invoice: {
      amountCNGN: formatUnits(BigInt(p.invoiceAmountCNGN), CNGN.decimals),
      amountCNGNBaseUnits: String(p.invoiceAmountCNGN),
    },
    quote: {
      takerPaysUSDT:
        p.takerPaysUSDT == null
          ? null
          : formatUnits(BigInt(p.takerPaysUSDT), USDT.decimals),
      effectiveRateCNGNPerUSDT: p.effectiveRate ?? null,
      floorRateCNGNPerUSDT: p.floorRate,
    },
    transactions: {
      conversionTx: p.conversionTx ?? null,
      paymentTx: p.paymentTx ?? null,
    },
    reasons: p.reasons ?? [],
  };
}

/** Render a receipt as a standalone markdown document. */
export function receiptToMarkdown(r) {
  const lines = [
    `# Receipt ${r.id} — SupplyNaira`,
    ``,
    `- Status: **${r.status}**`,
    `- Timestamp: ${r.timestamp}`,
    `- Supplier wallet: \`${r.supplierWallet}\``,
    `- Invoice: **${r.invoice.amountCNGN} cNGN**`,
    `- Quoted cost: ${r.quote.takerPaysUSDT == null ? 'n/a' : `${r.quote.takerPaysUSDT} USDT`}`,
    `- Effective rate: ${r.quote.effectiveRateCNGNPerUSDT == null ? 'n/a' : `${Number(r.quote.effectiveRateCNGNPerUSDT).toFixed(2)} cNGN/USDT`}`,
    `- Floor rate: ${Number(r.quote.floorRateCNGNPerUSDT).toFixed(2)} cNGN/USDT`,
    `- Conversion tx: ${r.transactions.conversionTx ?? 'none'}`,
    `- Payment tx: ${r.transactions.paymentTx ?? 'none'}`,
  ];
  if (r.reasons.length) {
    lines.push(``, `Reasons:`);
    for (const reason of r.reasons) lines.push(`- ${reason}`);
  }
  lines.push(``);
  return lines.join('\n');
}

/**
 * Append a receipt to the ledger files in `dir`:
 *  - ledger.json: a JSON array of all receipts
 *  - ledger.md:   a human-readable proof table
 * Returns the file paths written.
 */
export async function appendReceiptToLedger(receipt, dir) {
  await mkdir(dir, { recursive: true });
  const jsonPath = join(dir, 'ledger.json');
  const mdPath = join(dir, 'ledger.md');

  let existing = [];
  if (existsSync(jsonPath)) {
    try {
      existing = JSON.parse(await readFile(jsonPath, 'utf8'));
    } catch {
      existing = [];
    }
  }
  existing.push(receipt);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(jsonPath, JSON.stringify(existing, null, 2) + '\n');

  if (!existsSync(mdPath)) {
    await writeFile(
      mdPath,
      [
        '# SupplyNaira receipts ledger',
        '',
        '| Receipt | Date | Status | Invoice (cNGN) | Rate | Floor | Supplier | Conversion tx | Payment tx |',
        '|---|---|---|---|---|---|---|---|---|',
        '',
      ].join('\n')
    );
  }
  const row =
    `| ${receipt.id} | ${receipt.timestamp.slice(0, 10)} | ${receipt.status} | ` +
    `${receipt.invoice.amountCNGN} | ` +
    `${receipt.quote.effectiveRateCNGNPerUSDT == null ? 'n/a' : Number(receipt.quote.effectiveRateCNGNPerUSDT).toFixed(2)} | ` +
    `${Number(receipt.quote.floorRateCNGNPerUSDT).toFixed(2)} | \`${receipt.supplierWallet}\` | ` +
    `${receipt.transactions.conversionTx ?? 'none'} | ${receipt.transactions.paymentTx ?? 'none'} |`;
  await appendFile(mdPath, row + '\n');

  const receiptPath = join(dir, `${receipt.id}.md`);
  await writeFile(receiptPath, receiptToMarkdown(receipt));
  return { jsonPath, mdPath, receiptPath };
}
