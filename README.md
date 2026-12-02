# SupplyNaira

A clearer way to check a supplier invoice against your minimum exchange rate. SupplyNaira previews the USDT needed for an exact cNGN invoice amount on Celo, compares the effective rate with your floor, and lets you save the result.

**Current scope: quotes and estimates only.** This website does not connect wallets, reserve rates, execute swaps, send payments, or pay Nigerian bank accounts. Saved checks and sample dry runs are not transaction receipts. cNGN is a naira stablecoin, not a bank deposit.

## Product pages

| Page | Purpose |
| --- | --- |
| `/` | Product introduction, interactive sample rate decisions, and links to the tools. |
| `/calculator` | A live supplier-invoice quote check, plus a separate illustrative USD to naira / naira to USD calculator. |
| `/receipts` | The public receipt ledger loaded from `receipts.json`, retaining reported statuses and dry-run labels. |
| `/receipt?id=<receipt-id>` | Shareable detail for a public ledger record, including supplied quote, reason, and transaction evidence. |
| `/saved-checks` | Checks explicitly saved in this browser, with search, filters, details, and JSON export. |
| `/how-it-works` | The invoice and minimum-rate workflow, currency glossary, and agent identity information. |

The interface uses React, TypeScript, Vite, Lucide icons, and GSAP. It adapts to mobile screens, offers light and dark themes, supports keyboard navigation, and respects the system reduced-motion preference.

## Run and verify

Use a recent Node.js release with native TypeScript stripping and npm. Node.js 25.6.1 was used during development.

```sh
npm install
npm run dev
npm run build
node --test src/quote.test.mjs src/liveQuote.test.mjs tests/quote-api.test.mjs
```

The Vite development server serves the frontend. Use `vercel dev` to run the frontend together with the `/api/quote` serverless function locally, or use a Vercel deployment for the live quote flow. The illustrative calculator works without that endpoint. `npm run preview` serves the built frontend only.

See [website setup and behavior](docs/website.md) for the file map, quote handling, storage, motion, and deployment notes. `vercel.json` configures the build output and deep links for the product pages.

## How the live check works

1. Enter the exact invoice amount in cNGN and the minimum cNGN per USDT you will accept.
2. Request a read-only quote preview from Textile FX through `/api/quote`.
3. Compare the effective quoted rate with the floor. A rate equal to or above the floor meets it; a lower rate does not.
4. Optionally choose **Save this check** while the result is fresh. Records remain in this browser and can be reviewed or exported on the Saved checks page.

A successful rate check does not approve or execute a payment. A result more than 60 seconds old must be refreshed before it can be saved. This freshness rule is a UI safeguard, not a guaranteed quote lifetime or reserved price.

The separate USD/naira calculator uses fixed illustrative USDC and USDT rates with an example 0.5% fee. It is not a live price feed.

## Project direction

SupplyNaira began as a proposed supplier-payment agent for the **Stablecoin Corridors** track of Celo’s *Agents Open for Business* hackathon. The intended future payment flow is an exact-output USDT to cNGN conversion, a deterministic minimum-rate guard, an external supplier payment, and a public receipt derived from confirmed transactions.

Those payment capabilities are not implemented by this website. Remaining work includes authenticated payment authorization, destination verification, execution and settlement tracking, and provider-derived transaction receipts. The supplied public ledger is displayed as recorded; dry runs and refusals are not recast as successful payments.

The project is registered as **ERC-8004 agent ID 10201** on Celo. See the [registration transaction](https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d) and [`agent/registration.json`](agent/registration.json). The recorded attribution tag is `celo_c0228acc2fa8`. Registration establishes agent identity, not proof of a supplier payment.

## Celo reference addresses

| Asset or contract | Address |
| --- | --- |
| USDT | `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` |
| cNGN | `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f` |
| Textile LimitOrderReactor | `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3` |
| ERC-8004 Identity Registry | `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` |

These references do not indicate that this application has executed a transaction. No live payment evidence is claimed by the sample records.

## Licence

Apache-2.0. See [`LICENSE`](LICENSE).
