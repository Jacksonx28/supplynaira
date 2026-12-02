import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, CheckCircle2, ChevronDown, Copy, Info, ShieldCheck, X } from 'lucide-react';
import { assessQuote, fetchLiveQuote, getQuoteAgeMs, parseFloor, parseInvoice, type LiveQuote } from './liveQuote';
import {
  confirmationCode, decodeCounterOffer, decodeSharePayload, encodeCounterOffer, encodeSharePayload,
  formatGroupedInput, isValidWalletAddress, loadInstructions, makeInstructionId, saveInstruction, saveP2pOutcome, stripGrouping,
  updateInstructionStatus, usdtForRate,
  type CounterOffer, type PaymentInstruction,
} from './payment';
import { celoscanTxUrl } from './publicLedger';
import {
  connectWallet, maskAddress, readBalances, GAS_WARN_THRESHOLD, WalletActionCancelled,
  type WalletBalances, type WalletSession,
} from './wallet';
import {
  computeFeeCngnBaseUnits, executeP2pPayment, feeApplies, getCompletedP2pCount, resumeSupplierTransfer,
  P2pConvertedNotSent, type P2pProgress, type P2pReceiptDraft, type P2pResult,
} from './p2pExecute';
import LogoSpinner from './LogoSpinner';
import { useWalletPicker } from './WalletPicker';

type Props = { onNavigate: (path: string) => void };
type CheckedRate = { quote: LiveQuote; floor: number };

/** One order's P2P payment attempt, shared by the wizard and the orders panel. */
type PayRun = {
  running: boolean;
  progress: P2pProgress[];
  error: string;
  result: P2pResult | null;
  receipt: P2pReceiptDraft | null;
};
const EMPTY_RUN: PayRun = { running: false, progress: [], error: '', result: null, receipt: null };

/** The flat record a paid P2P receipt is published from, copied for the publisher. */
function receiptRecordText(receipt: P2pReceiptDraft): string {
  return JSON.stringify({
    id: receipt.orderId, timestamp: receipt.timestamp, supplier: receipt.supplierWallet,
    invoiceCNGN: receipt.invoiceCNGN, rate: receipt.effectiveRate, floor: receipt.floor,
    decision: 'PAY', status: 'PAID', reasons: [], benchmark: null,
    usdtQuoted: receipt.takerPaysUSDT, usdtPaid: receipt.takerPaysUSDT, feeUSDT: receipt.feeUSDT,
    swapTx: receipt.swapTx, paymentTx: receipt.paymentTx,
    mode: receipt.mode, rfqId: receipt.rfqId, importer: receipt.importerWallet,
    attestation: {
      payloadHash: receipt.attestation.payloadHash, signature: receipt.attestation.signature,
      status: receipt.attestation.status,
    },
  }, null, 2);
}

