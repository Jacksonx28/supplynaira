# SupplyNaira agent

The agent behind SupplyNaira: it obtains Textile FX quotes on Celo
mainnet, applies an importer's floor rate deterministically, orchestrates
the exact-out USDT to cNGN conversion and the supplier payment, and
issues and verifies public receipts.

Registered identity: **ERC-8004 agent ID 10201** on Celo. The
registration metadata other agents and registries read is
[`registration.json`](registration.json), hosted at the agentURI recorded
on-chain. Conversions carry the ERC-8021 attribution tag
`celo_c0228acc2fa8`.

## Two ways it runs

**Consumer product (non-custodial).** Importers use the web app at
[supplynaira.vercel.app](https://supplynaira.vercel.app) and sign from
their own wallets. The agent never holds user funds; it quotes, enforces
the floor before any signature is requested, builds the transactions,
and attests the public receipt. That flow lives in the website code
(`src/p2pExecute.ts`, `src/textileClient.ts`, `api/rfq/**`).

**Operator agent (this folder).** The same decision logic as a runnable
package for builders and operators: a library (`index.js`) plus a CLI
(`cli.js`). Dry-run is the default and moves no money. Live mode is for
an operator running the registered agent wallet with its own funds, and
is hard-gated in code: attribution tag set, agent key supplied via
environment, preview floor check passed, and firm-quote floor check
passed, before anything is signed.

## Use it

```bash
# Dry run: live Textile FX preview quote + floor verdict + receipt.
# No key needed, no transaction sent.
node agent/cli.js pay-invoice --supplier 0x... --amount 3000 --floor 1400

# Verify a public receipt record from the ledger.
node agent/cli.js verify-receipt --id SN-20261202-B89B71

# Live execution (operator's own agent wallet; see .env.example).
node agent/cli.js pay-invoice --supplier 0x... --amount 3000 --floor 1400 --execute

# Tests
node --test agent/*.test.js
```

As a library:

```js
import { checkFloor, previewExactOut, verifyReceiptRecord } from './agent/index.js';
```

## What is in here

| File | Role |
| --- | --- |
| `registration.json` | ERC-8004 registration metadata (agent ID 10201) |
| `cli.js` | `pay-invoice` (dry-run default, gated `--execute`) and `verify-receipt` |
| `index.js` | Library entry point for builders |
| `floor.js` | Deterministic floor check. No LLM, no randomness, no network |
| `quote.js` | Textile FX preview quotes and corridor levels |
| `execute.js` | Firm quote (EIP-712 TakerControl proof), floor re-check, tagged swap, supplier payment |
| `attribution.js` | ERC-8021 attribution suffix build/decode |
| `receipt.js` | Public receipt records and ledger append |
| `verify.js` | Receipt record integrity and attestation signature verification |
| `signer.js` | Agent account from environment only; the key is never hardcoded or logged |
| `broadcaster.js` | Celo transaction broadcasting via viem |
| `config.js` | Celo mainnet addresses and Textile endpoints |
| `*.test.js` | Unit tests for floor, execution gates, receipts, signer, and verification |

## Safety rules, in code

- Below-floor quotes are refused before any signature is requested, at
  preview and again on the firm quote.
- The supplier wallet must not be the agent wallet itself; payments must
  reach a recipient outside the team.
- Live execution refuses to run without the attribution tag and the
  agent key in the environment. Secrets are never committed; see
  `.env.example`.
- Every outcome, paid or refused, produces a public receipt. Paid
  receipts carry both transaction hashes for independent verification
  on Celoscan.
