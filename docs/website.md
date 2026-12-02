# SupplyNaira product website

SupplyNaira is a React + TypeScript product app for paying supplier invoices in cNGN from USDT on Celo, at a rate the importer sets in advance. The design uses forest green, pale sage, emerald actions, and gold accents. The app has two halves: a rate check (invoice against a minimum rate, plus a separate USD/naira estimate calculator) and a non-custodial payment flow in which the importer connects their own wallet and signs the conversion and the supplier transfer themselves.

The agent never holds user funds. There is no deposit step and no SupplyNaira balance. A saved rate check is not a transaction receipt; payments produce their own records, described below.

## Pages and source files

| Route | Source | Behavior |
| --- | --- | --- |
| `/` | `src/ProductApp.tsx` | Homepage, sample rate decisions, live rate, FAQs, shared navigation and footer. |
| `/calculator` | `src/CalculatorPage.tsx` | Live supplier-invoice check and a separate illustrative USD/naira calculator. A passing check can continue into `/pay` with the invoice and floor carried over. |
| `/pay` | `src/PaymentPage.tsx` | The four-step payment wizard (Check, Details, Agreement, Payment) and the orders panel, where each agreed order has its own Pay action. |
| `/agree` | `src/PaymentPage.tsx` (`SupplierAgreePage`) | The supplier's view of a shared payment: review the terms, enter or confirm a wallet, agree and receive a confirmation code, or counter with a different rate. Counter-offers travel back and forth as links. |
| `/receipts` | `src/PublicReceipts.tsx` | The public receipt ledger loaded from `receipts.json`: payments, refusals, and labelled dry runs. |
| `/receipt?id=<receipt-id>` | `src/PublicReceipts.tsx` | Shareable detail for the selected public receipt, including transaction links and, for paid receipts, guidance on turning cNGN into bank naira. |
| `/saved-checks` | `src/ReceiptsPage.tsx` | Local saved checks, filters, search, detail dialog, and JSON copy/download. |
| `/how-it-works` | `src/GuidePage.tsx` | Workflow explanation, currency glossary, and agent identity information. |

`src/main.tsx` mounts `ProductApp`. The app uses browser history for navigation and handles back/forward navigation. `src/product.css` contains the shared `sp-` styles and `src/publicLedger.css` the ledger styles. `vercel.json` rewrites the interior routes to `index.html` so direct links and refreshes work on Vercel, redirects the legacy `receipt.html` and `receipts.html` URLs to the app routes, and sets a 90-second function limit for `api/rfq/**/*.js`.

The earlier `SupplyNairaPage.tsx` and `supplynaira.css` remain source references and are not the current application entry point. Their copy describes a standalone design preview and is not shown on the live site.

## Modules behind the pages

| File | Role |
| --- | --- |
| `src/liveQuote.ts` | Validates indicative quote responses and saved check records; owns the saved-checks storage. |
| `src/quote.ts` | The separate illustrative calculator (fixed example rates). |
| `src/payment.ts` | Payment instructions: creation, share-link and counter-offer payloads, the confirmation code, statuses, and local storage. This module never moves money. |
| `src/wallet.ts` | Wallet access through one EIP-1193 provider seam (today, the injected browser wallet). Connects, switches to Celo (chain ID 42220), reads balances and allowances, and sends transactions through viem. It never holds a key. A WalletConnect or embedded passkey provider can be supplied later through the same seam. |
| `src/textileClient.ts` | Browser-side Textile FX client for firm quotes, talking to the `api/rfq` proxy. Handles the proof-of-control dance: the first request is unsigned, and on a 401 the connected wallet signs the TakerControl EIP-712 payload and the request is resent. |
| `src/p2pExecute.ts` | The payment orchestration: firm quote, floor check, approval if needed, tagged swap, supplier transfer, fill report, fee logic, and the receipt draft. |
| `src/attribution.ts` | Builds the ERC-8021 attribution suffix (Schema 0) carrying the code `celo_c0228acc2fa8`, appended to the swap transaction data. |
| `src/publicLedger.ts` | Loads and validates `receipts.json`, classifies records (paid, refused, dry run, recorded), and computes ledger totals. |
| `api/quote.js` | Read-only Vercel function for indicative quote previews. |
| `api/_rfqProxy.js` | Shared proxy helper for the firm-quote functions. Passes Textile status codes and bodies through untouched, which the proof-of-control dance depends on, and forwards the claim header. |
| `api/rfq/request.js` | Creates a firm quote request with Textile. |
| `api/rfq/[id].js` | Reads a firm quote's status. |
| `api/rfq/[id]/submit.js` | Reports an executed fill back to Textile. |
| `api/rfq/[id]/cancel.js` | Releases a firm quote that will not be used, for example after a refusal. |

