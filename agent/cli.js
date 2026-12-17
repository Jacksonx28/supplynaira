#!/usr/bin/env node
// SupplyNaira CLI.
//
//   node agent/cli.js pay-invoice --supplier 0x... --amount 50000 --floor 1400
//
// Default mode is a DRY RUN: it fetches a live Textile FX preview quote
// (exact-out, keyless), runs the deterministic floor check, prints the
// verdict, and writes a receipt to the ledger. No transaction is sent.
//
// --execute runs the live flow, hard-gated in code:
//   ATTRIBUTION_TAG set AND AGENT_PRIVATE_KEY set (env only, see
//   agent/signer.js) AND preview floor check passes AND firm-quote floor
//   check passes (agent/execute.js) before anything is signed or sent.
// Flow: preview -> floor check -> firm quote (EIP-712 TakerControl
// proof) -> floor check again -> approve -> tagged swap -> pay supplier
// -> submit hash -> PAID receipt.

import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseUnits } from './amounts.js';
import { CNGN, DEFAULT_RPC_URL } from './config.js';
import { previewExactOut } from './quote.js';
import { checkFloor } from './floor.js';
import { buildReceipt, appendReceiptToLedger } from './receipt.js';
import {
  assertExecutable,
  requestFirmQuote,
  executePayment,
  cancelRfq,
  ExecutionBlocked,
} from './execute.js';
import { loadAgentAccount } from './signer.js';
import { createViemBroadcaster } from './broadcaster.js';
import { verifyReceiptRecord } from './verify.js';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER_DIR = join(PROJECT_ROOT, 'receipts');

// Load the operator's local .env when present (gitignored). Real
// environment variables always win over file values in Node's loader.
try {
  process.loadEnvFile(join(PROJECT_ROOT, '.env'));
} catch {
  // No .env file: rely on the process environment alone.
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--execute') args.execute = true;
    else if (a.startsWith('--')) args[a.slice(2)] = argv[++i];
  }
  return args;
}

function usage() {
  console.error(
    [
      'Usage:',
      '  node agent/cli.js pay-invoice --supplier <0x wallet> --amount <cNGN> --floor <NGN per USDT> [--execute]',
      '  node agent/cli.js verify-receipt --id <receipt id> [--ledger <path to receipts.json>]',
      '',
      '  --amount   invoice amount in cNGN (exact amount the supplier must receive)',
      '  --floor    minimum acceptable rate in cNGN per USDT',
      '  --execute  live execution (needs ATTRIBUTION_TAG + AGENT_PRIVATE_KEY in env)',
    ].join('\n')
  );
}

async function writeReceipt(receipt) {
  const { receiptPath } = await appendReceiptToLedger(receipt, LEDGER_DIR);
  console.log(`  Receipt:   ${receipt.id} written to ${receiptPath}`);
}

async function executeLive({ supplier, invoiceBaseUnits, floorRate }) {
  const attributionTag = process.env.ATTRIBUTION_TAG;
  // Throws ExecutionBlocked when the key is missing/malformed. The key
  // itself is never printed.
  const account = loadAgentAccount();
  const takerWallet = account.address;
  const declared = process.env.AGENT_WALLET_ADDRESS;
  if (declared && declared.toLowerCase() !== takerWallet.toLowerCase()) {
    throw new ExecutionBlocked(
      `AGENT_WALLET_ADDRESS (${declared}) does not match the AGENT_PRIVATE_KEY address (${takerWallet}). Refusing.`
    );
  }
  assertExecutable({ attributionTag, takerWallet });

  console.log('SupplyNaira LIVE execution');
  console.log(`  Agent wallet: ${takerWallet}`);
  console.log('  Step 1/4: preview quote + floor check (nothing signed yet)...');

  const preview = await previewExactOut(invoiceBaseUnits);
  const previewVerdict = checkFloor(preview, floorRate);
  console.log(
    `  Preview:   pay ${previewVerdict.takerPaysUSDT} USDT -> receive ${previewVerdict.buyAmountCNGN} cNGN @ ${previewVerdict.effectiveRate.toFixed(2)}`
  );
  if (previewVerdict.verdict === 'REFUSE') {
    console.log('  Verdict:   REFUSE at preview - no firm quote requested, nothing signed.');
    await writeReceipt(
      buildReceipt({
        status: 'REFUSED',
        supplierWallet: supplier,
        invoiceAmountCNGN: invoiceBaseUnits,
        floorRate,
        effectiveRate: previewVerdict.effectiveRate,
        takerPaysUSDT: preview.takerPays,
        reasons: previewVerdict.reasons,
      })
    );
    return previewVerdict;
  }

  console.log('  Step 2/4: firm quote (EIP-712 TakerControl proof)...');
  const firm = await requestFirmQuote({
    buyAmount: invoiceBaseUnits,
    takerWallet,
    attributionTag,
    account,
    apiKey: process.env.TEXTILE_API_KEY || null,
  });
  if (firm.status === 'no_quote') {
    console.log(`  No firm quote available (reason: ${firm.reason}). Nothing signed or sent.`);
    await writeReceipt(
      buildReceipt({
        status: 'REFUSED',
        supplierWallet: supplier,
        invoiceAmountCNGN: invoiceBaseUnits,
        floorRate,
        effectiveRate: previewVerdict.effectiveRate,
        takerPaysUSDT: preview.takerPays,
        reasons: [`Textile returned no_quote (${firm.reason}); no conversion attempted.`],
      })
    );
    return previewVerdict;
  }
  console.log(`  Firm quote: ${firm.rfqId}, expires ${firm.quote.expiresAt}`);

  console.log('  Step 3/4: firm-quote floor check, then approve -> tagged swap -> pay supplier...');
  const broadcaster = createViemBroadcaster({
    account,
    rpcUrl: process.env.CELO_RPC_URL || DEFAULT_RPC_URL,
  });
  const result = await executePayment({
    firm,
    floorRate,
    supplierWallet: supplier,
    attributionTag,
    takerWallet,
    broadcaster,
  });

  if (result.verdict === 'REFUSE') {
    console.log('  Verdict:   REFUSE on the firm quote - releasing it, nothing was sent.');
    if (firm.rfqId) {
      await cancelRfq({ rfqId: firm.rfqId, claimToken: firm.claimToken }).catch(
        (e) => console.log(`  (RFQ cancel failed, harmless: ${e.message})`)
      );
    }
    await writeReceipt(
      buildReceipt({
        status: 'REFUSED',
        supplierWallet: supplier,
        invoiceAmountCNGN: invoiceBaseUnits,
        floorRate,
        effectiveRate: result.effectiveRate,
        takerPaysUSDT: firm.quote.takerPays,
        reasons: result.reasons,
      })
    );
    return result;
  }

  console.log('  Step 4/4: settled.');
  console.log(`  Conversion tx: ${result.conversionTx}`);
  console.log(`  Payment tx:    ${result.paymentTx}`);
  if (result.submitError) {
    console.log(`  (Textile submit report failed, settlement still reconciles on chain: ${result.submitError})`);
  }
  await writeReceipt(
    buildReceipt({
      status: 'PAID',
      supplierWallet: supplier,
      invoiceAmountCNGN: invoiceBaseUnits,
      floorRate,
      effectiveRate: result.effectiveRate,
      takerPaysUSDT: firm.quote.takerPays,
      conversionTx: result.conversionTx,
      paymentTx: result.paymentTx,
      reasons: result.reasons,
    })
  );
  return result;
}

