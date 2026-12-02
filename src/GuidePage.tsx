import { ArrowLeftRight, BadgeCheck, CircleHelp, ClipboardList, FileCheck2, Gauge, RefreshCw, Share2, Wallet } from 'lucide-react';

type Props = { onNavigate: (path: string) => void };
const STEPS = [
  { icon: <ClipboardList size={23}/>, title: 'Start with the invoice.', body: 'Enter the amount your supplier needs to receive in cNGN, on the Calculator or straight on the Pay a supplier page. Think stock for the shop, materials for a job, or the next delivery.' },
  { icon: <Gauge size={23}/>, title: 'Set your lowest acceptable rate.', body: 'Choose the minimum cNGN you want for each USDT. That number is your floor. Nothing in SupplyNaira moves below it, not the check and not the payment.' },
  { icon: <RefreshCw size={23}/>, title: 'Check the live rate.', body: 'SupplyNaira requests a fresh quote from Textile FX: the USDT cost, the effective rate, and any fee the quote provides. If the rate meets your floor, the check can become a payment.' },
  { icon: <Share2 size={23}/>, title: 'Share it with your supplier.', body: 'Turn the check into a payment and send your supplier the link. They see the exact cNGN they will receive and enter the wallet they want it in, in their own words, not typed from memory by you.' },
  { icon: <ArrowLeftRight size={23}/>, title: 'Agree, or counter.', body: 'If the rate works, your supplier agrees and receives a confirmation code to send back to you. If it does not, they drag the counter-offer bar to a rate that works and return the link. No agreement, no payment: nothing is signed and nothing moves until you both settle on the rate.' },
  { icon: <FileCheck2 size={23}/>, title: 'Pay from your wallet. Keep the receipt.', body: 'Enter the code, connect your own wallet, and confirm the payment there. The conversion runs at or above your floor and your supplier receives the exact invoice, straight from your wallet. Paid or refused, the outcome lands on the public receipts board.' },
];
const GLOSSARY = [
  ['USDT', 'A digital asset designed to track the US dollar. It is the starting currency for this quote flow. It is not a bank dollar.'],
  ['cNGN', 'A digital asset designed to track Nigerian naira. The invoice amount here is in cNGN on Celo, not a Nigerian bank-account balance.'],
  ['Floor', 'Your minimum acceptable exchange rate, measured in cNGN per USDT. A higher floor asks for more cNGN for each USDT.'],
  ['Quote', 'A point-in-time estimate of the conversion. It can change or expire. Checking or saving one does not move funds.'],
  ['Confirmation code', 'The short code your supplier receives when they agree to a payment. It is built from the payment details and their wallet, so entering it proves the agreement matches the payment you are about to make.'],
];

export default function GuidePage({ onNavigate }: Props) {
  return <div className="sp-guide-page">
    <header className="sp-page-heading"><div><p className="sp-eyebrow">LET’S MAKE IT MAKE SENSE</p><h1>A supplier to pay.<br/>A rate worth checking.</h1><p>You know the invoice. You choose the lowest rate that works for you. SupplyNaira checks the numbers, then walks the payment from your supplier’s agreement to a public receipt.</p></div><button className="sp-button" onClick={() => onNavigate('/pay')}>Pay a supplier</button></header>

    <section className="sp-guide-grid" aria-label="How SupplyNaira works">{STEPS.map((step, index) => <article className="sp-panel sp-guide-step" key={step.title}><div className="sp-guide-step-top"><span className="sp-step-icon" aria-hidden="true">{step.icon}</span><span className="sp-eyebrow">STEP {index + 1}</span></div><h2>{step.title}</h2><p>{step.body}</p></article>)}</section>

    <section className="sp-panel sp-guide-note" aria-labelledby="preview-heading"><CircleHelp size={25} aria-hidden="true"/><div><h2 id="preview-heading">A rate check is a pause, not a payment.</h2><p>A check on its own still moves nothing, and saving one only keeps the numbers in this browser. Money moves only inside a payment: your supplier agrees to the rate first, then you pay from your own wallet. At payment time the quote is fetched fresh, and if that rate sits below your floor, the payment refuses before you sign anything, and the refusal goes on record.</p><p className="sp-helper">Every payment needs three things: a fresh quote at payment time, the supplier’s own wallet confirmed by their confirmation code, and your confirmation in your wallet. Miss one and nothing moves.</p></div></section>

    <section className="sp-panel" aria-labelledby="glossary-heading"><div className="sp-panel-heading"><div><p className="sp-eyebrow">SMALL GLOSSARY. BIG CLARITY.</p><h2 id="glossary-heading">Five things to know.</h2></div><span className="sp-pill">Plain English</span></div><dl className="sp-glossary">{GLOSSARY.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl></section>

    <section className="sp-panel sp-identity" aria-labelledby="identity-heading"><div className="sp-panel-heading"><div><p className="sp-eyebrow">MEET THE AGENT</p><h2 id="identity-heading">SupplyNaira, on Celo.</h2></div><span className="sp-step-icon" aria-hidden="true"><Wallet size={23}/></span></div><p className="sp-helper">The agent’s identity is public so anyone can verify it. The agent never holds your money: payments run from your own wallet, and the agent’s part is the quote, the floor check and the receipt.</p><dl className="sp-stat-list"><div><dt>Network</dt><dd>Celo</dd></div><div><dt>Quote provider</dt><dd>Textile FX</dd></div><div><dt>ERC-8004 agent</dt><dd><span className="sp-pill">Registered · ID 10201</span></dd></div><div><dt>Registration</dt><dd><a href="https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d" target="_blank" rel="noreferrer">View on CeloScan</a></dd></div><div><dt>Attribution tag</dt><dd><code>celo_c0228acc2fa8</code></dd></div></dl></section>

    <section className="sp-panel sp-guide-cta"><span className="sp-step-icon" aria-hidden="true"><BadgeCheck size={25}/></span><div><h2>Bring an invoice. Leave with a clearer picture.</h2><p>A live quote and a simple floor check are a good place to start.</p></div><button className="sp-button" onClick={() => onNavigate('/calculator')}>Check an invoice</button></section>
  </div>;
}
