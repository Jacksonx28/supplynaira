import { useState } from 'react';
import { CheckCircle2, CircleHelp, Copy, Download, ExternalLink, FileText, Landmark, RefreshCw, Search } from 'lucide-react';
import { celoscanAddressUrl, celoscanTxUrl, getLedgerStats, getReceiptKind, usePublicLedger, type PublicLedgerState, type PublicReceipt, type ReceiptKind } from './publicLedger';
import './publicLedger.css';

export { usePublicLedger } from './publicLedger';
type NavigationProps = { onNavigate: (path: string) => void; ledger?: PublicLedgerState };
const format = (value: number) => value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const dateLabel = (value: string) => `${new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
const short = (value: string) => value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
const kindLabel: Record<ReceiptKind, string> = { paid: 'Paid record', refused: 'Refused', 'dry-run': 'Dry run', recorded: 'Recorded' };
const amount = (value: number | null, unit: string) => value === null ? 'Not recorded' : `${format(value)} ${unit}`;

function LedgerState({ state }: { state: PublicLedgerState }) {
  if (state.loading) return <div className="sp-ledger-message" role="status"><RefreshCw size={20} className="sp-loading-icon"/><p>Loading the public records.</p></div>;
  if (state.error) return <div className="sp-ledger-message"><p className="sp-error" role="alert">{state.error}</p><button className="sp-button-secondary" onClick={state.reload}><RefreshCw size={16}/>Try again</button></div>;
  return null;
}

export function LedgerSummary({ ledger }: { ledger?: PublicLedgerState }) {
  const ownLedger = usePublicLedger(!ledger);
  const state = ledger ?? ownLedger;
  if (state.loading || state.error) return <LedgerState state={state}/>;
  const stats = getLedgerStats(state.receipts);
  return <section className="sp-ledger-summary" aria-label="Public ledger activity">
    <dl className="sp-ledger-stats"><div><dt>Recorded payments</dt><dd>{stats.payments}</dd></div><div><dt>cNGN paid</dt><dd>{format(stats.paidCNGN)}</dd></div><div><dt>Refused checks</dt><dd>{stats.refusals}</dd></div><div><dt>Live records</dt><dd>{stats.liveRecords}</dd></div></dl>
    <p className="sp-helper">These totals exclude {stats.dryRuns} dry {stats.dryRuns === 1 ? 'run' : 'runs'}. Payments count only records with a valid payment transaction hash. Transaction details can be reviewed on Celoscan.</p>
  </section>;
}

export function PublicReceiptsBoard({ onNavigate, ledger }: NavigationProps) {
  const ownLedger = usePublicLedger(!ledger);
  const state = ledger ?? ownLedger;
  const [filter, setFilter] = useState<'all' | 'paid' | 'refused' | 'dry-run'>('all');
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const visible = state.receipts.filter(receipt => (filter === 'all' || getReceiptKind(receipt) === filter) && (!term || receipt.id.toLowerCase().includes(term)));
  return <div className="sp-receipts-page sp-public-ledger">
    <header className="sp-page-heading"><div><p className="sp-eyebrow">THE PUBLIC PAPER TRAIL</p><h1>Every check.<br/>A clearer record.</h1><p>Explore published supplier records, rate decisions, and transaction links. Dry runs stay clearly marked.</p></div><button className="sp-button" onClick={() => onNavigate('/calculator')}>Check an invoice</button></header>
    <LedgerSummary ledger={state}/>
    <section className="sp-panel" aria-labelledby="public-ledger-title"><div className="sp-panel-heading"><div><p className="sp-eyebrow">PUBLIC LEDGER</p><h2 id="public-ledger-title">The details are here.</h2></div><button className="sp-button-secondary" onClick={state.reload} disabled={state.loading} aria-label="Refresh public ledger"><RefreshCw size={16}/>Refresh</button></div>
      <div className="sp-receipts-toolbar"><div className="sp-tabs" role="group" aria-label="Filter public receipts">{([['all', 'All'], ['paid', 'Paid'], ['refused', 'Refused'], ['dry-run', 'Dry runs']] as const).map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div><label className="sp-search-field"><Search size={18}/><span className="sp-sr-only">Search public records by receipt ID</span><input type="search" placeholder="Search receipt ID" value={search} onChange={event => setSearch(event.target.value)}/></label></div>
      {state.loading || state.error ? <p className="sp-helper">{state.loading ? 'The ledger is loading.' : 'Records will appear when the ledger is available.'}</p> : visible.length ? <div className="sp-receipt-list">{visible.map(receipt => <PublicReceiptRow key={receipt.id} receipt={receipt} onNavigate={onNavigate}/>)}</div> : <div className="sp-empty-state"><FileText size={36}/><h3>{state.receipts.length ? 'No records in this view.' : 'The ledger is ready for its first record.'}</h3><p>{filter === 'paid' ? 'A passing rate check is not a payment. Paid records appear only when a payment transaction hash is recorded.' : 'Try another filter or receipt ID, or check back for newly published records.'}</p>{(filter !== 'all' || search) && <button className="sp-button-secondary" onClick={() => { setFilter('all'); setSearch(''); }}>Clear filters</button>}</div>}
      {!state.loading && !state.error && <p className="sp-helper sp-ledger-count" role="status">Showing {visible.length} of {state.receipts.length} published records.</p>}
    </section>
    <div className="sp-status-line sp-helper"><CircleHelp size={18}/><p>These are published records from the public ledger. Your browser’s saved quote checks are kept separately.</p><button className="sp-button-secondary" onClick={() => onNavigate('/saved-checks')}>View saved checks</button></div>
  </div>;
}

function PublicReceiptRow({ receipt, onNavigate }: { receipt: PublicReceipt; onNavigate: (path: string) => void }) {
  const kind = getReceiptKind(receipt);
  const href = `/receipt?id=${encodeURIComponent(receipt.id)}`;
  return <article className="sp-receipt-row sp-public-row"><div className="sp-receipt-summary"><span className="sp-receipt-icon" aria-hidden="true">{kind === 'paid' ? <CheckCircle2 size={22}/> : <FileText size={22}/>}</span><div><h3>{format(receipt.invoiceCNGN)} <small>cNGN invoice</small></h3><a className="sp-receipt-id sp-ledger-link" href={href} onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) { event.preventDefault(); onNavigate(href); } }}>{receipt.id}</a><p className="sp-receipt-meta">{dateLabel(receipt.timestamp)}</p><p className="sp-receipt-meta">Supplier <code>{short(receipt.supplier)}</code></p></div></div>
    <div className="sp-receipt-rate"><span className="sp-helper">Rate / floor, cNGN per USDT</span><p>{format(receipt.rate)} <span>/ {format(receipt.floor)}</span></p><p className="sp-ledger-benchmark">Benchmark: {receipt.benchmark === null ? 'Not recorded' : format(receipt.benchmark)}</p></div>
    <div className="sp-receipt-actions"><span className={`sp-pill ${kind === 'paid' ? 'sp-pill-success' : kind === 'dry-run' || kind === 'refused' ? 'sp-pill-warning' : ''}`}>{kindLabel[kind]}</span><span className="sp-helper sp-ledger-decision">Decision: {receipt.decision === 'PAY' ? 'Rate passed' : receipt.decision}</span><button className="sp-button-secondary" onClick={() => onNavigate(href)} aria-label={`View public record ${receipt.id}`}>View details</button></div>
  </article>;
}

export function ReceiptDetail({ id, onNavigate, ledger }: NavigationProps & { id?: string | null }) {
  const receiptId = id === undefined ? new URLSearchParams(window.location.search).get('id') : id;
  const ownLedger = usePublicLedger(!ledger && !!receiptId);
  const state = ledger ?? ownLedger;
  const [actionStatus, setActionStatus] = useState('');
  const [actionError, setActionError] = useState('');
  const receipt = state.receipts.find(row => row.id === receiptId);
  async function copyJson() {
    if (!receipt) return;
    try { await navigator.clipboard.writeText(JSON.stringify(receipt, null, 2)); setActionError(''); setActionStatus('Public record JSON copied.'); }
    catch { setActionStatus(''); setActionError('Copy is unavailable. Try downloading the JSON instead.'); }
  }
  function downloadJson() {
    if (!receipt) return;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `${receipt.id}.json`;
      document.body.appendChild(link); link.click(); link.remove();
      const downloadUrl = url; setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setActionError(''); setActionStatus('JSON download requested.');
    } catch { if (url) URL.revokeObjectURL(url); setActionStatus(''); setActionError('The download could not start. Try copying the JSON.'); }
  }
  if (!receiptId) return <MissingReceipt onNavigate={onNavigate} message="No receipt ID was supplied. Choose a record from the public ledger."/>;
  if (state.loading || state.error) return <section className="sp-panel"><LedgerState state={state}/></section>;
  if (!receipt) return <MissingReceipt onNavigate={onNavigate} message="This ID does not appear in the published ledger. It may not have been published yet."/>;
  const kind = getReceiptKind(receipt);
  const difference = ((receipt.rate - receipt.floor) / receipt.floor) * 100;
  return <div className="sp-public-detail"><button className="sp-button-secondary" onClick={() => onNavigate('/receipts')}>Back to public ledger</button>
    <header className="sp-page-heading"><div><p className="sp-eyebrow">THE COMPLETE RECORD</p><h1>{kind === 'dry-run' ? 'A check. Not a payment.' : kind === 'refused' ? 'The floor came first.' : kind === 'paid' ? 'A payment, on record.' : 'The full picture.'}</h1><p className="sp-receipt-id">{receipt.id}</p></div><span className={`sp-pill ${kind === 'paid' ? 'sp-pill-success' : 'sp-pill-warning'}`}>{kindLabel[kind]}</span></header>
    <div className="sp-status-line sp-helper"><CircleHelp size={18}/><p>{kind === 'dry-run' ? 'This source record is a dry run. No transaction was sent and no money moved, even when its decision says PAY.' : kind === 'paid' ? 'A payment transaction hash is recorded. Use the Celoscan link to inspect the transaction and its on-chain status.' : kind === 'refused' ? 'The source records a refusal. This is not confirmation of a payment.' : 'The ledger does not provide confirmed payment evidence for this record.'}</p></div>
    <section className="sp-panel sp-public-detail-card" aria-labelledby="receipt-breakdown"><div className="sp-panel-heading"><div><p className="sp-eyebrow">SUPPLIER INVOICE</p><h2 id="receipt-breakdown">{format(receipt.invoiceCNGN)} cNGN</h2></div><div className="sp-ledger-export"><button className="sp-button-secondary" onClick={copyJson}><Copy size={16}/>Copy JSON</button><button className="sp-button" onClick={downloadJson}><Download size={16}/>Download JSON</button></div></div>
      <dl className="sp-stat-list sp-public-detail-list">
        <div><dt>Receipt ID</dt><dd><code>{receipt.id}</code></dd></div><div><dt>Recorded</dt><dd>{dateLabel(receipt.timestamp)}</dd></div><div><dt>Source status</dt><dd>{receipt.status}</dd></div><div><dt>Source decision</dt><dd>{receipt.decision}{receipt.decision === 'PAY' && kind !== 'paid' ? ' (a decision, not a completed payment)' : ''}</dd></div>
        <div><dt>Supplier wallet</dt><dd><ChainLink value={receipt.supplier} type="address" mask/></dd></div><div><dt>Invoice amount</dt><dd>{amount(receipt.invoiceCNGN, 'cNGN')}</dd></div><div><dt>Quoted cost</dt><dd>{amount(receipt.usdtQuoted, 'USDT')}</dd></div><div><dt>Recorded fee</dt><dd>{amount(receipt.feeUSDT, 'USDT')}</dd></div><div><dt>USDT paid, as recorded</dt><dd>{amount(receipt.usdtPaid, 'USDT')}</dd></div><div><dt>Effective rate</dt><dd>{format(receipt.rate)} cNGN / USDT</dd></div><div><dt>Floor rate</dt><dd>{format(receipt.floor)} cNGN / USDT</dd></div><div><dt>Rate against floor</dt><dd>{difference > 0 ? '+' : ''}{format(difference)}%</dd></div><div><dt>Market benchmark</dt><dd>{amount(receipt.benchmark, 'cNGN / USDT')}</dd></div><div><dt>Swap transaction</dt><dd><ChainLink value={receipt.swapTx} type="transaction"/></dd></div><div><dt>Payment transaction</dt><dd><ChainLink value={receipt.paymentTx} type="transaction"/></dd></div>
        {receipt.mode === 'p2p' && <>
          <div><dt>How it was paid</dt><dd>Paid directly from the importer’s wallet</dd></div>
          <div><dt>Agent</dt><dd>SupplyNaira agent 10201 (orchestrated, never held the funds)</dd></div>
          {receipt.importer && <div><dt>Importer wallet</dt><dd><ChainLink value={receipt.importer} type="address" mask/></dd></div>}
          {receipt.rfqId && <div><dt>Quote reference</dt><dd><code>{short(receipt.rfqId)}</code></dd></div>}
          {receipt.attestation && <div><dt>Agent attestation</dt><dd>{receipt.attestation.signature ? <>Signed by the agent. Record hash <code>{short(receipt.attestation.payloadHash)}</code></> : <>Awaiting the agent’s signature at publication. Record hash <code>{short(receipt.attestation.payloadHash)}</code></>}</dd></div>}
        </>}
      </dl>
      <div className="sp-public-reasons"><h3>Recorded reasons</h3>{receipt.reasons.length ? <ul>{receipt.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul> : <p className="sp-helper">No reasons were recorded.</p>}</div>
      {actionError && <p className="sp-error" role="alert">{actionError}</p>}<p className="sp-helper sp-ledger-action-status" role="status">{actionStatus}</p>
    </section>
    {kind === 'paid' && <section className="sp-panel sp-cashout-guide" aria-labelledby="cashout-heading"><div className="sp-panel-heading"><div><p className="sp-eyebrow">AFTER THE PAYMENT</p><h2 id="cashout-heading">Turning cNGN into bank naira.</h2></div><Landmark size={22} aria-hidden="true"/></div>
      <p>This payment arrived as cNGN, a naira stablecoin on Celo that tracks the naira one for one. SupplyNaira does not pay into bank accounts. The supplier cashes out in their own name on one of these platforms:</p>
      <ul>
        <li><strong>Busha.</strong> Lists cNGN with naira bank withdrawals, and holds SEC Approval-in-Principle in Nigeria. Deposit the cNGN, sell it for naira, then withdraw to a Nigerian bank account.</li>
        <li><strong>Quidax.</strong> Lists cNGN for trading, with naira withdrawals to bank accounts, and holds SEC Approval-in-Principle in Nigeria.</li>
        <li><strong>Gurasa.</strong> A swap service quoting cNGN to naira directly, paying out to any Nigerian bank account.</li>
        <li><strong>Swap first, then sell.</strong> Swap cNGN to USDT on a Celo exchange such as Uniswap, then sell the USDT for naira on any major exchange and withdraw.</li>
      </ul>
      <p className="sp-helper">Before sending anything, finish the platform's identity verification and check that it shows the Celo network for the deposit. Sending on the wrong network can lose the money. Each platform sets its own fees and limits, shown before you confirm.</p>
    </section>}
  </div>;
}

function ChainLink({ value, type, mask }: { value: string | null; type: 'address' | 'transaction'; mask?: boolean }) {
  if (!value) return <>Not recorded</>;
  const url = type === 'address' ? celoscanAddressUrl(value) : celoscanTxUrl(value);
  return url ? <a className="sp-chain-link" href={url} target="_blank" rel="noopener noreferrer"><code>{mask ? short(value) : value}</code><ExternalLink size={14} aria-label="Opens Celoscan in a new tab"/></a> : <span><code>{mask ? short(value) : value}</code> <small>Invalid {type === 'address' ? 'address' : 'transaction hash'} format</small></span>;
}
function MissingReceipt({ onNavigate, message }: { onNavigate: (path: string) => void; message: string }) {
  return <section className="sp-panel sp-empty-state"><FileText size={36}/><h1>Record not found.</h1><p>{message}</p><button className="sp-button" onClick={() => onNavigate('/receipts')}>Browse public records</button></section>;
}
