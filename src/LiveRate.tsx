import { useEffect, useState } from 'react';
import { fetchLiveQuote } from './liveQuote';

export default function LiveRate() {
  const [rate, setRate] = useState<number | null>(null);
  const [state, setState] = useState('Checking the rate');
  useEffect(() => {
    let controller: AbortController | undefined;
    let active = true;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const quote = await fetchLiveQuote('1000', controller.signal);
        if (active) { setRate(quote.effectiveRate); setState('Live quote preview for 1,000 cNGN'); }
      } catch {
        if (active && !controller.signal.aborted) { setRate(null); setState('Live rate unavailable'); }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
    return () => { active = false; controller?.abort(); window.clearInterval(timer); };
  }, []);
  return <div className="sp-live-rate" title={state}><span className={rate ? 'is-live' : ''}/>{rate ? <>1 USDT <b>₦{rate.toLocaleString('en-NG', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}</b><small>live preview</small></> : state}</div>;
}
