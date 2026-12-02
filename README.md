# SupplyNaira

SupplyNaira helps a Nigerian importer pay a supplier's invoice in cNGN, starting from USDT on Celo, at a rate the importer chooses in advance. Enter the exact cNGN amount on the invoice and the lowest exchange rate you will accept (your floor). SupplyNaira checks the live rate from Textile FX against that floor. If the rate is good enough and your supplier agrees, you pay from your own wallet, and the payment and its receipt are public.

SupplyNaira is non-custodial. It never holds your money, and there is no SupplyNaira account to top up. Your USDT stays in your wallet until you confirm the payment there, and the cNGN goes to your supplier's wallet. cNGN is a naira stablecoin, not a bank deposit, and SupplyNaira does not pay Nigerian bank accounts. Suppliers who want bank naira cash out in their own name; the paid receipt page lists platforms that accept cNGN and explains what to check first.

## How a payment works

1. **Check.** Enter the invoice amount in cNGN and your minimum rate in cNGN per USDT. SupplyNaira requests a live quote preview from Textile FX and compares the effective rate with your floor. A check moves no money and needs no wallet.
2. **Details.** Add who the payment is for and, if you know it, your supplier's wallet. You can also leave the wallet for your supplier to fill in themselves.
3. **Agreement.** You send your supplier a link. They see the exact cNGN they will receive, enter or confirm their own wallet, and agree. Agreeing gives them a short confirmation code. They can also counter with a different rate instead, and the two of you settle on a number before anything is paid. No agreement, no payment.
4. **Payment.** Back on your side, you enter the code, connect your own wallet, and confirm. SupplyNaira fetches a fresh firm quote and checks it against your floor again before your wallet is asked to sign anything. If the fresh rate is below your floor, the payment is refused and nothing is signed. If it passes, you sign two transactions in your wallet: the conversion (USDT to cNGN, settling into your wallet) and the transfer of the exact invoice amount to your supplier. The outcome, paid or refused, is recorded on the public receipts board.

## Your money stays yours

- Funds move only between your wallet and your supplier's wallet. The agent wallet never receives, holds, or forwards user funds.
- The floor is enforced in code before any signature is requested. A below-floor quote cannot be paid by accident or by persuasion.
- Cancelling is simply not signing. Before the payment step, an order can also be cancelled from the orders panel, and agreement links expire after 24 hours.
- The site holds no keys. Wallet connections use your own wallet app through the browser, and every transaction is confirmed by you in that wallet.

## The agent's role

The SupplyNaira agent is the organiser, not a middleman for funds. It obtains quotes, applies the floor rule, builds the transactions for your wallet to sign, reports the conversion, and issues receipts. The agent is registered on Celo as **ERC-8004 agent ID 10201** (see the [registration transaction](https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d) and [`agent/registration.json`](agent/registration.json)). Conversions carry the ERC-8021 attribution tag `celo_c0228acc2fa8` in the transaction data, so the activity is attributable on-chain.

## First live conversion

The first tagged conversion completed on 2 December 2026 and is on the public receipts board as receipt **SN-20261202-B89B71**: an invoice of exactly 3,000 cNGN paid to an external supplier (wallet `0x45Fe10b612fa17083acdeea80F9858796d473E99`), costing 2.076892 USDT at an effective rate of 1,444.47 cNGN per USDT against a floor of 1,400. Conversion transaction: `0x6c914a599ad9defae54162981d681c99a5f1423beeaf173d2327779a4383792b`. Payment transaction: `0x27a26e541c2beaa78fd2b573de1701c9293d7d1c1be8f9f379a0aefca8309eda`. That first run was executed by the agent under the earlier model. Payments made from the site today run the peer-to-peer flow described above, signed from the importer's own wallet, and their receipts are marked `p2p` with the importer's wallet recorded.

## Fees

SupplyNaira is free to use until after the Celo *Agents Open for Business* hackathon submission. When fees switch on, the first transaction for each importer is free and a fee applies from the second transaction onward, shown as its own line before you confirm and collected as a separate, visible transfer you sign after your supplier has been paid. The fee is never taken out of your supplier's amount: they always receive the exact invoice.

## Quote limits

Textile FX can only quote up to the depth its market makers are offering on the USDT to cNGN corridor at that moment, and that depth moves. On 2 December 2026 it was about 5,800 cNGN, so larger invoices could not be quoted at any rate that day, even though the site accepts invoice amounts up to 100,000,000 cNGN. When an amount is above the current ceiling, the site says so plainly, in the form "Quotes are currently available up to about ₦X", with the figure read live at the time. A smaller invoice, or splitting an invoice, usually works.

## Product pages

| Page | Purpose |
| --- | --- |
| `/` | Product introduction, interactive sample rate decisions, live rate, and links to the tools. |
| `/calculator` | A live supplier-invoice quote check, plus a separate illustrative USD to naira / naira to USD calculator that uses fixed example rates. |
| `/pay` | The four-step payment flow: check, details, agreement, and payment from your own wallet. Your orders are listed here too, each with its own Pay action. |
| `/agree` | The supplier's page: review the payment, enter or confirm a wallet, agree and receive a confirmation code, or counter with a different rate. |
| `/receipts` | The public receipt ledger loaded from `receipts.json`: payments, refusals, and clearly labelled dry runs. |
| `/receipt?id=<receipt-id>` | Shareable detail for a public ledger record, including the quote, the decision, and transaction links. Paid receipts also carry guidance on turning cNGN into bank naira. |
| `/saved-checks` | Rate checks you explicitly saved in this browser, with search, filters, details, and JSON export. Saved checks are quotes, not payment receipts. |
| `/how-it-works` | The workflow in plain English, a small glossary, and the agent identity information. |

The interface uses React, TypeScript, Vite, viem (for wallet access), Lucide icons, and GSAP. It adapts to mobile screens, offers light and dark themes, supports keyboard navigation, and respects the system reduced-motion preference.

## Run and verify

Use a recent Node.js release with native TypeScript stripping and npm. Node.js 25.6.1 was used during development.

```sh
npm install
npm run dev
npm run build
npm test
```

The Vite development server serves the frontend. Use `vercel dev` to run the frontend together with the serverless functions locally (`/api/quote` for quote previews and `/api/rfq` for the firm-quote flow used at payment time), or use a Vercel deployment. The illustrative calculator works without those endpoints. `npm run preview` serves the built frontend only.

See [website setup and behavior](docs/website.md) for the file map, quote handling, the payment flow, storage, and deployment notes. `vercel.json` configures the build output, deep links for the product pages, and a 90-second limit for the firm-quote functions, because a firm quote can be held by the provider for over a minute in the worst case.

## Celo reference addresses

| Asset or contract | Address |
| --- | --- |
| USDT | `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` |
| cNGN | `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f` |
| Textile LimitOrderReactor | `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3` |
| ERC-8004 Identity Registry | `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` |

## Licence

Apache-2.0. See [`LICENSE`](LICENSE).
