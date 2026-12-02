import { BadgeCheck, CircleHelp, ClipboardList, FileCheck2, Gauge, RefreshCw, Wallet } from 'lucide-react';

type Props = { onNavigate: (path: string) => void };
const STEPS = [
  { icon: <ClipboardList size={23}/>, title: 'Start with the invoice.', body: 'Enter the amount your supplier needs to receive in cNGN. Think stock for the shop, materials for a job, or the next delivery.' },
  { icon: <Gauge size={23}/>, title: 'Set your lowest acceptable rate.', body: 'Choose the minimum cNGN you want for each USDT. That number is your floor. It gives the rate check a clear line to respect.' },
  { icon: <RefreshCw size={23}/>, title: 'Ask for a fresh quote.', body: 'SupplyNaira requests a live quote from Textile FX. You can see the quoted USDT amount, the effective rate, and any fee the quote provides.' },
  { icon: <FileCheck2 size={23}/>, title: 'Read the result. Keep the record.', body: 'If the effective rate is at or above your floor, the check says “Rate met.” Otherwise it says “Below floor.” Choose “Save this check” to keep the result in this browser.' },
];
const GLOSSARY = [
  ['USDT', 'A digital asset designed to track the US dollar. It is the starting currency for this quote flow. It is not a bank dollar.'],
  ['cNGN', 'A digital asset designed to track Nigerian naira. The invoice amount here is in cNGN on Celo, not a Nigerian bank-account balance.'],
  ['Floor', 'Your minimum acceptable exchange rate, measured in cNGN per USDT. A higher floor asks for more cNGN for each USDT.'],
  ['Quote', 'A point-in-time estimate of the conversion. It can change or expire. Checking or saving one does not move funds.'],
];

export default function GuidePage({ onNavigate }: Props) {
  return <div className="sp-guide-page">
    <header className="sp-page-heading"><div><p className="sp-eyebrow">LET’S MAKE IT MAKE SENSE</p><h1>A supplier to pay.<br/>A rate worth checking.</h1><p>You know the invoice. You choose the lowest rate that works for you. SupplyNaira helps you check the numbers before your next move.</p></div><button className="sp-button" onClick={() => onNavigate('/calculator')}>Try a rate check</button></header>

    <section className="sp-guide-grid" aria-label="How the rate check works">{STEPS.map((step, index) => <article className="sp-panel sp-guide-step" key={step.title}><div className="sp-guide-step-top"><span className="sp-step-icon" aria-hidden="true">{step.icon}</span><span className="sp-eyebrow">STEP {index + 1}</span></div><h2>{step.title}</h2><p>{step.body}</p></article>)}</section>

    <section className="sp-panel sp-guide-note" aria-labelledby="preview-heading"><CircleHelp size={25} aria-hidden="true"/><div><h2 id="preview-heading">A rate check is a pause, not a payment.</h2><p>This experience shows live quoted estimates. Choose “Save this check” if you want to keep the outcome of your floor check in this browser. A check on its own still moves nothing. When you are ready, a payment begins on the Pay a supplier page, as an instruction that you and your supplier both agree to first.</p><p className="sp-helper">Before any future payment, a connected product would need a fresh valid quote, a verified destination, and your explicit confirmation.</p></div></section>

    <section className="sp-panel" aria-labelledby="glossary-heading"><div className="sp-panel-heading"><div><p className="sp-eyebrow">SMALL GLOSSARY. BIG CLARITY.</p><h2 id="glossary-heading">Four things to know.</h2></div><span className="sp-pill">Plain English</span></div><dl className="sp-glossary">{GLOSSARY.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl></section>

    <section className="sp-panel sp-identity" aria-labelledby="identity-heading"><div className="sp-panel-heading"><div><p className="sp-eyebrow">MEET THE AGENT</p><h2 id="identity-heading">SupplyNaira, on Celo.</h2></div><span className="sp-step-icon" aria-hidden="true"><Wallet size={23}/></span></div><p className="sp-helper">The agent’s identity is public so anyone can verify it. Its funding address is not posted here: it is revealed inside a payment, after the importer and the supplier have both agreed to the rate.</p><dl className="sp-stat-list"><div><dt>Network</dt><dd>Celo</dd></div><div><dt>Quote provider</dt><dd>Textile FX</dd></div><div><dt>ERC-8004 agent</dt><dd><span className="sp-pill">Registered · ID 10201</span></dd></div><div><dt>Registration</dt><dd><a href="https://celoscan.io/tx/0x101e3ba7717c767cc04a09dccd845f487887e0af7768dc08693ec0dc5e11331d" target="_blank" rel="noreferrer">View on CeloScan</a></dd></div><div><dt>Attribution tag</dt><dd><code>celo_c0228acc2fa8</code></dd></div></dl></section>

    <section className="sp-panel sp-guide-cta"><span className="sp-step-icon" aria-hidden="true"><BadgeCheck size={25}/></span><div><h2>Bring an invoice. Leave with a clearer picture.</h2><p>A live quote and a simple floor check are a good place to start.</p></div><button className="sp-button" onClick={() => onNavigate('/calculator')}>Check an invoice</button></section>
  </div>;
}
