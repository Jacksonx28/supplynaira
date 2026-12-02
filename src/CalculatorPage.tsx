import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDownUp, ArrowLeftRight, Check, CheckCircle2, Clock3, Info, ReceiptText, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { calculateQuote, getAmountError, type Asset, type Direction } from './quote';
import { assessQuote, fetchLiveQuote, getQuoteAgeMs, makeCheck, parseFloor, parseInvoice, saveCheck, type LiveQuote } from './liveQuote';
import { formatGroupedInput, stripGrouping } from './payment';
import LogoSpinner from './LogoSpinner';

type CalculatorPageProps = {
  onNavigate: (path: string) => void;
  onSaved: () => void;
};

type CheckedRate = { quote: LiveQuote; floor: number };
type CalculatorMode = 'invoice' | 'estimate';
const FRESH_FOR_MS = 60_000;
const formatAmount = (amount: number, maximumFractionDigits = 2) => amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits });
const formatTime = (value: string) => new Intl.DateTimeFormat('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));

export default function CalculatorPage({ onNavigate, onSaved }: CalculatorPageProps) {
  const [mode, setMode] = useState<CalculatorMode>('invoice');
  const [invoice, setInvoice] = useState('7207.83');
  const [floor, setFloor] = useState('1400');
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [checked, setChecked] = useState<CheckedRate | null>(null);
  const [age, setAge] = useState(0);
  const [validationError, setValidationError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [direction, setDirection] = useState<Direction>('sell');
  const [asset, setAsset] = useState<Asset>('USDC');
  const [estimateAmount, setEstimateAmount] = useState('250');
  const requestNumber = useRef(0);
  const requestController = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestNumber.current += 1;
      requestController.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!checked) return;
    setAge(getQuoteAgeMs(checked.quote));
    const timer = setInterval(() => setAge(getQuoteAgeMs(checked.quote)), 1000);
    return () => clearInterval(timer);
  }, [checked]);

  const parsedInvoice = parseInvoice(invoice);
  const parsedFloor = parseFloor(floor);
  const invoiceError = !parsedInvoice && (attempted || invoice !== '') ? 'Enter a cNGN amount above 0 and up to 100,000,000, with at most 2 decimal places.' : '';
  const floorError = parsedFloor === null && (attempted || floor !== '') ? 'Enter a minimum rate above 0 and up to 1,000,000, with at most 2 decimal places.' : '';
  const stale = !!checked && age >= FRESH_FOR_MS;
  const decision = checked ? assessQuote(checked.quote, checked.floor) : null;
  const difference = checked ? checked.quote.effectiveRate - checked.floor : 0;
  const comparisonPrecision = difference !== 0 && Math.abs(difference) < 0.01
    ? Math.min(12, Math.max(6, 1 - Math.floor(Math.log10(Math.abs(difference))))) : 2;
  const estimate = calculateQuote(estimateAmount, direction, asset);
  const estimateError = getAmountError(estimateAmount, direction);

  function abortPending() {
    requestNumber.current += 1;
    requestController.current?.abort();
    requestController.current = null;
    setPending(false);
  }

  function clearCheck() {
    abortPending();
    setChecked(null);
    setRequestError('');
    setSaved(false);
    setSaveError('');
    setValidationError('');
  }

  function updateInvoice(value: string) {
    clearCheck();
    setInvoice(stripGrouping(value));
  }

  function updateFloor(value: string) {
    clearCheck();
    setFloor(stripGrouping(value));
  }

  function selectMode(next: CalculatorMode) {
    if (next === mode) return;
    if (next === 'estimate') abortPending();
    setMode(next);
  }

  async function checkRate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setAttempted(true);
    const currentInvoice = parseInvoice(invoice);
    const currentFloor = parseFloor(floor);
    if (!currentInvoice || currentFloor === null) {
      setValidationError(!currentInvoice ? 'Check the invoice amount before requesting a rate.' : 'Check your minimum rate before requesting a quote.');
      document.getElementById(!currentInvoice ? 'supplier-invoice' : 'minimum-rate')?.focus();
      return;
    }
    setValidationError('');

    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const id = ++requestNumber.current;
    setPending(true);
    setRequestError('');
    setChecked(null);
    setSaved(false);
    setSaveError('');
    try {
      const quote = await fetchLiveQuote(invoice, controller.signal);
      if (!mounted.current || controller.signal.aborted || id !== requestNumber.current) return;
      setAge(getQuoteAgeMs(quote));
      setChecked({ quote, floor: currentFloor });
    } catch (error) {
      if (!mounted.current || controller.signal.aborted || id !== requestNumber.current) return;
      setRequestError(error instanceof Error ? error.message : 'We couldn’t get a rate right now. Please try again.');
    } finally {
      if (mounted.current && id === requestNumber.current) {
        setPending(false);
        requestController.current = null;
      }
    }
  }

  function saveCurrentCheck() {
    if (!checked || saved) return;
    if (getQuoteAgeMs(checked.quote) >= FRESH_FOR_MS) {
      setAge(getQuoteAgeMs(checked.quote));
      setSaveError('This rate check is over a minute old. Refresh the rate before saving.');
      return;
    }
    if (!saveCheck(makeCheck(checked.quote, checked.floor))) {
      setSaveError('This browser couldn’t save your check. Allow local storage and try again.');
      return;
    }
    setSaved(true);
    setSaveError('');
    onSaved();
  }

  function continueToPayment() {
    if (!checked) return;
    try {
      localStorage.setItem('supplynaira.pay-draft.v1', JSON.stringify({ invoice: String(checked.quote.buyAmountCNGN), floor: String(checked.floor) }));
    } catch { /* Navigation still works; the pay page starts blank. */ }
    onNavigate('/pay');
  }

  function changeDirection(next: Direction) {
    if (next === direction) return;
    setDirection(next);
    setEstimateAmount(next === 'sell' ? '250' : '400000');
  }

  return <div className="sp-calculator-page">
    <header className="sp-page-heading">
      <div>
      <p className="sp-eyebrow">THE MONEY MATHS</p>
      <h1>Big plans. Clear numbers.</h1>
      <p>Check a supplier invoice against your minimum rate, or explore a USD and naira estimate.</p>
      </div>
    </header>

    <div className="sp-tabs sp-calculator-tabs" role="tablist" aria-label="Calculator type">
      <button id="invoice-tab" role="tab" aria-selected={mode === 'invoice'} aria-controls="invoice-panel" tabIndex={mode === 'invoice' ? 0 : -1} onClick={() => selectMode('invoice')} onKeyDown={event => { if (['ArrowRight', 'ArrowLeft', 'End'].includes(event.key)) { event.preventDefault(); selectMode('estimate'); document.getElementById('estimate-tab')?.focus(); } }}><ReceiptText size={17}/>Supplier invoice</button>
      <button id="estimate-tab" role="tab" aria-selected={mode === 'estimate'} aria-controls="estimate-panel" tabIndex={mode === 'estimate' ? 0 : -1} onClick={() => selectMode('estimate')} onKeyDown={event => { if (['ArrowRight', 'ArrowLeft', 'Home'].includes(event.key)) { event.preventDefault(); selectMode('invoice'); document.getElementById('invoice-tab')?.focus(); } }}><ArrowDownUp size={17}/>USD <ArrowLeftRight size={13} aria-hidden="true"/> naira estimate</button>
    </div>

    {mode === 'invoice' ? <section id="invoice-panel" role="tabpanel" aria-labelledby="invoice-tab" className="sp-page-grid">
      <form className="sp-panel" onSubmit={checkRate} noValidate aria-busy={pending}>
        <div className="sp-card-title"><span className="sp-pill">Supplier invoice</span><h2>What’s on the invoice?</h2><p>Start with the amount your supplier should receive.</p></div>
        {validationError && <p className="sp-error" role="alert">{validationError}</p>}
        <div className="sp-presets" aria-label="Example invoice amounts">
          {[['Try a small order', '7207.83'], ['Restock my shop', '250000'], ['Pay my supplier', '100000']].map(([label, value]) => <button type="button" key={label} aria-pressed={invoice === value} onClick={() => updateInvoice(value)}>{label}</button>)}
        </div>
        <div className="sp-field">
          <label htmlFor="supplier-invoice">Invoice amount</label>
          <div className="sp-input-wrap"><input id="supplier-invoice" name="invoice" type="text" inputMode="decimal" autoComplete="off" value={formatGroupedInput(invoice)} onChange={event => updateInvoice(event.target.value)} aria-invalid={!!invoiceError} aria-describedby={invoiceError ? 'invoice-error invoice-help' : 'invoice-help'}/><span className="sp-input-suffix">cNGN</span></div>
          <p className="sp-helper" id="invoice-help">cNGN is a naira stablecoin on Celo. This check is for a token conversion, not a bank payout.</p>
          {invoiceError && <p className="sp-error" id="invoice-error">{invoiceError}</p>}
        </div>
        <div className="sp-field">
          <label htmlFor="minimum-rate">Your minimum rate</label>
          <div className="sp-input-wrap"><input id="minimum-rate" name="floor" type="text" inputMode="decimal" autoComplete="off" value={formatGroupedInput(floor)} onChange={event => updateFloor(event.target.value)} aria-invalid={!!floorError} aria-describedby={floorError ? 'floor-error floor-help' : 'floor-help'}/><span className="sp-input-suffix">cNGN / USDT</span></div>
          <p className="sp-helper" id="floor-help">The least cNGN you want for 1 USDT. We’ll compare the quote with this rate.</p>
          {floorError && <p className="sp-error" id="floor-error">{floorError}</p>}
        </div>
        {requestError && <div className="sp-error" role="alert"><p>{requestError}</p><p>Your invoice details are still here. Try the rate check again.</p></div>}
        <div className="sp-form-actions"><button type="submit" className="sp-button" disabled={pending}>{pending ? <><LogoSpinner size={18}/>Checking your rate…</> : requestError ? <><RefreshCw size={17}/>Try again</> : 'Check my rate'}</button></div>
        <p className="sp-helper sp-helper-icon"><ShieldCheck size={16}/><span>No wallet connection. No payment is sent.</span></p>
      </form>

      <div className={`sp-result ${checked ? decision === 'meets-floor' ? 'sp-result-success' : 'sp-result-hold' : 'sp-empty-result'}`}>
        {pending ? <><LogoSpinner size={46}/><p className="sp-eyebrow">CHECKING THE NUMBERS</p><h2 role="status">Finding your current rate.</h2><p>We’re asking for the USDT needed to cover your cNGN invoice.</p><div className="sp-inline-note"><Info size={17}/><span>The result is a rate check. No funds will move.</span></div></> : checked ? <>
          <div className="sp-result-heading"><span className="sp-pill">{stale ? 'Refresh needed' : 'Current rate check'}</span><span className="sp-result-icon">{decision === 'meets-floor' ? <CheckCircle2 size={27}/> : <Info size={27}/>}</span></div>
          <h2 role="status">{decision === 'meets-floor' ? 'Your rate checks out' : 'Not at this rate'}</h2>
          <p>{decision === 'meets-floor' ? 'This quote meets your minimum rate.' : 'This quote falls below your minimum rate. You can refresh or adjust your plan.'}</p>
          <div className="sp-result-amount"><span>Quoted USDT needed</span><strong>{formatAmount(checked.quote.takerPaysUSDT, 6)} <span className="sp-result-unit">USDT</span></strong></div>
          <dl className="sp-stat-list">
            <div><dt>Exact invoice output</dt><dd>{formatAmount(checked.quote.buyAmountCNGN)} cNGN</dd></div>
            <div><dt>Quoted fee</dt><dd>{checked.quote.feeUSDT === null ? 'Not provided' : `${formatAmount(checked.quote.feeUSDT, 6)} USDT`}</dd></div>
            <div><dt>Effective rate</dt><dd>{formatAmount(checked.quote.effectiveRate, comparisonPrecision)} cNGN / USDT</dd></div>
            <div><dt>Your minimum</dt><dd>{formatAmount(checked.floor)} cNGN / USDT</dd></div>
            <div><dt>Difference</dt><dd>{difference > 0 ? '+' : ''}{formatAmount(difference, comparisonPrecision)} cNGN / USDT <small>({difference > 0 ? '+' : ''}{formatAmount((difference / checked.floor) * 100, comparisonPrecision === 2 ? 2 : 12)}%)</small></dd></div>
          </dl>
          <div className="sp-result-meta"><Clock3 size={15}/><span>Checked {formatTime(checked.quote.quotedAt)}<br/>{stale ? 'Over a minute old. Refresh before saving.' : 'Rates can change. Refresh after 60 seconds.'}</span></div>
          <div className="sp-inline-note"><Info size={17}/><span>A check, not a reserved rate or payment confirmation.</span></div>
          {saved ? <div className="sp-saving-note" role="status"><Check size={18}/><span>Saved in this browser.</span></div> : null}
          {saveError && <p className="sp-error" role="alert">{saveError}</p>}
          <div className="sp-result-actions">
            <button type="button" className="sp-button" onClick={saveCurrentCheck} disabled={stale || saved}>{saved ? 'Check saved' : 'Save this check'}</button>
            {decision === 'meets-floor' && !stale && <button type="button" className="sp-button" onClick={continueToPayment}>Continue to payment</button>}
            <button type="button" className="sp-button-secondary" onClick={() => void checkRate()}><RefreshCw size={16}/>Refresh rate</button>
          </div>
          {saved && <button type="button" className="sp-button-secondary" onClick={() => onNavigate('/saved-checks')}>View saved checks</button>}
          <p className="sp-helper">Saved checks stay on this device. They are not transaction receipts.</p>
        </> : <>
          <div className="sp-result-icon"><Wallet size={28}/></div><p className="sp-eyebrow">YOUR NEXT MOVE, IN NUMBERS</p><h2>Know the rate.<br/>Keep the choice.</h2><p>Enter your invoice and minimum rate. We’ll show the quoted USDT cost and whether the numbers work for you.</p>
          <dl className="sp-stat-list"><div><dt>You provide</dt><dd>An invoice and a minimum rate</dd></div><div><dt>You get</dt><dd>A clear rate comparison</dd></div><div><dt>You decide</dt><dd>Save the check or try again</dd></div></dl>
          <div className="sp-inline-note"><Info size={17}/><span>USDT to cNGN on Celo. No bank transfer or payment execution.</span></div>
        </>}
      </div>
    </section> : <section id="estimate-panel" role="tabpanel" aria-labelledby="estimate-tab" className="sp-page-grid">
      <div className="sp-panel">
        <div className="sp-card-title"><span className="sp-pill">Illustrative estimate</span><h2>USD to naira. And back.</h2><p>Explore the numbers with example rates and fees.</p></div>
        <div className="sp-tabs sp-estimate-direction" role="group" aria-label="Estimate direction"><button type="button" aria-pressed={direction === 'sell'} onClick={() => changeDirection('sell')}>USD to naira</button><button type="button" aria-pressed={direction === 'buy'} onClick={() => changeDirection('buy')}>Naira to USD</button></div>
        <div className="sp-field"><label htmlFor="estimate-asset">USD asset</label><div className="sp-input-wrap"><select id="estimate-asset" value={asset} onChange={event => setAsset(event.target.value as Asset)}><option value="USDC">USDC</option><option value="USDT">USDT</option></select></div><p className="sp-helper">USDC and USDT track the US dollar. They are digital assets, not bank dollars.</p></div>
        <div className="sp-field"><label htmlFor="estimate-amount">Amount you send</label><div className="sp-input-wrap"><input id="estimate-amount" type="text" inputMode="decimal" autoComplete="off" value={formatGroupedInput(estimateAmount)} onChange={event => setEstimateAmount(stripGrouping(event.target.value))} aria-invalid={!!estimateError} aria-describedby={estimateError ? 'estimate-error' : 'estimate-help'}/><span className="sp-input-suffix">{direction === 'sell' ? asset : 'NGN'}</span></div>{estimateError ? <p className="sp-error" id="estimate-error" role="status">{estimateError}</p> : <p className="sp-helper" id="estimate-help">Change the amount to update your estimate.</p>}</div>
        <div className="sp-inline-note"><Info size={18}/><p>This calculator uses fixed example rates and a 0.5% example fee. It does not fetch a live quote or move money.</p></div>
      </div>
      <div className="sp-result">
        <span className="sp-pill">Example only</span><h2>A little more clarity.</h2><p>Here’s how that conversion could look.</p>
        <div className="sp-result-amount"><span>Estimated amount you receive</span><strong className="sp-estimate-amount" aria-live="polite">{estimate ? `${direction === 'sell' ? '₦' : ''}${formatAmount(estimate.output)}` : '0.00'} <span className="sp-result-unit">{direction === 'sell' ? 'NGN' : asset}</span></strong></div>
        <dl className="sp-stat-list"><div><dt>You send</dt><dd>{estimate ? `${formatAmount(estimate.input)} ${direction === 'sell' ? asset : 'NGN'}` : 'Enter a valid amount'}</dd></div><div><dt>Example exchange rate</dt><dd>₦{formatAmount(asset === 'USDC' ? 1612.5 : 1610.5)} / {asset}</dd></div><div><dt>Example fee (0.5%)</dt><dd>{estimate ? `${formatAmount(estimate.fee)} ${direction === 'sell' ? asset : 'NGN'}` : '0.00'}</dd></div></dl>
        <div className="sp-inline-note"><ShieldCheck size={18}/><span>No funds have moved. This estimate is not an offer or a guaranteed rate.</span></div>
        <button type="button" className="sp-button-secondary" onClick={() => selectMode('invoice')}>Check a supplier invoice instead</button>
      </div>
    </section>}
  </div>;
}