const FRESH_FOR_MS = 60_000;
const formatAmount = (amount: number, maximumFractionDigits = 2) => amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits });
const formatTime = (value: string) => new Intl.DateTimeFormat('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));

const ORDER_STATUS_LABELS: Record<PaymentInstruction['status'], string> = {
  'awaiting-agreement': 'Awaiting agreement',
  'agreed': 'Agreed, ready to pay',
  'funded': 'Funded',
  'cancelled': 'Cancelled',
  'converting': 'Converting',
  'converted': 'Converted, not yet sent',
  'paying': 'Sending to supplier',
  'paid': 'Paid',
  'refused': 'Refused, rate below floor',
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
  const labels = ['Check', 'Details', 'Agreement', 'Payment'];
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
  const {pickWallet,picker,walletName}=useWalletPicker();
  const [step, setStep] = useState(1);
  const previousStep = useRef(1);
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    const heading = document.querySelector<HTMLElement>('.sp-pay-page .sp-pay-steps');
    heading?.setAttribute('tabindex','-1');
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:'start',behavior:'auto'});
  },[step]);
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
  const [session, setSession] = useState<WalletSession | null>(null);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [runs, setRuns] = useState<Record<string, PayRun>>({});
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
    const waiting = loadInstructions().find(item => item.status === 'awaiting-agreement' || item.status === 'agreed' || item.status === 'converted');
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
    setStep(4);
  }

  function cancelOrder(id: string) {
    updateInstructionStatus(id, 'cancelled');
    setCancelConfirmId(null);
    const remaining = loadInstructions();
    setOrders(remaining);
    setResumable(remaining.find(item => item.status === 'awaiting-agreement' || item.status === 'agreed' || item.status === 'converted') ?? null);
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
    if (resumable.status === 'agreed' || resumable.status === 'converted') advanceToStep4(); else setStep(3);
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
    setConnectError('');
    setOrders(loadInstructions());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function patchRun(id: string, patch: Partial<PayRun>) {
    setRuns(prev => ({ ...prev, [id]: { ...(prev[id] ?? EMPTY_RUN), ...patch } }));
  }

  function pushProgress(id: string, progress: P2pProgress) {
    setRuns(prev => {
      const run = prev[id] ?? EMPTY_RUN;
      return { ...prev, [id]: { ...run, progress: [...run.progress.filter(item => item.stage !== progress.stage), progress] } };
    });
  }

  function syncOrder(updated: PaymentInstruction) {
    setOrders(loadInstructions());
    setInstruction(current => (current && current.id === updated.id ? updated : current));
  }

  useEffect(() => {
    if (!session) return;
    const provider = session.provider as typeof session.provider & {on?: (event:string,fn:()=>void)=>void;removeListener?: (event:string,fn:()=>void)=>void};
    const changed = () => { setSession(null); setBalances(null); setConnectError('Your wallet account or network changed. Connect again to check the current details.'); };
    provider.on?.('accountsChanged',changed); provider.on?.('chainChanged',changed); provider.on?.('disconnect',changed);
    return () => { provider.removeListener?.('accountsChanged',changed); provider.removeListener?.('chainChanged',changed); provider.removeListener?.('disconnect',changed); };
  },[session]);

  async function connect(): Promise<WalletSession | null> {
    setConnecting(true);
    setConnectError('');
    try {
      const provider = await pickWallet();
      if (!provider) return null;
      const next = await connectWallet(provider);
      setSession(next);
      setBalances(await readBalances(next));
      return next;
    } catch (error) {
      setConnectError(error instanceof WalletActionCancelled
        ? 'You closed the wallet prompt. Nothing was sent.'
        : error instanceof Error ? error.message : 'We could not connect your wallet. Please try again.');
      return null;
    } finally {
      setConnecting(false);
    }
  }

  async function runPayment(order: PaymentInstruction) {
    const active = session ?? await connect();
    if (!active || runs[order.id]?.running) return;
    setRuns(prev => ({ ...prev, [order.id]: { running: true, progress: [], error: '', result: null, receipt: null } }));
    const converting = saveP2pOutcome(order, { status: 'converting', takerWallet: active.address });
    if (converting) syncOrder(converting);
    const base = converting ?? order;
    try {
      const result = await executeP2pPayment({
        session: active,
        order: {
          id: order.id, invoiceCNGN: order.invoiceCNGN, floor: order.floor,
          supplierWallet: order.supplierWallet, supplierName: order.supplierName,
        },
        onProgress: progress => pushProgress(order.id, progress),
      });
      if (result.verdict === 'PAID') {
        const paid = saveP2pOutcome(base, {
          status: 'paid', rfqId: result.receipt.rfqId, approvalTx: result.receipt.approvalTx,
          swapTx: result.receipt.swapTx, paymentTx: result.receipt.paymentTx,
          takerWallet: result.receipt.importerWallet, effectiveRatePaid: result.receipt.effectiveRate,
        });
        if (paid) syncOrder(paid);
        patchRun(order.id, {
          running: false, result, receipt: result.receipt,
          error: [result.submitError, result.feeError].filter(Boolean).join(' '),
        });
      } else if (result.verdict === 'REFUSE') {
        const refused = saveP2pOutcome(base, { status: 'refused', rfqId: result.rfqId });
        if (refused) syncOrder(refused);
        patchRun(order.id, { running: false, result });
      } else {
        const back = saveP2pOutcome(base, { status: 'agreed' });
        if (back) syncOrder(back);
        patchRun(order.id, { running: false, result });
      }
    } catch (error) {
      if (error instanceof P2pConvertedNotSent) {
        const converted = saveP2pOutcome(base, { status: 'converted', swapTx: error.conversionTx });
        if (converted) syncOrder(converted);
        patchRun(order.id, { running: false, error: error.message });
      } else {
        const back = saveP2pOutcome(base, { status: 'agreed' });
        if (back) syncOrder(back);
        patchRun(order.id, {
          running: false,
          error: error instanceof WalletActionCancelled
            ? 'You closed the wallet prompt. Nothing was sent.'
            : error instanceof Error ? error.message : 'Something went wrong. No payment was completed.',
        });
      }
    } finally {
      readBalances(active).then(setBalances).catch(() => { /* Balances refresh is best-effort. */ });
    }
  }

  async function finishConverted(order: PaymentInstruction) {
    const active = session ?? await connect();
    if (!active || !order.swapTx || runs[order.id]?.running) return;
    setRuns(prev => ({ ...prev, [order.id]: { running: true, progress: [], error: '', result: null, receipt: prev[order.id]?.receipt ?? null } }));
    try {
      const receipt = await resumeSupplierTransfer({
        session: active,
        order: {
          id: order.id, invoiceCNGN: order.invoiceCNGN, floor: order.floor,
          supplierWallet: order.supplierWallet, supplierName: order.supplierName,
        },
        conversionTx: order.swapTx,
        rfqId: order.rfqId ?? null,
        effectiveRate: order.effectiveRatePaid ?? order.quote.effectiveRate,
        takerPaysUSDT: order.quote.takerPaysUSDT,
        feeUSDT: order.quote.feeUSDT,
        approvalTx: order.approvalTx ?? null,
        onProgress: progress => pushProgress(order.id, progress),
      });
      const paid = saveP2pOutcome(order, {
        status: 'paid', paymentTx: receipt.paymentTx,
        takerWallet: receipt.importerWallet, effectiveRatePaid: receipt.effectiveRate,
      });
      if (paid) syncOrder(paid);
      patchRun(order.id, { running: false, result: { verdict: 'PAID', receipt }, receipt });
    } catch (error) {
      patchRun(order.id, {
        running: false,
        error: error instanceof WalletActionCancelled
          ? 'You closed the wallet prompt. Nothing was sent.'
          : error instanceof Error ? error.message : 'The send did not go through. Your cNGN is still in your own wallet.',
      });
    } finally {
      readBalances(active).then(setBalances).catch(() => { /* Balances refresh is best-effort. */ });
    }
  }

  const shareUrl = instruction ? `${window.location.origin}/agree?d=${encodeSharePayload(instruction)}` : '';

  const visibleOrders = orders.filter(order => order.status !== 'cancelled');
  const totalInvoices = visibleOrders.reduce((sum, order) => sum + order.invoiceCNGN, 0);
  const paidTotal = visibleOrders.filter(order => order.status === 'paid' || order.status === 'funded')
    .reduce((sum, order) => sum + order.quote.takerPaysUSDT, 0);
  const totalRows: Array<[string, ReactNode]> = [['Total invoices', `₦${formatAmount(totalInvoices)} cNGN`]];
  if (paidTotal > 0) totalRows.push(['Paid', `${formatAmount(paidTotal, 6)} USDT`]);
  const newestOrderId = visibleOrders[0]?.id;
  function isOrderExpanded(order: PaymentInstruction): boolean {
    const chosen = expandedOrders[order.id];
    if (chosen !== undefined) return chosen;
    return order.status === 'agreed' || order.status === 'converted' || order.id === newestOrderId;
  }
  const activeRun = instruction ? runs[instruction.id] : undefined;

  return <div className="sp-pay-page">
    {picker}
    <header className="sp-page-heading">
      <div>
      <p className="sp-eyebrow">PAY A SUPPLIER</p>
      <h1>Agree the rate. Then send.</h1>
      <p>Check the numbers, share them with your supplier, and only send after you both agree. No agreement means there is no way to send.</p>
      </div>
    </header>

    <div className="sp-wallet-banner"><div className="sp-wallet-banner-icon"><ShieldCheck size={24}/></div><div><strong>{session ? `${walletName || 'Wallet'} connected` : 'Your money stays in your wallet.'}</strong><p>{session ? maskAddress(session.address) + ' · Celo' : 'Check a rate first, or connect now. You decide when to send.'}</p></div><button className="sp-button-secondary" disabled={connecting || Object.values(runs).some(run=>run.running)} onClick={()=>{if(session){setSession(null);setBalances(null);}else void connect();}}>{connecting?'Choose or approve in your wallet…':session?'Disconnect':'Connect wallet'}</button></div>
    {connectError && <p className="sp-error" role="alert">{connectError}</p>}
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
        {resumable && <div className="sp-resume-banner" role="status"><span className="sp-resume-icon"><Info size={18}/></span><div className="sp-resume-copy"><strong>You have a payment waiting.</strong><span>₦{formatAmount(resumable.invoiceCNGN)} cNGN for {resumable.supplierName || 'your supplier'}, {resumable.status === 'agreed' ? 'already agreed' : resumable.status === 'converted' ? 'converted, waiting to be sent' : 'waiting for agreement'}.</span></div><div className="sp-resume-actions">{cancelConfirmId === resumable.id ? <><span className="sp-resume-confirm-label">Cancel this order?</span><button type="button" className="sp-button sp-button-danger" onClick={() => cancelOrder(resumable.id)}>Yes, cancel it</button><button type="button" className="sp-button-secondary" onClick={() => setCancelConfirmId(null)}>Keep it</button></> : <><button type="button" className="sp-button" onClick={resumePayment}>Resume it</button><button type="button" className="sp-button-secondary" onClick={() => setCancelConfirmId(resumable.id)}>Cancel order</button></>}</div></div>}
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
                ['Effective rate', `${formatAmount(checked.quote.effectiveRate, 6)} cNGN / USDT`],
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
        <div className="sp-card-title"><span className="sp-pill">Step 3 of 4</span><h2 id="agreement-heading">Get your supplier’s agreement.</h2><p>Payment stays locked until your supplier agrees and their confirmation code checks out here.</p></div>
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
            <button type="submit" className="sp-button">Continue to payment</button>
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

      {step === 4 && instruction && <section className="sp-panel" aria-labelledby="payment-heading">
        <div className="sp-card-title"><span className="sp-pill">Step 4 of 4</span><h2 id="payment-heading">Payment.</h2><p>Your money stays in your wallet until you confirm each step. SupplyNaira never holds it.</p></div>
        {acceptedCode && instruction.status === 'agreed' && <div className="sp-inline-note"><CheckCircle2 size={17}/><span>Your supplier already agreed to these terms. Their confirmation code is {acceptedCode}.</span></div>}
        {instruction.status === 'paid' ? <>
          <div className="sp-pay-success"><CheckCircle2 size={40}/></div>
          <h2>Done. {instruction.supplierName || 'Your supplier'} has been paid.</h2>
          <StatRows rows={[
            ['Payment reference', instruction.id],
            ['Supplier received', `₦${formatAmount(instruction.invoiceCNGN)} cNGN`],
            ['Paid from', instruction.takerWallet ? maskAddress(instruction.takerWallet) : 'Your wallet'],
            ...(instruction.effectiveRatePaid ? [['Rate paid', `${formatAmount(instruction.effectiveRatePaid)} cNGN / USDT`] as [string, ReactNode]] : []),
          ]}/>
          {(instruction.swapTx || instruction.paymentTx) && <p className="sp-helper">
            {instruction.swapTx && celoscanTxUrl(instruction.swapTx) && <a className="sp-chain-link" href={celoscanTxUrl(instruction.swapTx) ?? undefined} target="_blank" rel="noopener noreferrer">Conversion on Celoscan</a>}
            {instruction.swapTx && instruction.paymentTx ? ' · ' : ''}
            {instruction.paymentTx && celoscanTxUrl(instruction.paymentTx) && <a className="sp-chain-link" href={celoscanTxUrl(instruction.paymentTx) ?? undefined} target="_blank" rel="noopener noreferrer">Payment on Celoscan</a>}
          </p>}
          {activeRun?.error && <p className="sp-helper">{activeRun.error}</p>}
          {activeRun?.receipt && <div className="sp-pay-actions"><CopyButton text={receiptRecordText(activeRun.receipt)} label="Copy receipt record"/></div>}
          <p className="sp-helper">The receipt joins the public board once it is published with the agent’s signature.</p>
          <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={() => onNavigate('/receipts')}>View public receipts</button><button type="button" className="sp-button-secondary" onClick={startNewOrder}>Start another order</button></div>
        </> : instruction.status === 'refused' ? <>
          <span className="sp-pill sp-pill-warning">Refused</span>
          <h2>The rate came in below your floor.</h2>
          <p>{activeRun?.result?.verdict === 'REFUSE'
            ? `The rate is ₦${formatAmount(activeRun.result.effectiveRate)} per USDT, below your floor of ₦${formatAmount(activeRun.result.floor)}. Nothing was signed and no money moved.`
            : 'The live rate came in below your floor when this payment was checked. Nothing was signed and no money moved.'}</p>
          <p className="sp-helper">Wait for the rate to recover, or start a new check with a floor you can accept.</p>
          <div className="sp-pay-actions"><button type="button" className="sp-button" onClick={startNewOrder}>Start a new check</button></div>
        </> : instruction.status === 'converted' ? <>
          <span className="sp-pill sp-pill-warning">Converted, not yet sent</span>
          <h2>Your conversion finished. The send to your supplier did not.</h2>
          <p>The cNGN is in your own wallet, not with us. Finish the send whenever you are ready.</p>
          {activeRun && activeRun.progress.length > 0 && <ol className="sp-pay-list">{activeRun.progress.map(item => <li key={item.stage}>{item.message}</li>)}</ol>}
          {activeRun?.error && <p className="sp-error" role="alert">{activeRun.error}</p>}
          {connectError && !session && <p className="sp-error" role="alert">{connectError}</p>}
          <div className="sp-pay-actions"><button type="button" className="sp-button" disabled={activeRun?.running || connecting} onClick={() => void finishConverted(instruction)}>{activeRun?.running ? <><LogoSpinner size={18}/>Sending…</> : session ? `Finish sending to ${instruction.supplierName || 'your supplier'}` : 'Connect your wallet to finish'}</button></div>
        </> : <>
          <StatRows rows={[
            ['You are paying', `${instruction.supplierName || 'Your supplier'}, ₦${formatAmount(instruction.invoiceCNGN)} cNGN`],
            ['You will pay about', `${formatAmount(instruction.quote.takerPaysUSDT, 6)} USDT from your wallet`],
            ['Your lowest rate', `₦${formatAmount(instruction.floor)} per USDT`],
          ]}/>
          {!session ? <>
            <p className="sp-helper">Connect the wallet that holds your USDT on Celo. You confirm each step in your wallet, and you can stop at any point before you confirm. Nothing is sent from here without your wallet’s say-so.</p>
            {connectError && <p className="sp-error" role="alert">{connectError}</p>}
            <div className="sp-pay-actions"><button type="button" className="sp-button" disabled={connecting} onClick={() => void connect()}>{connecting ? <><LogoSpinner size={18}/>Connecting…</> : 'Connect your wallet'}</button></div>
          </> : <>
            <div className="sp-wallet-row"><div><span className="sp-helper">Your wallet, on Celo</span><code>{maskAddress(session.address)}</code></div></div>
            {balances && <StatRows rows={[
              ['USDT in your wallet', `${formatAmount(Number(balances.usdt) / 1e6, 6)} USDT`],
              ['cNGN in your wallet', `${formatAmount(Number(balances.cngn) / 1e6, 6)} cNGN`],
              ['CELO for network fees', `${formatAmount(Number(balances.celo) / 1e18, 6)} CELO`],
              ['SupplyNaira fee', feeApplies(getCompletedP2pCount(session.address)) ? `₦${formatAmount(Number(computeFeeCngnBaseUnits(BigInt(Math.round(instruction.invoiceCNGN * 1e6)))) / 1e6)} cNGN` : '₦0'],
            ]}/>}
            {balances && balances.usdt < BigInt(Math.round(instruction.quote.takerPaysUSDT * 1e6)) && <p className="sp-helper">Your wallet holds {formatAmount(Number(balances.usdt) / 1e6, 6)} USDT. This payment needs about {formatAmount(instruction.quote.takerPaysUSDT, 6)} USDT. Add USDT on Celo, then pay.</p>}
            {balances && balances.celo < GAS_WARN_THRESHOLD && <p className="sp-helper">You need a little CELO for network fees. A small amount, about 0.05 CELO, is enough for several payments.</p>}
            {activeRun?.result?.verdict === 'NO_QUOTE' && <p className="sp-error" role="alert">Quotes are only available up to about ₦{formatAmount(activeRun.result.availableBuyAmountCNGN ?? 0)} right now. Try a smaller invoice, or split it.</p>}
            {activeRun?.error && <p className="sp-error" role="alert">{activeRun.error}</p>}
            {activeRun && activeRun.progress.length > 0 && <ol className="sp-pay-list">{activeRun.progress.map(item => <li key={item.stage}>{item.message}</li>)}</ol>}
            <div className="sp-pay-actions"><button type="button" className="sp-button" disabled={activeRun?.running} onClick={() => void runPayment(instruction)}>{activeRun?.running ? <><LogoSpinner size={18}/>Working…</> : `Pay ${instruction.supplierName || 'your supplier'} ₦${formatAmount(instruction.invoiceCNGN)}`}</button></div>
          </>}
        </>}
      </section>}
    </>}

    {visibleOrders.length > 0 && <section className="sp-panel sp-batch-panel" aria-labelledby="batch-heading">
      <div className="sp-panel-heading"><div><p className="sp-eyebrow">YOUR ORDERS</p><h2 id="batch-heading">More than one supplier? Stack the orders.</h2></div><span className="sp-pill">{visibleOrders.length} {visibleOrders.length === 1 ? 'order' : 'orders'}</span></div>
      <p>Create each order here and send each supplier their own agreement link. When an order is agreed, you pay it from your own wallet, one order at a time. Each supplier is paid separately, at or above their own order's floor, with their own public receipt.</p>
      <div className="sp-batch-list">
        {visibleOrders.map(order => {
          const expanded = isOrderExpanded(order);
          const detailsId = `batch-details-${order.id}`;
          const run = runs[order.id];
          return <div className={`sp-batch-row${expanded ? ' is-expanded' : ''}`} key={order.id}>
            <div className="sp-batch-summary">
              <span className="sp-batch-id">{order.id}</span>
              <span className="sp-batch-supplier">{order.supplierName || 'Supplier'}</span>
              <span className="sp-batch-meta sp-batch-invoice">₦{formatAmount(order.invoiceCNGN)} cNGN</span>
              <span className="sp-batch-meta sp-batch-floor">Floor ₦{formatAmount(order.floor)} per USDT</span>
              <span className={`sp-pill ${order.status === 'awaiting-agreement' ? '' : order.status === 'refused' ? 'sp-pill-warning' : 'sp-pill-success'}`}>{ORDER_STATUS_LABELS[order.status]}</span>
              <button type="button" className="sp-batch-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpandedOrders(prev => ({ ...prev, [order.id]: !expanded }))}>{expanded ? 'Hide' : 'Details'}<ChevronDown size={16} aria-hidden="true"/></button>
            </div>
            <div className="sp-batch-details" id={detailsId}>
              <span className="sp-batch-amount">{formatAmount(order.quote.takerPaysUSDT, 6)} USDT</span>
              {order.status === 'paid' && <span className="sp-helper">Paid{order.paymentTx && celoscanTxUrl(order.paymentTx) ? <> · <a className="sp-chain-link" href={celoscanTxUrl(order.paymentTx) ?? undefined} target="_blank" rel="noopener noreferrer">Payment on Celoscan</a></> : ''}</span>}
              {order.status === 'converted' && <button type="button" className="sp-button sp-batch-cancel" disabled={run?.running || connecting} onClick={() => void finishConverted(order)}>{run?.running ? 'Sending…' : session ? 'Finish sending to your supplier' : 'Connect wallet to finish'}</button>}
              {order.status === 'agreed' && <button type="button" className="sp-button sp-batch-cancel" disabled={run?.running || connecting} onClick={() => void runPayment(order)}>{run?.running ? 'Working…' : session ? `Pay ₦${formatAmount(order.invoiceCNGN)}` : 'Connect wallet to pay'}</button>}
              {run && run.progress.length > 0 && order.status !== 'paid' && <ol className="sp-pay-list">{run.progress.map(item => <li key={item.stage}>{item.message}</li>)}</ol>}
              {run?.result?.verdict === 'NO_QUOTE' && <p className="sp-error" role="alert">Quotes are only available up to about ₦{formatAmount(run.result.availableBuyAmountCNGN ?? 0)} right now. Try a smaller invoice, or split it.</p>}
              {run?.error && <p className="sp-error" role="alert">{run.error}</p>}
              {run?.receipt && <CopyButton text={receiptRecordText(run.receipt)} label="Copy receipt record"/>}
              {order.status === 'awaiting-agreement' && <CopyButton text={`${window.location.origin}/agree?d=${encodeSharePayload(order)}`} label="Copy agreement link"/>}
              {(order.status === 'awaiting-agreement' || order.status === 'agreed') && (cancelConfirmId === order.id ? <span className="sp-batch-cancel-confirm"><button type="button" className="sp-button sp-button-danger sp-batch-cancel" onClick={() => cancelOrder(order.id)}>Confirm cancel</button><button type="button" className="sp-button-secondary sp-batch-cancel" onClick={() => setCancelConfirmId(null)}>Keep</button></span> : <button type="button" className="sp-button-secondary sp-batch-cancel" onClick={() => setCancelConfirmId(order.id)}>Cancel</button>)}
            </div>
          </div>;
        })}
      </div>
      <StatRows rows={totalRows}/>
      <div className="sp-pay-actions"><button type="button" className="sp-button-secondary" onClick={startNewOrder}>Start another order</button></div>
    </section>}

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