## Development and checks

Use a recent Node.js version with native TypeScript stripping and npm. Development used Node.js 25.6.1.

```sh
npm install
npm run dev
```

Vite serves the frontend. It does not run the `api/` functions; use `vercel dev` when testing live quote requests or the payment flow locally, or test them on the Vercel deployment. The frontend's request failure state remains available when the API is unavailable.

```sh
npm run build
npm test
```

The build type-checks with `tsc -b` and creates `dist/`. The test script runs the suites in `src/quote.test.mjs`, `src/liveQuote.test.mjs`, and `tests/quote-api.test.mjs`, covering illustrative calculations, live-quote validation, floor decisions, local storage handling, and API validation and error behavior. Provider-facing tests use controlled responses; passing tests does not establish the provider's current availability.

`npm run preview` serves the production frontend build only. It does not emulate the serverless API.

## Live supplier-invoice checks

The Supplier invoice tab accepts an exact cNGN invoice amount and a minimum rate in cNGN per USDT. The browser requests `GET /api/quote?buyAmount=<base-unit amount>`. The server validates the amount and asks Textile FX's `/v2/rfq/preview` endpoint for USDT to cNGN on Celo, chain ID 42220.

The server returns only the quoted USDT input, cNGN output, fee when provided, effective rate, and a timestamp. It verifies the returned amount matches the requested invoice, rejects malformed provider data, disables caching, and bounds the provider request with a timeout. A missing fee is displayed as "Not provided", not assumed to be zero.

Textile answers with status `no_quote` when no maker is pricing the requested amount. That is a liquidity limit, not an error: the corridor only quotes up to its current market depth, which moves over time (about 5,800 cNGN on 2 December 2026). In that case `api/quote.js` responds 422 with a message of the form "No quote for that amount right now. Quotes are currently available up to about ₦X", where X comes from the response's available amount or the live levels ladder, floored to the nearest 100 so the message never overpromises. The check pages display that message as-is.

The client validates the response again, rejects stale or mismatched responses, and compares the effective rate with the entered floor. Editing the inputs cancels or invalidates the previous result. No transfer is created when the floor is met; a check is only a check.

The page asks the user to refresh after 60 seconds and disables saving an older result. This is an application freshness rule, not a quote reservation or execution guarantee. All live results are estimates that may change.

## The payment flow

A payment starts from a passing check. The importer adds the payment details, then shares a link with the supplier. The supplier reviews the exact cNGN amount, enters or confirms their own wallet on `/agree`, and agrees, which produces a confirmation code derived from the payment details and their wallet. A supplier who does not accept the rate can counter with a different one; the link travels back, and an accepted counter becomes the floor for that payment. Agreement links expire after 24 hours.

At the Payment step the importer enters the code, connects their wallet, and pays:

