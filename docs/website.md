# SupplyNaira product website

A responsive React + TypeScript redesign of the supplied SupplyNaira page. It preserves the emerald, gold, and naira brand identity while introducing a focused conversion preview, audience tabs, an accessible review dialog, and FAQs.

This is a product design preview. It does not connect wallets, verify recipients, accept deposits, or transfer money. Rates, fees, and limits are illustrative; copied estimates are not transaction receipts.

## Run locally

Use a recent Node.js release and npm. The calculator tests were verified with Node.js 25.6.1, which imports TypeScript directly.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. To create and serve a production build:

```sh
npm run build
npm run preview
```

`npm run build` checks TypeScript and creates the static site in `dist/`.

## Validate the calculator

```sh
node --test src/quote.test.mjs
```

The tests cover both conversion directions, asset selection, fee calculations, accepted boundaries, and malformed amounts.

The preview uses NGN 1,612.50 per USDC or NGN 1,610.50 per USDT, with an example fee of 0.5% of the input amount. Sell estimates multiply the amount after fees by the rate; buy estimates divide it by the rate. Display values are rounded to two decimal places. These values are not pricing commitments or current market data.

## Integrate into the product

The reusable entry point is `src/SupplyNairaPage.tsx`. Keep `src/quote.ts` and `src/supplynaira.css` alongside it. The component imports its stylesheet and uses `lucide-react`. The styles use an `sn-` class prefix and page-level design variables; review the stylesheet's global body margin reset and Google Fonts import when combining it with an existing application.

The page accepts these optional props:

| Prop | Purpose |
| --- | --- |
| `onContinue` | Receives the selected `Quote` estimate after the visitor reviews it. Enables the “Continue in SupplyNaira” action. Supports an asynchronous handler and displays a retry message if it rejects. |
| `privacyUrl` | Shows the Privacy footer link when supplied. |
| `termsUrl` | Shows the Terms footer link when supplied. |
| `supportUrl` | Shows the “Talk to the team” link in the FAQ section. |

Example integration (replace the example paths with routes implemented in your product):

```tsx
import SupplyNairaPage from './SupplyNairaPage';

export default function MarketingPage() {
  return (
    <SupplyNairaPage
      privacyUrl="/privacy"
      termsUrl="/terms"
      supportUrl="/support"
      onContinue={(estimate) => {
        const params = new URLSearchParams({
          direction: estimate.direction,
          asset: estimate.asset,
          amount: String(estimate.input),
        });
        // This destination must authenticate the user and request a fresh server quote.
        window.location.assign(`/app/convert?${params.toString()}`);
      }}
    />
  );
}
```

The current standalone entry in `src/main.tsx` deliberately supplies no product routes or handler. Optional links and the app continuation button remain hidden until configured.

Treat the callback value as user intent only. The destination must validate the amount and asset again; never use the preview's `rate`, `fee`, or `output` to execute a transfer. In a Next.js application, place callback wiring in a client component, since functions cannot cross the server-to-client props boundary.

## Backend integration still required

- Provide authenticated onboarding and any required eligibility checks.
- Fetch supported assets, networks, banks, and transfer limits from the actual providers.
- Request server-generated quotes with expiry, all applicable fees, network costs, and a quote identifier.
- Verify the destination and require a fresh review before confirming a real transfer.
- Create transfers with server-side validation and idempotency; derive pending, failed, and settled states from provider events.
- Generate receipts only for confirmed transactions and connect genuine support and policy pages.

Only replace the preview wording and example rates once those services are connected. The redesign removes the original page's simulated live rates, fake recipient verification, automatic settlement success, and unsupported speed/security claims.

## Vercel

Import this repository in Vercel. The root vercel.json sets the Vite framework, npm run build command, and dist output directory.