async function payInvoice(args) {
  const { supplier, amount, floor } = args;
  if (!supplier || !/^0x[0-9a-fA-F]{40}$/.test(supplier)) {
    usage();
    throw new Error('--supplier must be a valid 0x wallet address');
  }
  if (!amount || !floor) {
    usage();
    throw new Error('--amount and --floor are required');
  }
  const invoiceBaseUnits = parseUnits(String(amount), CNGN.decimals);
  const floorRate = Number(floor);

  if (args.execute) {
    try {
      return await executeLive({ supplier, invoiceBaseUnits, floorRate });
    } catch (e) {
      if (e instanceof ExecutionBlocked) {
        console.error(`EXECUTION BLOCKED: ${e.message}`);
        process.exit(2);
      }
      throw e;
    }
  }

  console.log('SupplyNaira dry run (no transaction will be sent)');
  console.log(`  Supplier:  ${supplier}`);
  console.log(`  Invoice:   ${amount} cNGN (exact-out)`);
  console.log(`  Floor:     ${floorRate} cNGN per USDT`);
  console.log('  Fetching live Textile FX preview quote...');

  const quote = await previewExactOut(invoiceBaseUnits);
  const verdict = checkFloor(quote, floorRate);

  console.log(`  Quote:     pay ${verdict.takerPaysUSDT} USDT -> receive ${verdict.buyAmountCNGN} cNGN`);
  console.log(`  Rate:      ${verdict.effectiveRate.toFixed(2)} cNGN/USDT (floor ${floorRate})`);
  console.log(`  Verdict:   ${verdict.verdict}`);
  for (const r of verdict.reasons) console.log(`    - ${r}`);

  const receipt = buildReceipt({
    status: verdict.verdict === 'PAY' ? 'DRY_RUN' : 'REFUSED',
    supplierWallet: supplier,
    invoiceAmountCNGN: invoiceBaseUnits,
    floorRate,
    effectiveRate: verdict.effectiveRate,
    takerPaysUSDT: quote.takerPays,
    reasons: [
      ...(verdict.verdict === 'PAY'
        ? ['Dry run only: floor check passed, no transaction sent.']
        : []),
      ...verdict.reasons,
    ],
  });
  const { receiptPath } = await appendReceiptToLedger(receipt, LEDGER_DIR);
  console.log(`  Receipt:   ${receipt.id} written to ${receiptPath}`);
  return verdict;
}

async function verifyReceipt(args) {
  if (!args.id) {
    usage();
    throw new Error('--id is required');
  }
  const ledgerPath = args.ledger || join(PROJECT_ROOT, 'receipts.json');
  const records = JSON.parse(await readFile(ledgerPath, 'utf8'));
  const record = records.find((r) => r.id === args.id);
  if (!record) throw new Error(`Receipt ${args.id} not found in ${ledgerPath}`);
  const result = verifyReceiptRecord(record);
  console.log(`SupplyNaira receipt ${record.id}: ${result.ok ? 'VERIFIED' : 'FAILED'}`);
  for (const check of result.checks) {
    console.log(`  ${check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`);
  }
  if (!result.ok) process.exit(2);
  return result;
}

const [cmd, ...rest] = process.argv.slice(2);
const run = cmd === 'pay-invoice' ? payInvoice : cmd === 'verify-receipt' ? verifyReceipt : null;
if (!run) {
  usage();
  process.exit(1);
}
run(parseArgs(rest)).catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