1. `src/textileClient.ts` requests a firm quote through `api/rfq/request.js`, bound to the connected wallet. If Textile asks for proof of control, the wallet signs the TakerControl payload and the request is resent.
2. `src/p2pExecute.ts` checks the firm quote against the floor **before** any transaction is offered to the wallet. If the rate is below the floor, the payment is refused, the quote is released through `api/rfq/[id]/cancel.js`, and no approval, swap, or transfer signature is ever requested.
3. If the importer's USDT allowance for the swap contract is short, an approval transaction is requested first, following the token's reset behaviour where required.
4. The swap transaction is sent with the ERC-8021 attribution suffix appended (see `src/attribution.ts`). The conversion settles cNGN into the importer's own wallet.
5. A second transaction transfers the exact invoice amount in cNGN from the importer to the supplier. If the conversion succeeded but the transfer did not, the order sits in the `converted` state and the transfer can be finished later from the same order; the funds are in the importer's wallet throughout, never with SupplyNaira.
6. The fill is reported to Textile through `api/rfq/[id]/submit.js` on a best-effort basis, and the browser prepares a receipt draft. Drafts for peer-to-peer payments carry `mode: "p2p"`, the quote reference, both transaction hashes, and an attestation payload whose signature is null with status `pending-agent-signature`. The agent signs the attestation when the record is published into `receipts.json`; the agent's key is never in the browser.

Other guards: the supplier wallet must be a valid address and cannot be the importer's own wallet; balances are checked before signing, and a low CELO balance produces a plain warning (the importer needs a little CELO for network fees) rather than a silent failure. Closing a wallet prompt cancels the attempt calmly, with nothing sent.

Order statuses in `src/payment.ts`: `awaiting-agreement`, `agreed`, `converting`, `converted`, `paying`, `paid`, `refused`, `cancelled`. The legacy `funded` status is retained so orders stored by the earlier agent-funded model still load; nothing new is set to it.

### Fees

Fees are off. `FEE_BPS` in `src/p2pExecute.ts` is 0, and the plan for switching them on is recorded in code: the first completed peer-to-peer payment per importer wallet is free, counted in local storage under `supplynaira.p2p-completed.v1`, and from the second payment a fee is collected as a separate cNGN transfer to the fee wallet, prompted only after the supplier has been paid and shown as its own line in the review. Declining the fee prompt never unwinds a completed payment, and the supplier always receives the exact invoice amount.

## USD to naira and back

The separate USD/naira estimate tab uses fixed examples:

- NGN 1,612.50 per USDC.
- NGN 1,610.50 per USDT.
- An example fee of 0.5% of the input amount.

For USD to naira, the calculator deducts the example fee and multiplies by the rate. For naira to USD, it deducts the example fee and divides by the rate. These calculations do not request live prices, save a rate-check record, or move funds. USDC and USDT are digital assets designed to track USD, not bank dollars.

## Saved checks and sample records

A live quote is saved only when the user chooses **Save this check**. The app stores up to 30 valid records in `localStorage` under `supplynaira.saved-checks.v1`, newest first. Records are local to that browser and origin; they are not synced to an account or shared across devices. Clearing site storage removes them. Storage failures are surfaced by the save action.

The Saved checks page supports filtering by outcome, searching by ID or invoice amount, viewing a check in a modal, and copying or downloading JSON. Exports explicitly identify the record as a quote check and state that no payment was executed. No transaction hash is fabricated.

Two historical sample dry runs are shown in the ledger data:

| Sample ID | cNGN invoice | Effective rate | Floor | Outcome |
| --- | --- | --- | --- | --- |
| `SN-20261127-8A6AA8` | 7,207.83 | 1,440.37 | 1,400 | Rate met |
| `SN-20261127-14149B` | 7,207.83 | 1,440.37 | 99,999 | Below floor |

Their USDT amount is a displayed estimate derived from the recorded rate and invoice amount. They are not live quote responses or evidence of a completed payment.

Payment instructions are stored separately, in `localStorage` under `supplynaira.payments.v1`, up to 20 orders, so the orders panel and the resume banner survive a refresh on the same device. They are still local to that browser: an order created on one device does not appear on another. Continuing from the calculator stores a small draft under `supplynaira.pay-draft.v1`. The theme preference lives under `supplynaira.theme`.

