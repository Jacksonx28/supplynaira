import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, CheckCircle2, ChevronDown, Copy, Info, ShieldCheck, X } from 'lucide-react';
import { assessQuote, fetchLiveQuote, getQuoteAgeMs, parseFloor, parseInvoice, type LiveQuote } from './liveQuote';
import {
  AGENT_WALLET, confirmationCode, decodeCounterOffer, decodeSharePayload, encodeCounterOffer, encodeSharePayload,
  formatGroupedInput, isValidWalletAddress, loadInstructions, makeInstructionId, saveInstruction, stripGrouping,
  updateInstructionStatus, usdtForRate,
  type CounterOffer, type PaymentInstruction,
} from './payment';
import LogoSpinner from './LogoSpinner';

type Props = { onNavigate: (path: string) => void };
type CheckedRate = { quote: LiveQuote; floor: number };
type GateState = 'idle' | 'checking' | 'ready' | 'blocked' | 'error';

const FRESH_FOR_MS = 60_000;
const formatAmount = (amount: number, maximumFractionDigits = 2) => amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits });
const formatTime = (value: string) => new Intl.DateTimeFormat('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));

const ORDER_STATUS_LABELS: Record<PaymentInstruction['status'], string> = {
  'awaiting-agreement': 'Awaiting agreement',
  'agreed': 'Agreed, ready to fund',
  'funded': 'Funded',
  'cancelled': 'Cancelled',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function StatRows({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="sp-stat-list">{rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>;
}

const LINK_TTL_MS = 24 * 60 * 60 * 1000;

function formatExpiry(createdAt: string): string {
  const expires = new Date(new Date(createdAt).getTime() + LINK_TTL_MS);
  return expires.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function onCopy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); setFailed(false); }
    catch { setCopied(false); setFailed(true); }
  }
  return <span className="sp-copy-wrap">
    <button type="button" className="sp-button-secondary" onClick={onCopy}>{copied ? <Check size={16}/> : <Copy size={16}/>} {copied ? 'Copied' : label}</button>
    {failed && <span className="sp-error" role="alert">Copy is not available here. Select the text and copy it manually.</span>}
  </span>;
}

function ShareLinkBox({ url }: { url: string }) {
  return <div className="sp-share-row">
    <div className="sp-input-wrap sp-input-text"><input type="text" readOnly value={url} aria-label="Share link" onFocus={event => event.target.select()}/></div>
    <CopyButton text={url} label="Copy link"/>
  </div>;
}

function StepIndicator({ step }: { step: number }) {
  const labels = ['Check', 'Details', 'Agreement', 'Funding'];
  return <ol className="sp-pay-steps" aria-label="Payment progress">{labels.map((label, index) => {
    const number = index + 1;
    const state = number < step ? 'is-done' : number === step ? 'is-current' : '';
    return <li key={label} className={state} aria-current={number === step ? 'step' : undefined}><span className="sp-pay-step-num">{number < step ? <Check size={13}/> : number}</span>{label}</li>;
  })}</ol>;
}

function CounterPanel({ invoiceCNGN, baseRate, baseCost, actionLabel, disabled, disabledNote, onPropose }: {
  invoiceCNGN: number; baseRate: number; baseCost: number; actionLabel: string;
  disabled?: boolean; disabledNote?: string; onPropose: (rate: number) => void;
}) {
  const min = Math.floor(baseRate * 0.9 * 100) / 100;
  const max = Math.ceil(baseRate * 1.1 * 100) / 100;
  const [rateText, setRateText] = useState(() => String(Math.round(baseRate * 1.01 * 100) / 100));
  const rate = Number(rateText);
  const validRate = Number.isFinite(rate) && rate > 0;
  const sliderValue = validRate ? Math.min(max, Math.max(min, rate)) : min;
  const cost = validRate ? usdtForRate(invoiceCNGN, rate) : 0;
  const difference = cost - baseCost;
  return <div className="sp-offer-panel">
    <h3>Propose a different rate</h3>
    <p className="sp-helper">The naira amount stays the same. The rate only changes what the importer pays in USDT, and the lowest rate the agent will accept.</p>
    <div className="sp-slider-row">
      <input type="range" min={min} max={max} step={0.01} value={sliderValue} aria-label="Proposed rate in cNGN per USDT"
        onChange={event => setRateText(String(Number(event.target.value)))}/>
      <div className="sp-input-wrap sp-slider-rate"><input type="text" inputMode="decimal" value={formatGroupedInput(rateText)} aria-label="Proposed rate, type a number"
        onChange={event => setRateText(stripGrouping(event.target.value))}/><span className="sp-input-suffix">cNGN / USDT</span></div>
    </div>
    <StatRows rows={[
      ['Invoice (does not change)', `₦${formatAmount(invoiceCNGN)} cNGN`],
      ['At the checked rate', `${formatAmount(baseCost, 6)} USDT`],
      ['At your proposed rate', validRate ? `${formatAmount(cost, 6)} USDT` : 'Enter a rate'],
      ['Difference for the importer', validRate ? `${difference > 0 ? '+' : ''}${formatAmount(difference, 6)} USDT` : ''],
    ]}/>
    {disabled && disabledNote && <p className="sp-helper">{disabledNote}</p>}
    <div className="sp-pay-actions"><button type="button" className="sp-button" disabled={disabled || !validRate} onClick={() => onPropose(Math.round(rate * 100) / 100)}>{actionLabel}</button></div>
  </div>;
}

export default function PaymentPage({ onNavigate }: Props) {
  const [step, setStep] = useState(1);
  const [invoice, setInvoice] = useState('');
  const [floor, setFloor] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [checked, setChecked] = useState<CheckedRate | null>(null);
  const [age, setAge] = useState(0);
  const [validationError, setValidationError] = useState('');
  const requestNumber = useRef(0);
  const requestController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [resumable, setResumable] = useState<PaymentInstruction | null>(null);
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null);
  const [offer, setOffer] = useState<CounterOffer | null>(null);
  const [showCounter, setShowCounter] = useState(false);
  const [counterLink, setCounterLink] = useState('');
  const [acceptedCode, setAcceptedCode] = useState('');
  const [importerName, setImporterName] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierWallet, setSupplierWallet] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [instruction, setInstruction] = useState<PaymentInstruction | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [walletInput, setWalletInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [inlineOpen, setInlineOpen] = useState(false);
  const [inlineWallet, setInlineWallet] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [gateState, setGateState] = useState<GateState>('idle');
  const [freshQuote, setFreshQuote] = useState<LiveQuote | null>(null);
  const [gateError, setGateError] = useState('');
  const [gateNonce, setGateNonce] = useState(0);
  const [fundedOpen, setFundedOpen] = useState(false);
  const fundedDialog = useRef<HTMLDialogElement>(null);
  const [orders, setOrders] = useState<PaymentInstruction[]>(() => loadInstructions());
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; requestNumber.current += 1; requestController.current?.abort(); };
  }, []);

  useEffect(() => {
    try {
      const draft: unknown = JSON.parse(localStorage.getItem('supplynaira.pay-draft.v1') ?? 'null');
      if (isRecord(draft) && typeof draft.invoice === 'string' && typeof draft.floor === 'string') {
        setInvoice(draft.invoice);
        setFloor(draft.floor);
      }
    } catch { /* No draft. Start blank. */ }
    const waiting = loadInstructions().find(item => item.status === 'awaiting-agreement' || item.status === 'agreed');
    if (waiting) setResumable(waiting);
    const offerParam = new URLSearchParams(window.location.search).get('offer');
    if (offerParam) {
      const decoded = decodeCounterOffer(offerParam);
      if (decoded && decoded.proposer === 'supplier') setOffer(decoded);
    }
  }, []);

  useEffect(() => {
    if (!checked) return;
    setAge(getQuoteAgeMs(checked.quote));
    const timer = setInterval(() => setAge(getQuoteAgeMs(checked.quote)), 1000);
    return () => clearInterval(timer);
  }, [checked]);

  useEffect(() => {
    if (step !== 4 || !instruction || instruction.status === 'funded') return;
    const controller = new AbortController();
    setGateState('checking');
    setFreshQuote(null);
    setGateError('');
    fetchLiveQuote(String(instruction.invoiceCNGN), controller.signal)
      .then(quote => {
        if (controller.signal.aborted) return;
        setFreshQuote(quote);
        setGateState(quote.effectiveRate >= instruction.floor ? 'ready' : 'blocked');
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setGateState('error');
        setGateError(error instanceof Error ? error.message : 'We could not check the rate. Please try again.');
      });
    return () => controller.abort();
  }, [step, gateNonce, instruction]);

  useEffect(() => { if (fundedOpen) fundedDialog.current?.showModal(); }, [fundedOpen]);

  useEffect(() => { setOrders(loadInstructions()); }, [instruction, step]);

  const parsedInvoice = parseInvoice(invoice);
  const parsedFloor = parseFloor(floor);
  const invoiceError = !parsedInvoice && (attempted || invoice !== '') ? 'Enter a cNGN amount above 0 and up to 100,000,000, with at most 2 decimal places.' : '';
  const floorError = parsedFloor === null && (attempted || floor !== '') ? 'Enter a minimum rate above 0 and up to 1,000,000, with at most 2 decimal places.' : '';
  const stale = !!checked && age >= FRESH_FOR_MS;
  const decision = checked ? assessQuote(checked.quote, checked.floor) : null;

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
    setValidationError('');
  }

  function updateInvoice(value: string) { clearCheck(); setInvoice(stripGrouping(value)); }
  function updateFloor(value: string) { clearCheck(); setFloor(stripGrouping(value)); }

  async function checkRate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setAttempted(true);
    const currentInvoice = parseInvoice(invoice);
    const currentFloor = parseFloor(floor);
    if (!currentInvoice || currentFloor === null) {
      setValidationError(!currentInvoice ? 'Check the invoice amount before requesting a rate.' : 'Check your minimum rate before requesting a quote.');
      document.getElementById(!currentInvoice ? 'pay-invoice' : 'pay-floor')?.focus();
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
    try {
      const quote = await fetchLiveQuote(invoice, controller.signal);
      if (!mounted.current || controller.signal.aborted || id !== requestNumber.current) return;
      setAge(getQuoteAgeMs(quote));
      setChecked({ quote, floor: currentFloor });
    } catch (error) {
      if (!mounted.current || controller.signal.aborted || id !== requestNumber.current) return;
      setRequestError(error instanceof Error ? error.message : 'We could not get a rate right now. Please try again.');
    } finally {
      if (mounted.current && id === requestNumber.current) {
        setPending(false);
        requestController.current = null;
      }
    }
  }

  function advanceToStep4() {
    setGateNonce(nonce => nonce + 1);
    setStep(4);
  }

  function cancelOrder(id: string) {
    updateInstructionStatus(id, 'cancelled');
    setCancelConfirmId(null);
    const remaining = loadInstructions();
    setOrders(remaining);
    setResumable(remaining.find(item => item.status === 'awaiting-agreement' || item.status === 'agreed') ?? null);
  }

  function resumePayment() {
    if (!resumable) return;
    setInstruction(resumable);
    setInvoice(String(resumable.invoiceCNGN));
    setFloor(String(resumable.floor));
    setChecked({ quote: resumable.quote, floor: resumable.floor });
    setImporterName(resumable.importerName);
    setSupplierName(resumable.supplierName);
    setSupplierWallet(resumable.supplierWallet);
    setInvoiceRef(resumable.invoiceRef);
    setWalletInput(resumable.supplierWallet);
    setInlineWallet(resumable.supplierWallet);
    setResumable(null);
    if (resumable.status === 'agreed') advanceToStep4(); else setStep(3);
  }

  function submitDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checked) return;
    const name = importerName.trim();
    const wallet = supplierWallet.trim();
    if (!name) { setDetailsError('Add your name, so your supplier knows who the payment is from.'); return; }
    if (wallet && !isValidWalletAddress(wallet)) { setDetailsError('That supplier wallet does not look right. Check it character by character, or leave it blank for your supplier to add.'); return; }
    const instr: PaymentInstruction = {
      id: makeInstructionId(), createdAt: new Date().toISOString(), importerName: name,
      supplierName: supplierName.trim(), supplierWallet: wallet, invoiceRef: invoiceRef.trim(),
      invoiceCNGN: checked.quote.buyAmountCNGN, floor: checked.floor, quote: checked.quote, status: 'awaiting-agreement',
    };
    if (!saveInstruction(instr)) { setDetailsError('This browser could not save the payment. Allow local storage and try again.'); return; }
    setDetailsError('');
    setInstruction(instr);
    setWalletInput(wallet);
    setInlineWallet(wallet);
    setCodeInput('');
    setCodeError('');
    setStep(3);
  }

  function unlock(wallet: string, code: string) {
    if (!instruction) return;
    const trimmedWallet = wallet.trim();
    if (!isValidWalletAddress(trimmedWallet)) { setCodeError('Add the supplier wallet your supplier confirmed. It should start with 0x and be 42 characters.'); return; }
    const candidate = { ...instruction, supplierWallet: trimmedWallet };
    if (code.trim().toUpperCase() !== confirmationCode(candidate)) {
      setCodeError('That code does not match this payment and wallet. Check both with your supplier and try again.');
      return;
    }
    const agreed = { ...candidate, status: 'agreed' as const };
    saveInstruction(agreed);
    setInstruction(agreed);
    setCodeError('');
    advanceToStep4();
  }

  function inlineAgree() {
    if (!instruction) return;
    const wallet = inlineWallet.trim();
    if (!isValidWalletAddress(wallet)) { setInlineError('Add a valid wallet first. It should start with 0x and be 42 characters.'); return; }
    setInlineError('');
    setWalletInput(wallet);
    const code = confirmationCode({ ...instruction, supplierWallet: wallet });
    setCodeInput(code);
    unlock(wallet, code);
  }

  function acceptOffer() {
    if (!offer) return;
    const existing = loadInstructions().find(item => item.id === offer.instructionId);
    const accepted: PaymentInstruction = existing
      ? { ...existing, floor: offer.proposedRate, supplierWallet: offer.supplierWallet || existing.supplierWallet, status: 'agreed' }
      : {
          id: offer.instructionId, createdAt: new Date().toISOString(), importerName: offer.importerName,
          supplierName: offer.supplierName, supplierWallet: offer.supplierWallet, invoiceRef: '',
          invoiceCNGN: offer.invoiceCNGN, floor: offer.proposedRate, quote: offer.quote, status: 'agreed',
        };
    saveInstruction(accepted);
    setInstruction(accepted);
    setAcceptedCode(confirmationCode(accepted));
    setInvoice(String(offer.invoiceCNGN));
    setFloor(String(offer.proposedRate));
    setChecked({ quote: offer.quote, floor: offer.proposedRate });
    setOffer(null);
    setShowCounter(false);
    setCounterLink('');
    advanceToStep4();
  }

  function counterBack(rate: number) {
    if (!offer) return;
    const counter: CounterOffer = {
      instructionId: offer.instructionId, proposer: 'importer', proposedRate: rate, invoiceCNGN: offer.invoiceCNGN,
      floor: offer.floor, supplierWallet: offer.supplierWallet, importerName: offer.importerName,
      supplierName: offer.supplierName, quote: offer.quote,
    };
    setCounterLink(`${window.location.origin}/agree?offer=${encodeCounterOffer(counter)}`);
  }

  function markFunded() {
    if (!instruction) return;
    updateInstructionStatus(instruction.id, 'funded');
    setInstruction({ ...instruction, status: 'funded' });
    setFundedOpen(true);
  }

  function startNewOrder() {
    abortPending();
    setStep(1);
    setInvoice('');
    setFloor('');
    setAttempted(false);
    setRequestError('');
    setChecked(null);
    setAge(0);
    setValidationError('');
    setResumable(null);
    setOffer(null);
    setShowCounter(false);
    setCounterLink('');
    setAcceptedCode('');
    setImporterName('');
    setSupplierName('');
    setSupplierWallet('');
    setInvoiceRef('');
    setDetailsError('');
    setInstruction(null);
    setCodeInput('');
    setWalletInput('');
    setCodeError('');
    setInlineOpen(false);
    setInlineWallet('');
    setInlineError('');
    setGateState('idle');
    setFreshQuote(null);
    setGateError('');
    setGateNonce(0);
    setFundedOpen(false);
    setOrders(loadInstructions());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const shareUrl = instruction ? `${window.location.origin}/agree?d=${encodeSharePayload(instruction)}` : '';

  const visibleOrders = orders.filter(order => order.status !== 'cancelled');
  const totalInvoices = visibleOrders.reduce((sum, order) => sum + order.invoiceCNGN, 0);
  const agreedTotal = visibleOrders.filter(order => order.status === 'agreed').reduce((sum, order) => sum + order.quote.takerPaysUSDT, 0);
  const fundedTotal = visibleOrders.filter(order => order.status === 'funded').reduce((sum, order) => sum + order.quote.takerPaysUSDT, 0);
  const totalRows: Array<[string, ReactNode]> = [['Total invoices', `₦${formatAmount(totalInvoices)} cNGN`]];
  if (agreedTotal > 0) totalRows.push(['Agreed, ready to fund', `${formatAmount(agreedTotal, 6)} USDT`]);
  if (fundedTotal > 0) totalRows.push(['Funded', `${formatAmount(fundedTotal, 6)} USDT`]);
  const newestOrderId = visibleOrders[0]?.id;
  function isOrderExpanded(order: PaymentInstruction): boolean {
    const chosen = expandedOrders[order.id];
    if (chosen !== undefined) return chosen;
    return order.status === 'agreed' || order.id === newestOrderId;
  }

  return <div className="sp-pay-page">
    <header className="sp-page-heading">
      <div>
      <p className="sp-eyebrow">PAY A SUPPLIER</p>
      <h1>Agree the rate. Then send.</h1>
      <p>Check the numbers, share them with your supplier, and only send after you both agree. No agreement means there is no way to send.</p>
      </div>
    </header>

    {offer ? <section className="sp-panel sp-offer-panel" aria-labelledby="offer-heading">
      <span className="sp-pill">Counter-offer from your supplier</span>
      <h2 id="offer-heading">Your supplier countered at ₦{formatAmount(offer.proposedRate)}.</h2>
      <p>They are happy to be paid if the conversion happens at ₦{formatAmount(offer.proposedRate)} per USDT or better for them. If you accept, your floor becomes ₦{formatAmount(offer.proposedRate)}. The agent only pays at or above your floor, so agreeing a higher rate may mean waiting for the market to reach it.</p>
      <StatRows rows={[
        ['Invoice (does not change)', `₦${formatAmount(offer.invoiceCNGN)} cNGN`],
        ['Checked rate', `${formatAmount(offer.quote.effectiveRate)} cNGN / USDT`],
        ['Your cost at the checked rate', `${formatAmount(offer.quote.takerPaysUSDT, 6)} USDT`],
        ['Counter rate', `${formatAmount(offer.proposedRate)} cNGN / USDT`],
        ['Your cost at the counter rate', `${formatAmount(usdtForRate(offer.invoiceCNGN, offer.proposedRate), 6)} USDT`],
        ['Supplier wallet', offer.supplierWallet || 'Not added yet'],
      ]}/>
      <div className="sp-pay-actions">
        <button type="button" className="sp-button" onClick={acceptOffer}>Accept ₦{formatAmount(offer.proposedRate)}</button>
        <button type="button" className="sp-button-secondary" onClick={() => setShowCounter(counter => !counter)}>Counter back</button>
        <button type="button" className="sp-button-secondary" onClick={() => setOffer(null)}>Not now</button>
      </div>
      {showCounter && <CounterPanel invoiceCNGN={offer.invoiceCNGN} baseRate={offer.quote.effectiveRate} baseCost={offer.quote.takerPaysUSDT}
        actionLabel="Send this counter-offer" onPropose={counterBack}/>}
      {counterLink && <><p className="sp-helper">Send this link to your supplier. They can accept it, or counter again.</p><ShareLinkBox url={counterLink}/></>}
    </section> : <>
      <StepIndicator step={step}/>

      {step === 1 && <>
        {resumable && <div className="sp-resume-banner" role="status"><span className="sp-resume-icon"><Info size={18}/></span><div className="sp-resume-copy"><strong>You have a payment waiting.</strong><span>₦{formatAmount(resumable.invoiceCNGN)} cNGN for {resumable.supplierName || 'your supplier'}, {resumable.status === 'agreed' ? 'already agreed' : 'waiting for agreement'}.</span></div><div className="sp-resume-actions">{cancelConfirmId === resumable.id ? <><span className="sp-resume-confirm-label">Cancel this order?</span><button type="button" className="sp-button sp-button-danger" onClick={() => cancelOrder(resumable.id)}>Yes, cancel it</button><button type="button" className="sp-button-secondary" onClick={() => setCancelConfirmId(null)}>Keep it</button></> : <><button type="button" className="sp-button" onClick={resumePayment}>Resume it</button><button type="button" className="sp-button-secondary" onClick={() => setCancelConfirmId(resumable.id)}>Cancel order</button></>}</div></div>}
        <section className="sp-page-grid">
          <form className="sp-panel" onSubmit={checkRate} noValidate aria-busy={pending}>
            <div className="sp-card-title"><span className="sp-pill">Step 1 of 4</span><h2>Check the rate first.</h2><p>The same live check as the calculator. Nothing is sent at this step.</p></div>
            {validationError && <p className="sp-error" role="alert">{validationError}</p>}
            <div className="sp-field">
              <label htmlFor="pay-invoice">Invoice amount</label>
              <div className="sp-input-wrap"><input id="pay-invoice" name="invoice" type="text" inputMode="decimal" autoComplete="off" value={formatGroupedInput(invoice)} onChange={event => updateInvoice(event.target.value)} aria-invalid={!!invoiceError} aria-describedby={invoiceError ? 'pay-invoice-error pay-invoice-help' : 'pay-invoice-help'}/><span className="sp-input-suffix">cNGN</span></div>
              {parsedInvoice && <p className="sp-helper" aria-live="polite">That’s ₦{parsedInvoice.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} cNGN</p>}
              <p className="sp-helper" id="pay-invoice-help">The exact amount your supplier should receive, in cNGN on Celo.</p>
              {invoiceError && <p className="sp-error" id="pay-invoice-error">{invoiceError}</p>}
            </div>
            <div className="sp-field">
              <label htmlFor="pay-floor">Your minimum rate</label>
              <div className="sp-input-wrap"><input id="pay-floor" name="floor" type="text" inputMode="decimal" autoComplete="off" value={formatGroupedInput(floor)} onChange={event => updateFloor(event.target.value)} aria-invalid={!!floorError} aria-describedby={floorError ? 'pay-floor-error pay-floor-help' : 'pay-floor-help'}/><span className="sp-input-suffix">cNGN / USDT</span></div>
              <p className="sp-helper" id="pay-floor-help">The least cNGN you want for 1 USDT. The agent will not pay below this rate.</p>
              {floorError && <p className="sp-error" id="pay-floor-error">{floorError}</p>}
            </div>
            {requestError && <div className="sp-error" role="alert"><p>{requestError}</p><p>Your invoice details are still here. Try the rate check again.</p></div>}
            <div className="sp-form-actions"><button type="submit" className="sp-button" disabled={pending}>{pending ? <><LogoSpinner size={18}/>Checking your rate…</> : 'Check my rate'}</button></div>
            <p className="sp-helper sp-helper-icon"><ShieldCheck size={16}/><span>No wallet connection. No payment is sent.</span></p>
          </form>

          <div className={`sp-result ${checked ? decision === 'meets-floor' ? 'sp-result-success' : 'sp-result-hold' : 'sp-empty-result'}`}>
            {pending ? <><LogoSpinner size={46}/><p className="sp-eyebrow">CHECKING THE NUMBERS</p><h2 role="status">Finding your current rate.</h2><p>We are asking for the USDT needed to cover your cNGN invoice.</p><div className="sp-inline-note"><Info size={17}/><span>The result is a rate check. No funds will move.</span></div></> : checked ? <>
              <div className="sp-result-heading"><span className="sp-pill">{stale ? 'Refresh needed' : 'Current rate check'}</span></div>
              <h2 role="status">{decision === 'meets-floor' ? 'Your rate checks out' : 'Not at this rate'}</h2>
              <p>{decision === 'meets-floor' ? 'This quote meets your minimum rate. You can build the payment on these numbers.' : 'This quote falls below your minimum rate. The agent would refuse this payment, so it cannot proceed. Lower your floor, or wait and check again.'}</p>
              <div className="sp-result-amount"><span>Quoted USDT needed</span><strong>{formatAmount(checked.quote.takerPaysUSDT, 6)} <span className="sp-result-unit">USDT</span></strong></div>
              <StatRows rows={[
                ['Exact invoice output', `${formatAmount(checked.quote.buyAmountCNGN)} cNGN`],
                ['Quoted fee', checked.quote.feeUSDT === null ? 'Not provided' : `${formatAmount(checked.quote.feeUSDT, 6)} USDT`],
                ['Effective rate', `${formatAmount(checked.quote.effectiveRate)} cNGN / USDT`],
                ['Your minimum', `${formatAmount(checked.floor)} cNGN / USDT`],
              ]}/>
              {stale && <p className="sp-helper">This check is over a minute old. Refresh the rate before you continue.</p>}
              <div className="sp-result-actions">
                {decision === 'meets-floor' && <button type="button" className="sp-button" disabled={stale} onClick={() => setStep(2)}>Continue to payment details</button>}
                <button type="button" className="sp-button-secondary" onClick={() => void checkRate()}>Refresh rate</button>
              </div>
            </> : <>
              <p className="sp-eyebrow">STEP 1 OF 4</p><h2>Start with the numbers.</h2><p>Enter the invoice and your minimum rate. If the live rate meets your floor, you can build a payment both sides agree to.</p>
              <div className="sp-inline-note"><Info size={17}/><span>USDT to cNGN on Celo. A check moves no money.</span></div>
            </>}
          </div>
        </section>
      </>}

      {step === 2 && checked && <form className="sp-panel" onSubmit={submitDetails} noValidate>
        <div className="sp-card-title"><span className="sp-pill">Step 2 of 4</span><h2>Who is this payment for?</h2><p>₦{formatAmount(checked.quote.buyAmountCNGN)} cNGN at a floor of ₦{formatAmount(checked.floor)} per USDT, costing about {formatAmount(checked.quote.takerPaysUSDT, 6)} USDT.</p></div>
        {detailsError && <p className="sp-error" role="alert">{detailsError}</p>}
        <div className="sp-field">
          <label htmlFor="pay-importer-name">Your name</label>
          <div className="sp-input-wrap sp-input-text"><input id="pay-importer-name" type="text" autoComplete="name" value={importerName} onChange={event => setImporterName(event.target.value)}/></div>
          <p className="sp-helper">Your supplier sees this name on the agreement page.</p>
        </div>
        <div className="sp-field">
          <label htmlFor="pay-supplier-name">Supplier name (optional)</label>
          <div className="sp-input-wrap sp-input-text"><input id="pay-supplier-name" type="text" value={supplierName} onChange={event => setSupplierName(event.target.value)}/></div>
        </div>
        <div className="sp-field">
          <label htmlFor="pay-supplier-wallet">Supplier wallet (optional for now)</label>
          <div className="sp-input-wrap sp-input-text"><input id="pay-supplier-wallet" type="text" autoComplete="off" spellCheck={false} value={supplierWallet} onChange={event => setSupplierWallet(event.target.value)} placeholder="0x…"/></div>
          <p className="sp-helper">If you have it. The supplier can add or correct it when they agree, which is safer.</p>
        </div>
        <div className="sp-field">
          <label htmlFor="pay-invoice-ref">Invoice reference (optional)</label>
          <div className="sp-input-wrap sp-input-text"><input id="pay-invoice-ref" type="text" value={invoiceRef} onChange={event => setInvoiceRef(event.target.value)} placeholder="For example INV-1042"/></div>
        </div>
        <div className="sp-pay-actions">
          <button type="button" className="sp-button-secondary" onClick={() => setStep(1)}>Back to the check</button>
          <button type="submit" className="sp-button">Continue to agreement</button>
        </div>
      </form>}

      {step === 3 && instruction && <section className="sp-panel" aria-labelledby="agreement-heading">
        <div className="sp-card-title"><span className="sp-pill">Step 3 of 4</span><h2 id="agreement-heading">Get your supplier’s agreement.</h2><p>Funding stays locked until your supplier agrees and their confirmation code checks out here.</p></div>
        <StatRows rows={[
          ['Supplier receives exactly', `₦${formatAmount(instruction.invoiceCNGN)} cNGN`],
          ['Effective rate at the check', `${formatAmount(instruction.quote.effectiveRate)} cNGN / USDT`],
          ['You pay (quoted)', `${formatAmount(instruction.quote.takerPaysUSDT, 6)} USDT`],
          ['Your floor', `${formatAmount(instruction.floor)} cNGN / USDT`],
          ['Receiving wallet', instruction.supplierWallet || 'Your supplier adds it when they agree'],
          ['Payment reference', instruction.id],
        ]}/>
        <div className="sp-field">
          <label htmlFor="pay-share-link">Send this link to your supplier</label>
          <ShareLinkBox url={shareUrl}/>
          <p className="sp-helper">They see the exact amount and the receiving wallet, and tap agree to get a confirmation code. No agreement means there is no way to send.</p>
          <p className="sp-helper">This link expires on {formatExpiry(instruction.createdAt)}. If it expires, run a fresh check and share the new link.</p>
        </div>
        <form onSubmit={event => { event.preventDefault(); unlock(walletInput, codeInput); }}>
          <div className="sp-field">
            <label htmlFor="pay-wallet-input">Supplier wallet, as confirmed by your supplier</label>
            <div className="sp-input-wrap sp-input-text"><input id="pay-wallet-input" type="text" autoComplete="off" spellCheck={false} value={walletInput} onChange={event => setWalletInput(event.target.value)} placeholder="0x…"/></div>
            <p className="sp-helper">If your supplier corrected their wallet on the agreement page, paste the corrected one here. The code only matches the final wallet.</p>
          </div>
          <div className="sp-field">
            <label htmlFor="pay-code-input">Confirmation code from your supplier</label>
            <div className="sp-input-wrap sp-code-wrap"><input id="pay-code-input" type="text" autoComplete="off" autoCapitalize="characters" maxLength={6} value={codeInput} onChange={event => setCodeInput(event.target.value.toUpperCase())} placeholder="ABC123"/></div>
          </div>
          {codeError && <p className="sp-error" role="alert">{codeError}</p>}
          <div className="sp-pay-actions">
            <button type="button" className="sp-button-secondary" onClick={() => setStep(2)}>Back to details</button>
            <button type="submit" className="sp-button">Unlock funding</button>
          </div>
        </form>
        <div className="sp-field">
          <button type="button" className="sp-button-secondary" aria-expanded={inlineOpen} onClick={() => setInlineOpen(open => !open)}>Supplier is with you?</button>
          {inlineOpen && <div className="sp-offer-panel">
            <h3>Review it together, on this device</h3>
            <p className="sp-helper">You receive exactly ₦{formatAmount(instruction.invoiceCNGN)} cNGN, as long as the live rate is at or above the floor of ₦{formatAmount(instruction.floor)} per USDT when the payment runs.</p>
            <div className="sp-field">
              <label htmlFor="pay-inline-wallet">Your receiving wallet</label>
              <div className="sp-input-wrap sp-input-text"><input id="pay-inline-wallet" type="text" autoComplete="off" spellCheck={false} value={inlineWallet} onChange={event => setInlineWallet(event.target.value)} placeholder="0x…"/></div>
              <p className="sp-helper">Check this is your wallet. The cNGN goes to this address.</p>
            </div>
            {inlineError && <p className="sp-error" role="alert">{inlineError}</p>}
            <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={inlineAgree}>This works for me</button></div>
          </div>}
        </div>
      </section>}

      {step === 4 && instruction && <section className="sp-panel" aria-labelledby="funding-heading">
        <div className="sp-card-title"><span className="sp-pill">Step 4 of 4</span><h2 id="funding-heading">Funding.</h2></div>
        {acceptedCode && instruction.status !== 'funded' && <div className="sp-inline-note"><CheckCircle2 size={17}/><span>Your supplier already agreed to these terms. Their confirmation code is {acceptedCode}.</span></div>}
        {instruction.status === 'funded' ? <>
          <div className="sp-pay-success"><CheckCircle2 size={40}/></div>
          <h2>Sent. The agent takes it from here.</h2>
          <StatRows rows={[
            ['Payment reference', instruction.id],
            ['Supplier receives', `₦${formatAmount(instruction.invoiceCNGN)} cNGN`],
            ['Receiving wallet', instruction.supplierWallet],
            ['Your floor', `${formatAmount(instruction.floor)} cNGN / USDT`],
          ]}/>
          <p className="sp-helper">The agent converts at or above your floor and pays your supplier. The receipt appears on the public board once it settles.</p>
          <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={() => onNavigate('/receipts')}>View public receipts</button><button type="button" className="sp-button-secondary" onClick={startNewOrder}>Start another order</button></div>
        </> : gateState === 'checking' || gateState === 'idle' ? <>
          <LogoSpinner size={52}/>
          <h2 role="status">Checking the live rate one more time.</h2>
          <p className="sp-helper">Funding only unlocks if the fresh rate is still at or above your floor of ₦{formatAmount(instruction.floor)} per USDT.</p>
        </> : gateState === 'error' ? <>
          <p className="sp-error" role="alert">{gateError}</p>
          <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={() => setGateNonce(nonce => nonce + 1)}>Check again</button></div>
        </> : gateState === 'blocked' ? <>
          <span className="sp-pill sp-pill-warning">Funding locked</span>
          <h2>The rate moved below your floor.</h2>
          <p>The fresh rate is {freshQuote ? `₦${formatAmount(freshQuote.effectiveRate)}` : 'lower'} per USDT, under your floor of ₦{formatAmount(instruction.floor)}. Funding stays locked, because the agent would refuse this payment. Wait for the rate to recover, or start a new check with a floor you can accept.</p>
          <div className="sp-pay-actions">
            <button type="button" className="sp-button-secondary" onClick={() => setGateNonce(nonce => nonce + 1)}>Check again</button>
            <button type="button" className="sp-button" onClick={() => setStep(1)}>Back to step 1</button>
          </div>
        </> : freshQuote && <>
          <div className="sp-result">
            <span className="sp-pill sp-pill-success">Agreement recorded</span>
            <h2>Send exactly this amount.</h2>
            <div className="sp-result-amount"><span>You send</span><strong>{formatAmount(freshQuote.takerPaysUSDT, 6)} <span className="sp-result-unit">USDT</span></strong></div>
            <div className="sp-pay-actions"><CopyButton text={freshQuote.takerPaysUSDT.toFixed(6)} label="Copy amount"/></div>
            <div className="sp-wallet-row"><div><span className="sp-helper">Agent wallet, on Celo</span><code>{AGENT_WALLET}</code></div><CopyButton text={AGENT_WALLET}/></div>
            <p className="sp-helper">Keep your payment reference with the transfer: <strong>{instruction.id}</strong></p>
            <ol className="sp-pay-list">
              <li>Send from your own wallet, on the Celo network.</li>
              <li>Keep the transaction hash. It is your proof of funding.</li>
              <li>Once your transfer lands, the agent converts and pays within about 15 minutes while the rate holds. If it cannot pay at or above your floor, it refuses, and the refusal is recorded.</li>
              <li>The agent converts only at or above your floor of ₦{formatAmount(instruction.floor)} per USDT, and pays {instruction.supplierWallet}.</li>
              <li>Your receipt appears on the public receipts board.</li>
            </ol>
          </div>
          <p className="sp-helper">This website does not move money. The transfer happens in your own wallet; the agent acts after it lands.</p>
          <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={markFunded}>I have sent the USDT</button></div>
        </>}
      </section>}
    </>}

    {visibleOrders.length > 0 && <section className="sp-panel sp-batch-panel" aria-labelledby="batch-heading">
      <div className="sp-panel-heading"><div><p className="sp-eyebrow">YOUR ORDERS</p><h2 id="batch-heading">More than one supplier? Stack the orders.</h2></div><span className="sp-pill">{visibleOrders.length} {visibleOrders.length === 1 ? 'order' : 'orders'}</span></div>
      <p>Create each order here and send each supplier their own agreement link. When orders are agreed, you can fund the combined total in one transfer to the agent wallet. Each supplier is still paid separately, at or above their own order's floor, with their own public receipt.</p>
      <div className="sp-batch-list">
        {visibleOrders.map(order => {
          const expanded = isOrderExpanded(order);
          const detailsId = `batch-details-${order.id}`;
          return <div className={`sp-batch-row${expanded ? ' is-expanded' : ''}`} key={order.id}>
            <div className="sp-batch-summary">
              <span className="sp-batch-id">{order.id}</span>
              <span className="sp-batch-supplier">{order.supplierName || 'Supplier'}</span>
              <span className="sp-batch-meta sp-batch-invoice">₦{formatAmount(order.invoiceCNGN)} cNGN</span>
              <span className="sp-batch-meta sp-batch-floor">Floor ₦{formatAmount(order.floor)} per USDT</span>
              <span className={`sp-pill ${order.status === 'awaiting-agreement' ? '' : 'sp-pill-success'}`}>{ORDER_STATUS_LABELS[order.status]}</span>
              <button type="button" className="sp-batch-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpandedOrders(prev => ({ ...prev, [order.id]: !expanded }))}>{expanded ? 'Hide' : 'Details'}<ChevronDown size={16} aria-hidden="true"/></button>
            </div>
            <div className="sp-batch-details" id={detailsId}>
              <span className="sp-batch-amount">{formatAmount(order.quote.takerPaysUSDT, 6)} USDT</span>
              {order.status === 'awaiting-agreement' && <CopyButton text={`${window.location.origin}/agree?d=${encodeSharePayload(order)}`} label="Copy agreement link"/>}
              {(order.status === 'awaiting-agreement' || order.status === 'agreed') && (cancelConfirmId === order.id ? <span className="sp-batch-cancel-confirm"><button type="button" className="sp-button sp-button-danger sp-batch-cancel" onClick={() => cancelOrder(order.id)}>Confirm cancel</button><button type="button" className="sp-button-secondary sp-batch-cancel" onClick={() => setCancelConfirmId(null)}>Keep</button></span> : <button type="button" className="sp-button-secondary sp-batch-cancel" onClick={() => setCancelConfirmId(order.id)}>Cancel</button>)}
            </div>
          </div>;
        })}
      </div>
      <StatRows rows={totalRows}/>
      {agreedTotal > 0 && <div className="sp-pay-actions"><CopyButton text={agreedTotal.toFixed(6)} label="Copy total to fund"/></div>}
      <div className="sp-pay-actions"><button type="button" className="sp-button-secondary" onClick={startNewOrder}>Start another order</button></div>
    </section>}

    <dialog ref={fundedDialog} className="sp-dialog" aria-labelledby="funded-title" onClose={() => setFundedOpen(false)}
      onClick={event => { if (event.target === fundedDialog.current) fundedDialog.current?.close(); }}>
      {instruction && freshQuote && <>
        <div className="sp-dialog-header"><span className="sp-pill sp-pill-success">Funded</span><button type="button" className="sp-icon-button" onClick={() => fundedDialog.current?.close()} aria-label="Close confirmation"><X size={21}/></button></div>
        <div className="sp-pay-success"><CheckCircle2 size={44}/></div>
        <h2 id="funded-title">Sent. The agent takes it from here.</h2>
        <StatRows rows={[
          ['Payment reference', instruction.id],
          ['You sent', `${formatAmount(freshQuote.takerPaysUSDT, 6)} USDT`],
          ['Expected completion', 'Within about 15 minutes of your transfer landing'],
          ['Supplier receives', `₦${formatAmount(instruction.invoiceCNGN)} cNGN, into the wallet ending ••••${instruction.supplierWallet.slice(-4)}`],
          ['Your floor', `${formatAmount(instruction.floor)} cNGN / USDT`],
        ]}/>
        <div className="sp-dialog-actions">
          <button type="button" className="sp-button-secondary" onClick={() => { fundedDialog.current?.close(); onNavigate('/receipts'); }}>View public receipts</button>
          <button type="button" className="sp-button" onClick={() => fundedDialog.current?.close()}>Done</button>
        </div>
      </>}
    </dialog>
  </div>;
}

