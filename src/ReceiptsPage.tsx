import { useEffect, useRef, useState } from 'react';
import { Check, CircleHelp, Copy, Download, FileCheck2, FileText, Search, X } from 'lucide-react';
import { loadChecks, type SavedCheck } from './liveQuote';

type ReceiptEntry = SavedCheck & { sample?: boolean };
type Filter = 'all' | 'meets-floor' | 'below-floor';
type Props = { onNavigate: (path: string) => void; revision: number };

const format = (amount: number, decimals = 2) => amount.toLocaleString('en-NG', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const dateLabel = (value: string, sample = false) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-NG', sample
    ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    : { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// Historical dry-run examples, retained separately from live quote checks.
// No payment, wallet transfer, or transaction hash is represented by these records.


function receiptExport(entry: ReceiptEntry) {
  return {
    ...entry,
    recordType: entry.sample ? 'sample-dry-run' : 'saved-live-quote-check',
    paymentExecuted: false,
    notice: 'This is a rate-check record, not a transaction receipt. No funds were moved. The quote is historical and must not be used to execute a payment.',
    ...(entry.sample ? { sampleAmountNote: 'The displayed USDT estimate is derived from the recorded cNGN amount and effective rate. It is not a live quote.' } : {}),
  };
}

export default function ReceiptsPage({ onNavigate, revision }: Props) {
  const [checks, setChecks] = useState<SavedCheck[]>([]);
  const [storageError, setStorageError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReceiptEntry | null>(null);
  const [actionError, setActionError] = useState('');
  const [actionStatus, setActionStatus] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const refresh = () => {
      try { setChecks(loadChecks()); setStorageError(''); }
      catch { setStorageError('We couldn’t read saved checks in this browser. You can still make a new rate check.'); }
    };
    refresh();
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [revision]);

  useEffect(() => {
    if (!selected || !dialog.current) return;
    const focusBefore = document.activeElement as HTMLElement | null;
    dialog.current.showModal();
    const overflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflowBefore; focusBefore?.focus(); };
  }, [selected]);

  function openDetails(entry: ReceiptEntry) { setActionError(''); setActionStatus(''); setSelected(entry); }
  function closeDetails() { dialog.current?.close(); setSelected(null); }
  async function copyJson() {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(receiptExport(selected), null, 2));
      setActionError(''); setActionStatus('Rate-check JSON copied.');
    } catch { setActionStatus(''); setActionError('Copy isn’t available in this browser. Try downloading the JSON instead.'); }
  }
  function downloadJson() {
    if (!selected) return;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([JSON.stringify(receiptExport(selected), null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${selected.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'supplynaira-check'}.json`;
      document.body.appendChild(link); link.click(); link.remove();
      setActionError(''); setActionStatus('JSON download requested.');
      const downloadUrl = url;
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch {
      if (url) URL.revokeObjectURL(url);
      setActionStatus(''); setActionError('The download couldn’t start. Try copying the JSON instead.');
    }
  }

  const term = search.trim().toLowerCase();
  const visibleChecks = checks.filter(entry => (filter === 'all' || entry.decision === filter) && (
    !term || entry.id.toLowerCase().includes(term) || String(entry.invoice).includes(term.replace(/,/g, '')) || format(entry.invoice).includes(term)
  ));

  return <div className="sp-receipts-page">
    <header className="sp-page-heading"><div><p className="sp-eyebrow">YOUR PAPER TRAIL</p><h1>A little clarity.<br/>Saved for later.</h1><p>Your saved rate checks, all in one place. See what the rate looked like and whether it met your floor.</p></div><button className="sp-button" onClick={() => onNavigate('/calculator')}>Check an invoice</button></header>
    <div className="sp-status-line sp-helper"><CircleHelp size={18} aria-hidden="true"/><p>These are preview checks, not payment receipts. No funds have moved. Saved checks stay in this browser.</p></div>
    {storageError && <p className="sp-error" role="alert">{storageError}</p>}

    <section className="sp-panel" aria-labelledby="saved-checks-title">
      <div className="sp-panel-heading"><div><p className="sp-eyebrow">YOUR CHECKS</p><h2 id="saved-checks-title">Keep the numbers handy.</h2></div><span className="sp-pill">{checks.length} saved</span></div>
      <div className="sp-receipts-toolbar"><div className="sp-tabs" role="group" aria-label="Filter saved checks">{([['all', 'All'], ['meets-floor', 'Rate met'], ['below-floor', 'Below floor']] as const).map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div><label className="sp-search-field"><Search size={18} aria-hidden="true"/><span className="sp-sr-only">Search checks by ID or invoice amount</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search ID or amount"/></label></div>
      {visibleChecks.length ? <div className="sp-receipt-list">{visibleChecks.map(entry => <ReceiptRow key={entry.id} entry={entry} onView={openDetails}/>)}</div> : <div className="sp-empty-state"><FileText size={36} aria-hidden="true"/><h3>{checks.length ? 'No matches just yet.' : 'Your first check belongs here.'}</h3><p>{checks.length ? 'Try another ID or amount, or choose a different filter.' : 'Check a supplier invoice to save a real quote and its rate decision. No wallet connection needed.'}</p>{checks.length ? <button className="sp-button-secondary" onClick={() => { setFilter('all'); setSearch(''); }}>Clear filters</button> : <button className="sp-button" onClick={() => onNavigate('/calculator')}>Check my first invoice</button>}</div>}
    </section>



    <dialog ref={dialog} className="sp-dialog" aria-labelledby="receipt-detail-title" onCancel={() => setSelected(null)} onClose={() => setSelected(null)} onClick={event => { if (event.target === dialog.current) { const bounds = dialog.current.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDetails(); } }}>
      {selected && <><div className="sp-dialog-header"><span className="sp-pill">{selected.sample ? 'Sample dry run' : 'Saved quote check'}</span><button className="sp-icon-button" onClick={closeDetails} aria-label="Close rate-check details"><X size={21}/></button></div><h2 id="receipt-detail-title">{selected.decision === 'meets-floor' ? 'This rate met the floor.' : 'This rate was below the floor.'}</h2><p className="sp-helper sp-receipt-id">{selected.id}</p><div className="sp-receipt-amount"><span>Supplier invoice</span><strong>{format(selected.invoice)} <small>cNGN</small></strong></div><dl className="sp-stat-list"><div><dt>Effective rate</dt><dd>{format(selected.quote.effectiveRate, 6)} cNGN / USDT</dd></div><div><dt>Your floor</dt><dd>{format(selected.floor)} cNGN / USDT</dd></div><div><dt>{selected.sample ? 'Derived USDT estimate' : 'Quoted USDT amount'}</dt><dd>{format(selected.quote.takerPaysUSDT, 6)} USDT</dd></div><div><dt>Quoted fee</dt><dd>{selected.quote.feeUSDT === null ? 'Not provided' : `${format(selected.quote.feeUSDT, 6)} USDT`}</dd></div><div><dt>{selected.sample ? 'Example date' : 'Checked'}</dt><dd>{dateLabel(selected.createdAt, selected.sample)}</dd></div></dl><p className="sp-helper">{selected.sample ? 'Historical dry-run example. The USDT estimate is derived from the recorded rate and invoice amount. No payment was executed.' : 'A saved point-in-time estimate, not a transaction receipt. Rates can change. No payment was executed.'}</p><div className="sp-dialog-actions"><button className="sp-button-secondary" onClick={copyJson}><Copy size={17}/>Copy JSON</button><button className="sp-button" onClick={downloadJson}><Download size={17}/>Download JSON</button></div>{actionError && <p className="sp-error" role="alert">{actionError}</p>}<p className="sp-helper" role="status">{actionStatus}</p></>}
    </dialog>
  </div>;
}

function ReceiptRow({ entry, onView }: { entry: ReceiptEntry; onView: (entry: ReceiptEntry) => void }) {
  const met = entry.decision === 'meets-floor';
  return <article className="sp-receipt-row"><div className="sp-receipt-summary"><span className="sp-receipt-icon" aria-hidden="true">{met ? <FileCheck2 size={22}/> : <FileText size={22}/>}</span><div><h3>{format(entry.invoice)} <small>cNGN invoice</small></h3><p className="sp-receipt-id">{entry.id}</p><p className="sp-receipt-meta">{dateLabel(entry.createdAt, entry.sample)}</p></div></div><div className="sp-receipt-rate"><span className="sp-helper">Rate / floor</span><p>{format(entry.quote.effectiveRate, 6)} <span>/ {format(entry.floor)}</span></p></div><div className="sp-receipt-actions"><span className={`sp-pill ${met ? 'sp-pill-success' : 'sp-pill-warning'}`}>{met && <Check size={13} aria-hidden="true"/>}{met ? 'Rate met' : 'Below floor'}</span><button className="sp-button-secondary" onClick={() => onView(entry)} aria-label={`View ${entry.sample ? 'sample' : 'check'} ${entry.id}`}>View details</button></div></article>;
}