## Public receipt ledger

The public ledger is separate from browser-local saved checks and orders. `/receipts` reads the versioned `receipts.json` data; `/receipt?id=<receipt-id>` shows a shareable record detail. The public records retain their original IDs, timestamps, amounts, decisions, status, reasons, and available transaction fields. They are not generated by a visitor saving a calculator result.

A dry run is explicitly labeled and does not establish that money moved. A `PAY` decision by itself is not settlement evidence. Refusals remain visible, and a missing swap or payment hash must not be replaced with an invented value.

The ledger now includes a completed payment alongside the dry runs and refusals: receipt `SN-20261202-B89B71`, status `PAID`, a 3,000 cNGN invoice paid to an external supplier on 2 December 2026 at an effective rate of 1,444.47 against a floor of 1,400, with both the conversion transaction (`0x6c914a599ad9defae54162981d681c99a5f1423beeaf173d2327779a4383792b`) and the payment transaction (`0x27a26e541c2beaa78fd2b573de1701c9293d7d1c1be8f9f379a0aefca8309eda`) recorded. That first conversion was agent-executed under the earlier model. Records from the current peer-to-peer flow carry the extra fields validated in `src/publicLedger.ts`: `mode` (`"p2p"`), the importer's wallet (shown masked), the quote reference, and the agent attestation. The paid receipt detail page also shows cash-out guidance for the supplier, since SupplyNaira does not pay bank accounts.

Ledger totals count a payment only when the record has a valid payment transaction hash, and dry runs are always excluded from live totals.

## Motion, themes, and accessibility

GSAP supplies short route transitions and content reveals. Animations are cleaned up during route changes, and the application skips these transitions when `prefers-reduced-motion: reduce` is active. CSS also disables decorative motion under that preference.

The app offers light and dark themes alongside its responsive layouts. The app includes visible labels, keyboard-operable tabs, a mobile navigation menu, active-route indicators, focus handling after navigation, and a skip link. The receipts detail view uses a native dialog with Escape dismissal and focus restoration. Copy/download failures have visible error messages. Loading, stale-result, validation, request-failure, and local-save states are presented directly in the calculator. On mobile, batch order cards collapse to a summary and expand on tap, so type sizes stay readable.

## Deployment

Vercel uses the root `vercel.json`, runs `npm run build`, and serves `dist/` along with the `api/quote.js` and `api/rfq/` functions. The API routes are separate from the interior-page rewrites. A static file-only host can show the interface and example calculator, but needs equivalent `/api/quote` and `/api/rfq` services for live checks and payments.

The site holds no keys and needs no signing secret. Wallet signing happens in the visitor's own wallet through the injected provider. The agent's key lives only in the agent's own environment, never in this repository or in client-side code. Do not add payment credentials or private keys to client-side code or commit them to the repository.

## Agent identity

The Guide page identifies Celo, Textile FX, and the agent. It preserves the registered ERC-8004 agent ID **10201**, attribution tag `celo_c0228acc2fa8`, and [registration transaction](https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d) from the existing project. Registration is identity evidence. The agent's role in the current product is orchestration: quotes, the floor rule, transaction building, reporting, and receipts. It does not take custody of user funds at any step.


Wallet selection uses EIP-6963 to discover individual installed EVM wallets, with an EIP-1193 fallback for older wallet browsers. Account access starts only after a user chooses a provider. Rabby, MetaMask, Zerion and Coinbase brand assets are bundled from RainbowKit 2.2.11, with its MIT license in public/wallets. Mobile users can open the site in their wallet browser; a WalletConnect QR relay is not configured. Account/network changes clear the local session.

Payment steps and homepage cards have short entrance animations, disabled with reduced motion. Responsive checks cover 320, 390, 768, 1024, 1440 and 1920 CSS pixels. Wallet discovery tests use mock providers; no real payment was submitted during verification.