type AgreeTerms = {
  id: string;
  importerName: string;
  supplierName: string;
  invoiceCNGN: number;
  acceptedFloor: number;
  underlyingFloor: number;
  quote: LiveQuote;
  initialWallet: string;
  invoiceRef: string;
  createdAt: string;
};

export function SupplierAgreePage({ onNavigate }: Props) {
  const search = new URLSearchParams(window.location.search);
  const offerParam = search.get('offer');
  const dataParam = search.get('d');
  const offer = offerParam ? decodeCounterOffer(offerParam) : null;
  const payload = !offerParam && dataParam ? decodeSharePayload(dataParam) : null;
  const importerOffer = offer && offer.proposer === 'importer' ? offer : null;

  const terms: AgreeTerms | null = importerOffer ? {
    id: importerOffer.instructionId, importerName: importerOffer.importerName, supplierName: importerOffer.supplierName,
    invoiceCNGN: importerOffer.invoiceCNGN, acceptedFloor: importerOffer.proposedRate, underlyingFloor: importerOffer.floor,
    quote: importerOffer.quote, initialWallet: importerOffer.supplierWallet, invoiceRef: '', createdAt: '',
  } : payload ? {
    id: payload.id, importerName: payload.importerName, supplierName: payload.supplierName,
    invoiceCNGN: payload.invoiceCNGN, acceptedFloor: payload.floor, underlyingFloor: payload.floor,
    quote: payload.quote, initialWallet: payload.supplierWallet, invoiceRef: payload.invoiceRef, createdAt: payload.createdAt,
  } : null;

  const [wallet, setWallet] = useState(() => terms?.initialWallet ?? '');
  const [agreedCode, setAgreedCode] = useState<string | null>(null);
  const [agreedOpen, setAgreedOpen] = useState(false);
  const [view, setView] = useState<'review' | 'counter' | 'cancelled'>('review');
  const [counterLink, setCounterLink] = useState('');
  const agreeDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => { if (agreedOpen) agreeDialog.current?.showModal(); }, [agreedOpen]);

  if (!terms) {
    return <div className="sp-agree-page">
      <section className="sp-panel sp-empty-state">
        <h1>This payment link is not valid.</h1>
        <p>It may be incomplete, or copied wrongly. Ask the importer to send it again.</p>
        <button type="button" className="sp-button" onClick={() => onNavigate('/')}>Back to home</button>
      </section>
    </div>;
  }

  if (payload && terms.createdAt && Date.now() > new Date(terms.createdAt).getTime() + LINK_TTL_MS) {
    return <div className="sp-agree-page">
      <section className="sp-panel sp-empty-state">
        <h1>This payment link has expired.</h1>
        <p>It was created more than 24 hours ago, and rates move. Ask {terms.importerName} to run a fresh check and send a new link. Nothing has been sent.</p>
        <button type="button" className="sp-button" onClick={() => onNavigate('/')}>Back to home</button>
      </section>
    </div>;
  }

  const walletValid = isValidWalletAddress(wallet.trim());
  const walletError = wallet.trim() !== '' && !walletValid ? 'That wallet does not look right. It should start with 0x and be 42 characters.' : '';

  function agree() {
    if (!terms || !walletValid) return;
    const code = confirmationCode({ id: terms.id, supplierWallet: wallet.trim(), invoiceCNGN: terms.invoiceCNGN, floor: terms.acceptedFloor, quote: terms.quote });
    setAgreedCode(code);
    setAgreedOpen(true);
  }

  function proposeCounter(rate: number) {
    if (!terms || !walletValid) return;
    const counter: CounterOffer = {
      instructionId: terms.id, proposer: 'supplier', proposedRate: rate, invoiceCNGN: terms.invoiceCNGN,
      floor: terms.underlyingFloor, supplierWallet: wallet.trim(), importerName: terms.importerName,
      supplierName: terms.supplierName, quote: terms.quote,
    };
    setCounterLink(`${window.location.origin}/pay?offer=${encodeCounterOffer(counter)}`);
  }

  return <div className="sp-agree-page">
    <header className="sp-page-heading">
      <div>
      <p className="sp-eyebrow">A PAYMENT TO REVIEW</p>
      <h1>{importerOffer ? <>The importer offers ₦{formatAmount(importerOffer.proposedRate)}.</> : <>{terms.importerName} wants to pay you with SupplyNaira.</>}</h1>
      <p>Check the amount, check the wallet, then agree, counter, or decline. Nothing is sent until both sides agree.</p>
      </div>
    </header>

    <section className="sp-panel">
      <div className="sp-receipt-amount"><span>You receive</span><strong>₦{formatAmount(terms.invoiceCNGN)} <small>cNGN</small></strong></div>
      {importerOffer ? <StatRows rows={[
        ['Offered rate', `${formatAmount(importerOffer.proposedRate)} cNGN / USDT`],
        ['Importer pays at this rate', `${formatAmount(usdtForRate(terms.invoiceCNGN, importerOffer.proposedRate), 6)} USDT`],
        ['Rate at the original check', `${formatAmount(terms.quote.effectiveRate)} cNGN / USDT`],
        ['Importer pays at the checked rate', `${formatAmount(terms.quote.takerPaysUSDT, 6)} USDT`],
        ['Your naira amount', `Stays ₦${formatAmount(terms.invoiceCNGN)} cNGN`],
      ]}/> : <StatRows rows={[
        ['Rate at the check', `${formatAmount(terms.quote.effectiveRate)} cNGN / USDT`],
        ['Importer pays (quoted)', `${formatAmount(terms.quote.takerPaysUSDT, 6)} USDT`],
        ['Agreed floor', `${formatAmount(terms.acceptedFloor)} cNGN / USDT`],
        ['Checked at', formatTime(terms.quote.quotedAt)],
        ...(terms.invoiceRef ? [['Invoice reference', terms.invoiceRef] as [string, ReactNode]] : []),
        ['Payment reference', terms.id],
      ]}/>}
      <div className="sp-field">
        <label htmlFor="agree-wallet">Your receiving wallet</label>
        <div className="sp-input-wrap sp-input-text"><input id="agree-wallet" type="text" autoComplete="off" spellCheck={false} value={wallet} onChange={event => setWallet(event.target.value)} placeholder="0x…" aria-invalid={!!walletError}/></div>
        <p className="sp-helper">Check this is your wallet. The cNGN goes to this address.</p>
        {walletError && <p className="sp-error">{walletError}</p>}
      </div>
      <div className="sp-inline-note"><Info size={17}/><span>When the payment runs, the rate is checked again. It only happens at or above the agreed floor of ₦{formatAmount(terms.acceptedFloor)} per USDT, so the amount you receive does not change.</span></div>
      <div className="sp-inline-note"><Info size={17}/><span>Privacy, plainly: this payment is recorded on the public receipts board with your wallet shown masked, and the transfer itself is public on the Celo blockchain. If you would rather not use your main wallet, receive into a fresh one.</span></div>

      {agreedCode ? <div className="sp-result sp-pay-agreed">
        <span className="sp-pill sp-pill-success">Agreement recorded</span>
        <h2>Send these back to {terms.importerName}.</h2>
        <div className="sp-pay-code" aria-label={`Confirmation code ${agreedCode}`}>{agreedCode}</div>
        <p>Wallet: <code>{wallet.trim()}</code></p>
        <p className="sp-helper">Send this code and this wallet address back to {terms.importerName} to unlock the payment.</p>
        <div className="sp-result-actions"><CopyButton text={agreedCode} label="Copy code"/></div>
      </div> : view === 'counter' ? <>
        <CounterPanel invoiceCNGN={terms.invoiceCNGN} baseRate={terms.quote.effectiveRate} baseCost={terms.quote.takerPaysUSDT}
          actionLabel="Send this counter-offer" disabled={!walletValid}
          disabledNote="Add your wallet above first, so the counter-offer carries the right address." onPropose={proposeCounter}/>
        {counterLink && <><p className="sp-helper">Send this link back to {terms.importerName}. They can accept it, or counter again.</p><ShareLinkBox url={counterLink}/></>}
        <div className="sp-pay-actions"><button type="button" className="sp-button-secondary" onClick={() => setView('cancelled')}>No, cancel</button></div>
      </> : view === 'cancelled' ? <div className="sp-offer-panel">
        <h2>No problem.</h2>
        <p>Nothing has been agreed, and nothing will be sent. If you change your mind, ask {terms.importerName} to share the payment link again.</p>
        <div className="sp-pay-actions"><button type="button" className="sp-button-secondary" onClick={() => onNavigate('/')}>Back to home</button></div>
      </div> : <div className="sp-pay-actions">
        <button type="button" className="sp-button sp-button-lg" disabled={!walletValid} onClick={agree}>This works for me</button>
        <button type="button" className="sp-button-secondary" onClick={() => setView('counter')}>This does not work for me</button>
      </div>}
      {!walletValid && !agreedCode && view === 'review' && <p className="sp-helper">Add a valid wallet above to agree, or to send a counter-offer.</p>}
    </section>

    <dialog ref={agreeDialog} className="sp-dialog" aria-labelledby="agree-title" onClose={() => setAgreedOpen(false)}
      onClick={event => { if (event.target === agreeDialog.current) agreeDialog.current?.close(); }}>
      {agreedCode && <>
        <div className="sp-dialog-header"><span className="sp-pill sp-pill-success">Agreement recorded</span><button type="button" className="sp-icon-button" onClick={() => agreeDialog.current?.close()} aria-label="Close agreement confirmation"><X size={21}/></button></div>
        <div className="sp-pay-success"><CheckCircle2 size={44}/></div>
        <h2 id="agree-title">You have agreed.</h2>
        <div className="sp-pay-code" aria-label={`Confirmation code ${agreedCode}`}>{agreedCode}</div>
        <p>Wallet: <code>{wallet.trim()}</code></p>
        <p className="sp-helper">Send this code and this wallet address back to {terms.importerName} to unlock the payment. The code stays on this page after you close this pop-up.</p>
        <div className="sp-dialog-actions">
          <CopyButton text={agreedCode} label="Copy code"/>
          <button type="button" className="sp-button" onClick={() => agreeDialog.current?.close()}>Close</button>
        </div>
      </>}
    </dialog>
  </div>;
}
