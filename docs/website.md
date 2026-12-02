# SupplyNaira product website

SupplyNaira is a React + TypeScript product app for understanding supplier-invoice conversion rates. The design uses forest green, pale sage, emerald actions, and gold accents. The primary task is checking an invoice against a minimum exchange rate; the app also offers a separate USD/naira estimate calculator.

The app requests quote previews only. It does not execute swaps or payments, connect a wallet, verify a recipient, reserve a price, or provide bank payouts. A saved rate check is not a transaction receipt.

## Pages and source files

| Route | Source | Behavior |
| --- | --- | --- |
| `/` | `src/ProductApp.tsx` | Homepage, sample rate decisions, FAQs, shared navigation and footer. |
| `/calculator` | `src/CalculatorPage.tsx` | Live supplier-invoice check and a separate illustrative USD/naira calculator. |
| `/receipts` | `src/PublicReceipts.tsx` | The public receipt ledger loaded from `receipts.json`, with recorded decisions and dry-run statuses. |
| `/receipt?id=<receipt-id>` | `src/PublicReceipts.tsx` | Shareable detail for the selected public receipt. |
| `/saved-checks` | `src/ReceiptsPage.tsx` | Local saved checks, filters, search, detail dialog, JSON copy/download, and separate sample dry runs. |
| `/how-it-works` | `src/GuidePage.tsx` | Workflow explanation, currency glossary, and agent identity information. |

`src/main.tsx` mounts `ProductApp`. The app uses browser history for navigation and handles back/forward navigation. `src/product.css` contains the shared `sp-` styles. `vercel.json` rewrites the interior routes to `index.html` so direct links and refreshes work on Vercel.

`src/liveQuote.ts` validates live quote responses and saved records. `api/quote.js` is the read-only Vercel function for provider access. `src/quote.ts` supplies the separate illustrative calculator. The earlier `SupplyNairaPage.tsx` and `supplynaira.css` remain source references and are not the current application entry point.

## Development and checks

Use a recent Node.js version with native TypeScript stripping and npm. Development used Node.js 25.6.1.

```sh
npm install
npm run dev
```

Vite serves the frontend. It does not run `api/quote.js`; use `vercel dev` when testing live quote requests locally, or test them on the Vercel deployment. The frontend’s request failure state remains available when the API is unavailable.

```sh
npm run build
node --test src/quote.test.mjs src/liveQuote.test.mjs tests/quote-api.test.mjs
```

The build checks TypeScript and creates `dist/`. Tests cover illustrative calculations, live-quote validation, floor decisions, local storage handling, and API validation/error behavior. Provider-facing tests use controlled responses; passing tests does not establish the provider’s current availability.

`npm run preview` serves the production frontend build only. It does not emulate the serverless API.

## Live supplier-invoice checks

The Supplier invoice tab accepts an exact cNGN invoice amount and a minimum rate in cNGN per USDT. The browser requests `GET /api/quote?buyAmount=<base-unit amount>`. The server validates the amount and asks Textile FX’s `/v2/rfq/preview` endpoint for USDT to cNGN on Celo, chain ID 42220.

The server returns only the quoted USDT input, cNGN output, fee when provided, effective rate, and a timestamp. It verifies the returned amount matches the requested invoice, rejects malformed provider data, disables caching, and bounds the provider request with a timeout. A missing fee is displayed as “Not provided”, not assumed to be zero.

The client validates the response again, rejects stale or mismatched responses, and compares the effective rate with the entered floor. Editing the inputs cancels or invalidates the previous result. No transfer is created when the floor is met.

The page asks the user to refresh after 60 seconds and disables saving an older result. This is an application freshness rule, not a quote reservation or execution guarantee. All live results are estimates that may change.

## USD to naira and back

The separate USD/naira estimate tab uses fixed examples:

- NGN 1,612.50 per USDC.
- NGN 1,610.50 per USDT.
- An example fee of 0.5% of the input amount.

For USD to naira, the calculator deducts the example fee and multiplies by the rate. For naira to USD, it deducts the example fee and divides by the rate. These calculations do not request live prices, save a rate-check record, or move funds. USDC and USDT are digital assets designed to track USD, not bank dollars.

## Saved checks and sample records

A live quote is saved only when the user chooses **Save this check**. The app stores up to 30 valid records in `localStorage` under `supplynaira.saved-checks.v1`, newest first. Records are local to that browser and origin; they are not synced to an account or shared across devices. Clearing site storage removes them. Storage failures are surfaced by the save action.

The Saved checks page supports filtering by outcome, searching by ID or invoice amount, viewing a check in a modal, and copying or downloading JSON. Exports explicitly identify the record as a quote check and state that no payment was executed. No transaction hash is fabricated.

Two historical sample dry runs are shown in a separate panel:

| Sample ID | cNGN invoice | Effective rate | Floor | Outcome |
| --- | --- | --- | --- | --- |
| `SN-20261127-8A6AA8` | 7,207.83 | 1,440.37 | 1,400 | Rate met |
| `SN-20261127-14149B` | 7,207.83 | 1,440.37 | 99,999 | Below floor |

Their USDT amount is a displayed estimate derived from the recorded rate and invoice amount. They are not live quote responses or evidence of a completed payment.

## Public receipt ledger

The public ledger is separate from browser-local saved checks. `/receipts` reads the versioned `receipts.json` data; `/receipt?id=<receipt-id>` shows a shareable record detail. The public records retain their original IDs, timestamps, amounts, decisions, status, reasons, and available transaction fields. They are not generated by a visitor saving a calculator result.

A dry run is explicitly labeled and does not establish that money moved. A `PAY` decision by itself is not settlement evidence. Refusals remain visible, and a missing swap or payment hash must not be replaced with an invented value. The source ledger currently contains dry-run and refusal records with no payment or swap hashes; it does not provide proof of a completed supplier payment.

## Motion, themes, and accessibility

GSAP supplies short route transitions and content reveals. Animations are cleaned up during route changes, and the application skips these transitions when `prefers-reduced-motion: reduce` is active. CSS also disables decorative motion under that preference.

The app offers light and dark themes alongside its responsive layouts. The app includes visible labels, keyboard-operable tabs, a mobile navigation menu, active-route indicators, focus handling after navigation, and a skip link. The receipts detail view uses a native dialog with Escape dismissal and focus restoration. Copy/download failures have visible error messages. Loading, stale-result, validation, request-failure, and local-save states are presented directly in the calculator.

## Deployment

Vercel uses the root `vercel.json`, runs `npm run build`, and serves `dist/` along with the `api/quote.js` function. The API route is separate from the interior-page rewrites. A static file-only host can show the interface and example calculator, but needs an equivalent `/api/quote` service for live checks.

No wallet secret or signing key is needed for this read-only quote preview. Do not add payment credentials to client-side code or commit them to the repository.

## Before adding actual payments

Payment execution is a separate integration. It requires authenticated authorization, supported asset/network checks, verified destinations, a fresh executable quote with fees and expiry, server-side floor enforcement, explicit confirmation, idempotent transaction handling, and settlement tracking. Payment receipts must be derived from actual confirmed provider or chain events.

The Guide page identifies Celo, Textile FX, and the supplied agent wallet. It preserves the registered ERC-8004 agent ID **10201**, attribution tag `celo_c0228acc2fa8`, and [registration transaction](https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d) from the existing project. Registration is identity evidence, not evidence of a payment. The reference wallet is not an instruction to send funds.
