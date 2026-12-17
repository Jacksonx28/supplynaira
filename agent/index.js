// SupplyNaira agent: public entry point for builders.
//
// The agent obtains Textile FX quotes, applies the importer's floor rule
// deterministically, orchestrates the conversion and supplier payment,
// and issues/verifies public receipts. The consumer web product is
// non-custodial (importers sign from their own wallets); the CLI's live
// mode is for an operator running the registered agent wallet with its
// own funds. Dry-run is the default everywhere.

export { checkFloor } from './floor.js';
export { previewExactOut, previewExactIn, getLevels } from './quote.js';
export {
  assertExecutable,
  requestFirmQuote,
  executePayment,
  cancelRfq,
  ExecutionBlocked,
} from './execute.js';
export { buildReceipt, appendReceiptToLedger } from './receipt.js';
export { verifyReceiptRecord, verifyAttestation } from './verify.js';
export { loadAgentAccount } from './signer.js';
export {
  CHAIN_ID,
  USDT,
  CNGN,
  TEXTILE_LIMIT_ORDER_REACTOR,
  ERC8004_IDENTITY_REGISTRY,
} from './config.js';
