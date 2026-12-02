'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownUp, Check, ChevronDown, ChevronRight, CircleHelp, Copy, Globe2, Layers3, Menu, Minus, Plus, ShieldCheck, Wallet, X } from 'lucide-react';
import { calculateQuote, getAmountError, type Asset, type Direction, type Quote } from './quote';
import { formatGroupedInput, stripGrouping } from './payment';
import './supplynaira.css';

export type SupplyNairaProps = {
  /** Hand the indicative estimate to your authenticated app. Obtain a fresh server quote there. */
  onContinue?: (estimate: Quote) => void | Promise<void>;
  privacyUrl?: string;
  termsUrl?: string;
  supportUrl?: string;
};

const money = (amount: number, decimals = 2) => amount.toLocaleString('en-NG', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function Brand({ small = false }: { small?: boolean }) {
  return <span className={`sn-brand ${small ? 'sn-brand-small' : ''}`}><svg viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="M37 51C27 39 31 18 49 16c10-1 18 3.5 23 9.5M74.5 17L73 31l-14-3" stroke="#26C972" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round"/><path d="M63 49c10 12 6 33-12 35-10 1-18-3.5-23-9.5M25.5 83L27 69l14 3" stroke="#FBC756" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round"/><path d="M44.5 57V43l11 14V43M41.5 48.25h17M41.5 51.75h17" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round"/></svg><span>Supply<span className="sn-brand-naira">Naira</span><span className="sn-brand-period">.</span></span></span>;
}

function Coin({ asset, small = false }: { asset: Asset | 'NGN'; small?: boolean }) {
  return <span aria-hidden="true" className={`sn-coin sn-coin-${asset.toLowerCase()} ${small ? 'sn-coin-small' : ''}`}>{asset === 'NGN' ? '₦' : asset === 'USDT' ? '₮' : '$'}</span>;
}

const useCases = [
  { name: 'Freelancers', tag: 'GLOBAL WORK. LOCAL LIFE.', title: 'From “invoice paid”\nto everyday possibilities.', body: 'Your work crosses borders. Your money should keep up. Explore a direct path from USD earnings to the naira you use every day.', note: 'For the independent minds building beyond borders.', label: 'Your next project', amount: '1,250.00', detail: 'USD earnings', items: ['Work with clients anywhere', 'See your conversion before you commit', 'Keep a clear record of every move'] },
  { name: 'Everyday earners', tag: 'MORE CHOICE. LESS FRICTION.', title: 'Money that fits\nthe way you live.', body: 'From monthly expenses to your next big plan, move between USD and naira with a clear view of what you send and what you receive.', note: 'For everyday plans and everything coming next.', label: 'Your next move', amount: '250.00', detail: 'USD to naira', items: ['Choose the direction that works for you', 'Understand the rate and fee upfront', 'Plan your conversion with confidence'] },
  { name: 'Businesses', tag: 'BUILT AROUND YOUR BUSINESS.', title: 'Think globally.\nKeep business moving.', body: 'Explore USD conversion for your business. Bring more clarity to cross-currency planning, from incoming revenue to local expenses.', note: 'For ambitious teams with a world of opportunity.', label: 'Your next opportunity', amount: '5,000.00', detail: 'Cross-currency planning', items: ['Preview conversions in either direction', 'Compare USDC and USDT estimates', 'Review the details in one place'] },
];

const faqs = [
  { q: 'What is SupplyNaira?', a: 'SupplyNaira is designed to make moving between Nigerian naira and USD easier to understand. This website introduces the product and lets you explore the conversion experience.' },
  { q: 'Which currencies can I explore?', a: 'The preview supports Nigerian naira (NGN), USDC, and USDT. USDC and USDT are digital assets designed to track the US dollar (USD); they are not bank dollars. Available assets and networks must be confirmed in the connected app before a transfer.' },
  { q: 'Is the exchange rate on this page live?', a: 'No. The calculator uses a fixed illustrative rate and an example 0.5% fee to demonstrate the experience. These are not an offer or a guaranteed rate. A connected app must provide a fresh quote, applicable fees, and any network costs before you confirm.' },
  { q: 'Can I transfer money from this preview?', a: 'No funds move on this website. Preview conversion opens a summary so you can explore the flow without connecting a wallet or entering bank details. Actual transfers require the authenticated SupplyNaira app and its payment integrations.' },
  { q: 'What happens before an actual conversion?', a: 'In a connected product, you would verify your account as required, choose a supported network or recipient, review a current quote and all fees, then confirm. Availability, limits, and settlement timing depend on the integrated providers.' },
];

export default function SupplyNairaPage({ onContinue, privacyUrl, termsUrl, supportUrl }: SupplyNairaProps) {
  const [direction, setDirection] = useState<Direction>('sell');
  const [asset, setAsset] = useState<Asset>('USDC');
  const [amount, setAmount] = useState('250');
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeUseCase, setActiveUseCase] = useState(0);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [review, setReview] = useState<Quote | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [handoffError, setHandoffError] = useState('');
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quote = calculateQuote(amount, direction, asset);
  const error = getAmountError(amount, direction);
  const useCase = useCases[activeUseCase];

  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  useEffect(() => {
    if (!review || !dialog.current) return;
    const priorFocus = document.activeElement as HTMLElement | null;
    dialog.current.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; priorFocus?.focus(); };
  }, [review]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  function setMode(next: Direction) {
    if (next === direction) return;
    setDirection(next);
    setAmount(next === 'sell' ? '250' : '400000');
  }
  function focusCalculator() {
    setMenuOpen(false);
    amountInput.current?.focus({ preventScroll: true });
    document.getElementById('convert')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  }
  function previewConversion() {
    if (!quote) return;
    setCopied(false); setCopyError(''); setHandoffError('');
    setReview({ ...quote });
  }
  async function copyEstimate() {
    if (!review) return;
    try {
      await navigator.clipboard.writeText(`SupplyNaira | illustrative estimate only, not a receipt\n${review.direction === 'sell' ? 'Sell' : 'Buy'} ${review.asset}\nSend: ${money(review.input)} ${review.direction === 'sell' ? review.asset : 'NGN'}\nExample fee (0.5%): ${money(review.fee)} ${review.direction === 'sell' ? review.asset : 'NGN'}\nEstimated receive: ${money(review.output)} ${review.direction === 'sell' ? 'NGN' : review.asset}\nExample rate: NGN ${money(review.rate)} per ${review.asset}\nNo funds have moved.`);
      setCopied(true); setCopyError('');
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch { setCopyError('Copy unavailable. You can select the estimate details instead.'); }
  }
  async function continueInApp() {
    if (!onContinue || !review) return;
    setPending(true); setHandoffError('');
    try { await onContinue(review); } catch { setHandoffError('We couldn’t open the app. Please try again.'); } finally { setPending(false); }
  }

  return <div className="sn-page" id="top">
    <a className="sn-skip" href="#main">Skip to content</a>
    <div className="sn-dark-top">
      <header className="sn-header sn-container">
        <a href="#top" aria-label="SupplyNaira home"><Brand /></a>
        <nav className="sn-desktop-nav" aria-label="Main navigation"><a href="#why-supplynaira">Why SupplyNaira</a><a href="#how-it-works">How it works</a><a href="#faq">FAQs</a></nav>
        <button className="sn-button sn-header-cta" onClick={focusCalculator}>Explore SupplyNaira</button>
        <button className="sn-menu-button" onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="mobile-nav">{menuOpen ? <X /> : <Menu />}</button>
        {menuOpen && <nav className="sn-mobile-nav" id="mobile-nav" aria-label="Mobile navigation"><a onClick={() => setMenuOpen(false)} href="#why-supplynaira">Why SupplyNaira</a><a onClick={() => setMenuOpen(false)} href="#how-it-works">How it works</a><a onClick={() => setMenuOpen(false)} href="#faq">FAQs</a><button className="sn-button" onClick={focusCalculator}>Explore SupplyNaira</button></nav>}
      </header>
      <main id="main">
        <section className="sn-hero sn-container" aria-labelledby="hero-title">
          <div className="sn-hero-copy">
            <div className="sn-eyebrow"><span className="sn-eyebrow-line"/> YOUR WORLD. YOUR CURRENCY.</div>
            <h1 id="hero-title">Global hustle.<br/>Local living.<br/><span>One connection.</span></h1>
            <p className="sn-hero-description">Bring your USD closer to home.<br className="sn-desktop-break"/> A simpler way to move from USD to naira<br className="sn-desktop-break"/> and back, with USDC and USDT.</p>
            <div className="sn-hero-actions"><button className="sn-button sn-button-large" onClick={focusCalculator}>Find your conversion</button><a className="sn-text-link" href="#how-it-works"><span className="sn-play"><ChevronRight size={17}/></span> See how it works</a></div>
            <div className="sn-hero-proof"><span><ShieldCheck size={17}/> Clarity at every step</span><span><Wallet size={17}/> Your money, your move</span></div>
          </div>
          <div className="sn-calculator-wrap">
            <div className="sn-orbit sn-orbit-one" aria-hidden="true"/><div className="sn-orbit sn-orbit-two" aria-hidden="true"/>
            <div className="sn-calculator" id="convert">
              <div className="sn-calculator-heading"><div><span className="sn-label">A LITTLE PREVIEW OF WHAT’S POSSIBLE</span><h2>Make your next move.</h2></div><span className="sn-preview-badge">Preview</span></div>
              <div className="sn-segment" role="group" aria-label="Conversion direction"><button aria-pressed={direction === 'sell'} className={direction === 'sell' ? 'is-active' : ''} onClick={() => setMode('sell')}>USD to naira</button><button aria-pressed={direction === 'buy'} className={direction === 'buy' ? 'is-active' : ''} onClick={() => setMode('buy')}>Naira to USD</button></div>
              <form onSubmit={event => { event.preventDefault(); previewConversion(); }} noValidate>
                <div className={`sn-currency-box ${error ? 'has-error' : ''}`}>
                  <label className="sn-field-label" htmlFor="send-amount">You send</label>
                  <div className="sn-amount-row"><input ref={amountInput} id="send-amount" inputMode="decimal" autoComplete="off" value={formatGroupedInput(amount)} onChange={event => setAmount(stripGrouping(event.target.value))} aria-invalid={!!error} aria-describedby={error ? 'amount-error' : 'quote-disclaimer'} />{direction === 'sell' ? <AssetSelect asset={asset} onChange={setAsset} id="send-asset"/> : <span className="sn-currency-pill"><Coin asset="NGN" small/> NGN</span>}</div>
                  <span className="sn-field-caption">{direction === 'sell' ? 'USD' : 'Nigerian naira'}</span>
                </div>
                <div className="sn-switch-row"><button type="button" className="sn-switch" aria-label="Reverse conversion direction" onClick={() => setMode(direction === 'sell' ? 'buy' : 'sell')}><ArrowDownUp size={18}/></button><span>One simple conversion</span></div>
                <div className="sn-currency-box sn-receive-box"><span className="sn-field-label">You receive, estimated</span><div className="sn-amount-row"><output className={`sn-output ${quote && quote.output >= 1000000 ? 'sn-output-long' : ''}`} aria-live="polite" aria-atomic="true">{quote ? money(quote.output) : '0.00'}</output>{direction === 'sell' ? <span className="sn-currency-pill"><Coin asset="NGN" small/> NGN</span> : <AssetSelect asset={asset} onChange={setAsset} id="receive-asset"/>}</div><span className="sn-field-caption">{direction === 'sell' ? 'Nigerian naira' : 'USD'}</span></div>
                {error && <p className="sn-error" id="amount-error" role="status">{error}</p>}
                <div className="sn-quote-details"><div><span>Example exchange rate</span><strong>1 {asset} = ₦{money(asset === 'USDC' ? 1612.5 : 1610.5)}</strong></div><div><span>Example fee <span className="sn-fee-rate">(0.5%)</span></span><strong>{quote ? `${direction === 'sell' ? '' : '₦'}${money(quote.fee)}${direction === 'sell' ? ` ${asset}` : ''}` : '0.00'}</strong></div></div>
                <button className="sn-button sn-convert-button" type="submit" disabled={!quote}>Preview conversion</button>
                <p className="sn-preview-note" id="quote-disclaimer"><CircleHelp size={14}/> Illustrative rates. No funds move in this preview.</p>
              </form>
            </div>
            <div className="sn-calculator-caption"><span className="sn-caption-line"/> A world of possibilities. A familiar currency.</div>
          </div>
        </section>
        <div className="sn-currency-strip sn-container"><p>USD TO NAIRA.<br/><span>AND BACK.</span></p><div className="sn-rail-assets"><span><Coin asset="USDC" small/> USDC <small>USD Coin</small></span><span><Coin asset="USDT" small/> USDT <small>Tether</small></span><span className="sn-rail-connector" aria-hidden="true"><i/><ArrowDownUp size={18}/><i/></span><span><Coin asset="NGN" small/> NGN <small>Nigerian naira</small></span></div><span className="sn-rail-footnote">Different currencies.<br/>One connected experience.</span></div>
      </main>
    </div>

    <section className="sn-use-cases" id="why-supplynaira" aria-labelledby="use-case-heading"><div className="sn-container">
      <div className="sn-section-top"><div><div className="sn-eyebrow">MADE FOR YOUR KIND OF AMBITION</div><h2 id="use-case-heading">Earn everywhere.<br/>Live without the friction.</h2></div><p>For the work you do, the plans you make,<br className="sn-desktop-break"/> and the life you’re building.</p></div>
      <div className="sn-use-tabs" role="tablist" aria-label="Who SupplyNaira is for">{useCases.map((item, index) => <button key={item.name} id={`audience-tab-${index}`} role="tab" aria-selected={index === activeUseCase} aria-controls="audience-panel" tabIndex={activeUseCase === index ? 0 : -1} onClick={() => setActiveUseCase(index)} onKeyDown={event => { const next = event.key === 'ArrowRight' ? (index + 1) % 3 : event.key === 'ArrowLeft' ? (index + 2) % 3 : event.key === 'Home' ? 0 : event.key === 'End' ? 2 : null; if (next !== null) { event.preventDefault(); setActiveUseCase(next); document.getElementById(`audience-tab-${next}`)?.focus(); } }}>{item.name}</button>)}</div>
      <div className="sn-audience-panel" id="audience-panel" role="tabpanel" aria-labelledby={`audience-tab-${activeUseCase}`}>
        <div className="sn-audience-copy"><span className="sn-label">{useCase.tag}</span><h3>{useCase.title}</h3><p>{useCase.body}</p><ul>{useCase.items.map(item => <li key={item}><Check size={17}/>{item}</li>)}</ul><button className="sn-underlined-button" onClick={focusCalculator}>Explore your conversion</button></div>
        <div className="sn-money-visual"><div className="sn-visual-grid" aria-hidden="true"/><span className="sn-visual-label">A WORLD OF WORK. A CURRENCY CALLED HOME.</span><div className="sn-project-card"><div className="sn-project-top"><span className="sn-project-icon"><Globe2 size={20}/></span><span>{useCase.label}<small>Illustrative example</small></span><span className="sn-project-chip">USDC</span></div><span className="sn-project-amount">{useCase.amount}<small>USDC</small></span><span className="sn-project-detail">{useCase.detail}</span><div className="sn-visual-route"><span><Coin asset="USDC"/>USD</span><div className="sn-route-line"><span/><ArrowDownUp size={18}/><span/></div><span><Coin asset="NGN"/>Nigerian naira</span></div><div className="sn-project-footer"><Brand small/><span>Closer to home.</span></div></div><div className="sn-visual-note"><span className="sn-gold-spark" aria-hidden="true">✳</span><p>{useCase.note}</p></div></div>
      </div>
    </div></section>

    <section className="sn-how sn-container" id="how-it-works" aria-labelledby="how-heading"><div className="sn-section-top"><div><div className="sn-eyebrow">LESS GUESSWORK. MORE CLARITY.</div><h2 id="how-heading">A clearer way<br/>from here to there.</h2></div><p>Know what you’re sending.<br/>Understand what comes next.</p></div><div className="sn-steps"><Feature icon={<ArrowDownUp/>} title="Choose your direction" body="USD to naira, or naira to USD. Start with the currency and amount that work for you."/><Feature icon={<Layers3/>} title="See the whole picture" body="Review the exchange rate, fee, and estimated amount together. No mental maths required."/><Feature icon={<ShieldCheck/>} title="Make an informed move" body="In the connected app, review a fresh quote and your destination before confirming a conversion."/></div><div className="sn-how-note"><CircleHelp size={17}/><p>You can explore the first two steps right here. Real transfers happen in the connected SupplyNaira app.</p><button onClick={focusCalculator}>Try the preview</button></div></section>

    <section className="sn-faq-section" id="faq"><div className="sn-container sn-faq-grid"><div><div className="sn-eyebrow">GOOD QUESTIONS. CLEAR ANSWERS.</div><h2>A little clarity<br/>goes a long way.</h2><p>Get to know SupplyNaira<br/>before your next move.</p>{supportUrl && <a className="sn-underlined-button" href={supportUrl}>Talk to the team</a>}</div><div className="sn-faq-list">{faqs.map((faq, index) => <div className={`sn-faq ${openFaq === index ? 'is-open' : ''}`} key={faq.q}><h3><button aria-expanded={openFaq === index} aria-controls={`faq-panel-${index}`} id={`faq-button-${index}`} onClick={() => setOpenFaq(openFaq === index ? null : index)}>{faq.q}{openFaq === index ? <Minus size={19}/> : <Plus size={19}/>}</button></h3><div id={`faq-panel-${index}`} role="region" aria-labelledby={`faq-button-${index}`} hidden={openFaq !== index}><p>{faq.a}</p></div></div>)}</div></div></section>

    <section className="sn-final-section"><div className="sn-container sn-final-cta"><div className="sn-final-art" aria-hidden="true"><span>₦</span><i/></div><div className="sn-final-copy"><div className="sn-eyebrow">BORDERLESS AMBITION. EVERYDAY POSSIBILITY.</div><h2>Your next move<br/>starts here.</h2><p>USD and naira. A little more connected.</p><button className="sn-button sn-button-large" onClick={focusCalculator}>Explore SupplyNaira</button></div><span className="sn-final-star" aria-hidden="true">✳</span></div></section>

    <footer className="sn-footer"><div className="sn-container"><div className="sn-footer-top"><div><a href="#top" aria-label="SupplyNaira home"><Brand/></a><p>Global possibilities. Local connection.</p></div><nav aria-label="Footer navigation"><a href="#why-supplynaira">Why SupplyNaira</a><a href="#how-it-works">How it works</a><a href="#faq">FAQs</a></nav><a className="sn-back-top" href="#top">Back to top</a></div><div className="sn-footer-bottom"><span>© {new Date().getFullYear()} SupplyNaira.</span><span>Designed for Nigeria. Connected to the world.</span><div>{privacyUrl && <a href={privacyUrl}>Privacy</a>}{termsUrl && <a href={termsUrl}>Terms</a>}<span className="sn-design-preview">Product design preview</span></div></div></div></footer>

    <dialog ref={dialog} className="sn-dialog" aria-labelledby="review-title" onCancel={() => setReview(null)} onClose={() => setReview(null)} onClick={event => { if (event.target === dialog.current) { const rect = dialog.current.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) { dialog.current.close(); setReview(null); } } }}>
      {review && <><div className="sn-dialog-top"><span className="sn-preview-badge">Conversion preview</span><button className="sn-close" onClick={() => { dialog.current?.close(); setReview(null); }} aria-label="Close preview"><X size={22}/></button></div><h2 id="review-title">Your move, at a glance.</h2><p className="sn-dialog-intro">An illustrative estimate. No funds have moved.</p><div className="sn-review-amount"><span>Estimated amount you receive</span><strong>{review.direction === 'sell' ? '₦' : ''}{money(review.output)}<small>{review.direction === 'sell' ? 'NGN' : review.asset}</small></strong></div><dl className="sn-review-details"><div><dt>You send</dt><dd>{money(review.input)} {review.direction === 'sell' ? review.asset : 'NGN'}</dd></div><div><dt>Example rate</dt><dd>₦{money(review.rate)} / {review.asset}</dd></div><div><dt>Example fee (0.5%)</dt><dd>{money(review.fee)} {review.direction === 'sell' ? review.asset : 'NGN'}</dd></div></dl><div className="sn-review-info"><ShieldCheck size={21}/><p>A real conversion needs a fresh quote, an eligible account, and a verified destination in the connected app. Network costs may also apply.</p></div>{onContinue && <button className="sn-button sn-convert-button" disabled={pending} onClick={continueInApp}>{pending ? 'Opening app…' : 'Continue in SupplyNaira'}</button>}{handoffError && <p className="sn-error" role="alert">{handoffError}</p>}<div className="sn-dialog-actions"><button className="sn-button sn-button-outline" onClick={copyEstimate}>{copied ? <Check size={17}/> : <Copy size={17}/>} {copied ? 'Estimate copied' : 'Copy estimate'}</button><button className="sn-button" onClick={() => { dialog.current?.close(); setReview(null); }}>Keep exploring</button></div><div aria-live="polite" className="sn-copy-status">{copyError || (copied ? 'Estimate copied to clipboard.' : '')}</div></>}
    </dialog>
  </div>;
}

function AssetSelect({ asset, onChange, id }: { asset: Asset; onChange: (asset: Asset) => void; id: string }) {
  return <div className="sn-asset-select"><Coin asset={asset} small/><label className="sn-sr-only" htmlFor={id}>USD asset</label><select id={id} value={asset} onChange={event => onChange(event.target.value as Asset)}><option value="USDC">USDC</option><option value="USDT">USDT</option></select><ChevronDown size={14} aria-hidden="true"/></div>;
}
function Feature({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return <article className="sn-step"><div className="sn-step-icon">{icon}</div><h3>{title}</h3><p>{body}</p></article>;
}
