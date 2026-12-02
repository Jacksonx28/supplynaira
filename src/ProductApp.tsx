import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { gsap } from 'gsap';
import { ArrowDownUp, Calculator, Check, CheckCheck, ChevronDown, CircleHelp, ClipboardList, Menu, Package, ReceiptText, ShieldCheck, Sparkles, Sun, Moon, X } from 'lucide-react';
import CalculatorPage from './CalculatorPage';
import PaymentPage, { SupplierAgreePage } from './PaymentPage';
import ReceiptsPage from './ReceiptsPage';
import GuidePage from './GuidePage';
import LiveRate from './LiveRate';
import { LedgerSummary, PublicReceiptsBoard, ReceiptDetail, usePublicLedger } from './PublicReceipts';
import type { PublicLedgerState } from './publicLedger';
import './product.css';

const routes = [ {path:'/',label:'Home'}, {path:'/calculator',label:'Calculator'}, {path:'/pay',label:'Pay a supplier'}, {path:'/receipts',label:'Receipts'}, {path:'/saved-checks',label:'Saved checks'}, {path:'/how-it-works',label:'How it works'} ];
const getPath = () => { const page = window.location.pathname.replace(/\/$/, '') || '/'; return (page === '/index.html' ? '/' : page) + window.location.search; };
export function ProductBrand() { return <span className="sp-brand"><img src="/mark-dark.png" width="40" height="40" alt=""/><span>Supply<span>Naira</span><b>.</b></span></span>; }

export default function ProductApp() {
  const [path,setPath] = useState(getPath);
  const ledger = usePublicLedger();
  const [menu,setMenu] = useState(false);
  const [theme,setTheme] = useState(() => { try { return localStorage.getItem('supplynaira.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch { return 'light'; } });
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('supplynaira.theme',theme); } catch { /* Theme still works without storage. */ } },[theme]);
  const [revision,setRevision] = useState(0);
  const stage = useRef<HTMLElement>(null);
  const navigation = useRef<gsap.core.Tween | null>(null);
  const first = useRef(true);
  const currentPath = useRef(path);
  const navigate = useCallback((next: string) => {
    setMenu(false);
    if (next === currentPath.current) { window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}); return; }
    navigation.current?.kill();
    const commit = () => { window.history.pushState({},'',next); currentPath.current=next; setPath(next); window.scrollTo(0,0); };
    if (!stage.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { commit(); return; }
    navigation.current = gsap.to(stage.current,{opacity:0,y:-8,duration:.14,ease:'power1.in',onComplete:commit});
  },[]);
  useEffect(() => {
    const pop = () => { navigation.current?.kill(); const next = getPath(); currentPath.current=next; setPath(next); setMenu(false); };
    window.addEventListener('popstate',pop);
    return () => { window.removeEventListener('popstate',pop); navigation.current?.kill(); };
  },[]);
  useEffect(() => {
    if (!menu) return;
    const escape = (event:KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown',escape); return () => window.removeEventListener('keydown',escape);
  },[menu]);
  useLayoutEffect(() => {
    const titles:Record<string,string> = {'/':'Your rate. Your rules.','/calculator':'USD to naira calculator','/pay':'Pay a supplier','/agree':'Review a payment','/receipts':'Public receipts','/saved-checks':'Your saved checks','/receipt':'Receipt details','/how-it-works':'How it works'};
    document.title = `SupplyNaira | ${titles[path.split('?')[0]] || 'Page not found'}`;
    const mm = gsap.matchMedia();
    const context = gsap.context(() => {
      mm.add('(prefers-reduced-motion: no-preference)',() => {
        gsap.fromTo(stage.current,{opacity:0,y:14},{opacity:1,y:0,duration:.42,ease:'power2.out',clearProps:'transform,opacity'});
        const pieces = stage.current?.querySelectorAll('[data-reveal]');
        if (pieces?.length) gsap.fromTo(pieces,{opacity:0,y:18},{opacity:1,y:0,duration:.55,stagger:.075,delay:.06,ease:'power2.out',clearProps:'all'});
      });
      mm.add('(prefers-reduced-motion: reduce)',() => { gsap.set(stage.current,{clearProps:'all'}); });
    },stage);
    if (!first.current) stage.current?.focus({preventScroll:true});
    first.current=false;
    return () => { mm.revert(); context.revert(); };
  },[path]);
  useEffect(() => {
    if (!stage.current) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const cards = stage.current.querySelectorAll('.sp-tool-card, .sp-guide-step, .sp-ledger-stats > div');
    if (motion.matches || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) { gsap.fromTo(entry.target,{y:28,opacity:.35},{y:0,opacity:1,duration:.55,ease:'power2.out',clearProps:'transform,opacity'}); observer.unobserve(entry.target); }
      });
    },{threshold:.12});
    cards.forEach(card => observer.observe(card));
    const stop = () => { observer.disconnect(); gsap.killTweensOf(cards); gsap.set(cards,{clearProps:'transform,opacity'}); };
    motion.addEventListener('change',stop);
    return () => { stop(); motion.removeEventListener('change',stop); };
  },[path]);
  const linkClick = (event:MouseEvent<HTMLAnchorElement>,next:string) => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigate(next); } };
  return <div className={`sp-app ${path==='/'?'sp-is-home':''}`}>
    <a href="#main" className="sp-skip">Skip to content</a>
    <header className="sp-header"><div className="sp-shell sp-nav-shell"><a href="/" onClick={e=>linkClick(e,'/')} aria-label="SupplyNaira home"><ProductBrand/></a><nav className="sp-desktop-nav" aria-label="Main navigation">{routes.map(route=><a key={route.path} href={route.path} onClick={e=>linkClick(e,route.path)} aria-current={route.path===path?'page':undefined}>{route.label}</a>)}</nav><button className="sp-button sp-nav-cta" onClick={()=>navigate('/calculator')}><Calculator size={16}/> Check my rate</button><button className="sp-theme-toggle" aria-label={`Switch to ${theme==='dark'?'light':'dark'} mode`} onClick={()=>setTheme(theme==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={19}/>:<Moon size={19}/>}</button><button className="sp-mobile-toggle" aria-label={menu?'Close navigation':'Open navigation'} aria-expanded={menu} aria-controls="mobile-navigation" onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button></div>{menu&&<nav id="mobile-navigation" className="sp-mobile-nav" aria-label="Mobile navigation">{routes.map(route=><a key={route.path} href={route.path} onClick={e=>linkClick(e,route.path)} aria-current={route.path===path?'page':undefined}>{route.label}</a>)}</nav>}</header>
    <main id="main" className="sp-route-stage" ref={stage} tabIndex={-1}>
      {path==='/'?<HomePage onNavigate={navigate} ledger={ledger}/>:<div className="sp-shell sp-interior">{path==='/calculator'?<CalculatorPage onNavigate={navigate} onSaved={()=>setRevision(v=>v+1)}/>:path==='/receipts'?<PublicReceiptsBoard onNavigate={navigate} ledger={ledger}/>:path==='/saved-checks'?<ReceiptsPage onNavigate={navigate} revision={revision}/>:path.split('?')[0]==='/receipt'?<ReceiptDetail key={path} id={new URLSearchParams(path.split('?')[1]).get('id')} onNavigate={navigate} ledger={ledger}/>:path==='/how-it-works'?<GuidePage onNavigate={navigate}/>:path.split('?')[0]==='/pay'?<PaymentPage onNavigate={navigate}/>:path.split('?')[0]==='/agree'?<SupplierAgreePage key={path} onNavigate={navigate}/>:<div className="sp-empty-state"><CircleHelp size={40}/><h1>That page took a wrong turn.</h1><p>Let’s get your money maths back on track.</p><button className="sp-button" onClick={()=>navigate('/')}>Back to home</button></div>}</div>}
    </main>
    <footer className="sp-footer"><div className="sp-shell"><div className="sp-footer-top"><div><a href="/" onClick={e=>linkClick(e,'/')} aria-label="SupplyNaira home"><ProductBrand/></a><p>A little more clarity. A lot more possibility.</p></div><div className="sp-footer-links"><a href="/calculator" onClick={e=>linkClick(e,'/calculator')}>Calculator</a><a href="/pay" onClick={e=>linkClick(e,'/pay')}>Pay a supplier</a><a href="/receipts" onClick={e=>linkClick(e,'/receipts')}>Receipts</a><a href="/saved-checks" onClick={e=>linkClick(e,'/saved-checks')}>Saved checks</a><a href="/how-it-works" onClick={e=>linkClick(e,'/how-it-works')}>How it works</a><a href="https://github.com/Jacksonx28/supplynaira" target="_blank" rel="noreferrer">GitHub</a></div></div><div className="sp-footer-bottom"><span>© {new Date().getFullYear()} SupplyNaira</span><span>Made for Nigerian ambition.</span><span>This website checks rates and pays suppliers from your own wallet. The ledger records the outcomes.</span></div></div></footer>
  </div>;
}

function HomePage({onNavigate,ledger}:{onNavigate:(path:string)=>void;ledger:PublicLedgerState}) {
  const [example,setExample] = useState<'good'|'hold'>('good');
  const [faq,setFaq] = useState<number|null>(null);
  const good=example==='good';
  const faqs=[
    ['Is this for people like me?','If you have USDT and a supplier’s invoice in naira, start here. You can check the quoted cost and compare the rate with your minimum before deciding what to do next. No wallet connection is needed to check.'],
    ['What does “my minimum rate” mean?','It is the least naira you are willing to receive for one USDT. If your minimum is ₦1,400 and the quote is ₦1,440, your rate is met. At ₦1,350, it is below your minimum. A higher rate buys more naira per USDT.'],
    ['Will checking a rate move my money?','No. Checking only requests a price preview and calculates the result; a saved check is a record of that quote, not a payment receipt. Money moves only if you continue into a payment and confirm it in your own wallet.'],
    ['Will my supplier receive a bank transfer?','No. A payment sends cNGN, a naira stablecoin on Celo, to your supplier’s wallet. It is not a Nigerian bank deposit, and SupplyNaira does not provide a bank payout; your supplier cashes out in their own name, and the paid receipt page explains how.'],
  ];
  return <>
    <section className="sp-home-hero"><div className="sp-shell sp-home-hero-grid"><div className="sp-hero-copy"><h1 data-reveal>Your invoice.<br/>Your dollars.<br/><span>Your call.</span><span className="sp-headline-spark" aria-hidden="true"><svg viewBox="0 0 100 100" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" aria-hidden="true"><path d="M50 5v90M5 50h90M18 18l64 64M82 18L18 82"/></svg></span></h1><p className="sp-hero-description" data-reveal>Restock the shop. Pay the supplier. Protect your plans.<br className="sp-wide-break"/> Check the naira you need against the dollars you have,<br className="sp-wide-break"/> at a rate you’re happy with.</p><div className="sp-hero-actions" data-reveal><button className="sp-button sp-button-lg" onClick={()=>onNavigate('/calculator')}><Calculator size={19}/> Let’s do the maths</button><a href="/how-it-works" onClick={e=>{e.preventDefault();onNavigate('/how-it-works');}}>How does it work?</a></div><div className="sp-hero-reassurance" data-reveal><span><Check size={15}/> No wallet needed to check</span><span><ShieldCheck size={15}/> No money moves</span></div></div>
      <div className="sp-hero-art" data-reveal><div className="sp-art-grid" aria-hidden="true"/><span className="sp-sticker" aria-hidden="true">your rate,<br/>your rules.</span><div className="sp-ticket-back"/><div className="sp-invoice-ticket"><div className="sp-ticket-top"><span className="sp-ticket-icon"><Package size={24}/></span><div>A little shop. A big plan.<small>EXAMPLE SUPPLIER INVOICE</small></div><span className="sp-example-tag">Sample</span></div><div className="sp-ticket-amount"><span>Your supplier needs</span><strong>₦7,207<span>.83</span></strong><small>An example cNGN invoice on Celo</small></div><div className="sp-ticket-perforation"/><dl className="sp-ticket-breakdown"><div><dt>Sample exchange rate</dt><dd>₦1,440.37 <small>/ USDT</small></dd></div><div><dt>Your minimum rate</dt><dd>₦{good?'1,400.00':'1,500.00'}</dd></div></dl><div key={example} className={`sp-ticket-verdict ${good?'is-good':'is-hold'}`}><span>{good?<CheckCheck size={23}/>:<ShieldCheck size={23}/>}</span><div><strong>{good?'This rate gets a yes.':'This rate gets a not yet.'}</strong><p>{good?'Above your minimum. Your plan checks out.':'Below your minimum. Your rule holds.'}</p></div></div><div className="sp-ticket-note">A sample check. Not a payment receipt.</div></div><div className="sp-example-toggle" role="group" aria-label="Try a sample rate decision"><span>Try both sides of the story</span><div><button aria-pressed={good} onClick={()=>setExample('good')}>Rate met <Check size={13}/></button><button aria-pressed={!good} onClick={()=>setExample('hold')}>Below my rate</button></div></div><span className="sp-art-doodle" aria-hidden="true">₦</span></div>
    </div><div className="sp-shell sp-home-rail"><div>USD TO NAIRA.<br/><b>WITH A LITTLE MORE SAY.</b></div><span><i className="sp-mini-coin">₮</i> USDT <small>Your dollars</small></span><span className="sp-rail-conversion"><span/><ArrowDownUp size={18}/><span/></span><span><i className="sp-mini-coin sp-mini-naira">₦</i> cNGN <small>Naira on Celo</small></span><LiveRate/></div></section>
    <section className="sp-home-tools sp-shell"><div className="sp-section-heading"><div><span className="sp-eyebrow">LESS HEAD-SCRATCHING. MORE GETTING ON.</span><h2>Small tools.<br/>Big peace of mind.</h2></div><p>For the practical side of big ambition.<br/>Start with a number. Leave with a clearer plan.</p></div><div className="sp-tool-grid"><button className="sp-tool-card sp-tool-main" onClick={()=>onNavigate('/calculator')}><span className="sp-tool-icon"><Calculator size={25}/></span><span className="sp-tool-kicker">THE CALCULATOR</span><h3>Give your invoice<br/>a reality check.</h3><p>See the USDT cost, compare your minimum rate, and get a clear answer.</p><span className="sp-tool-link">Check an invoice</span><span className="sp-tool-decoration" aria-hidden="true">₦</span></button><button className="sp-tool-card" onClick={()=>onNavigate('/receipts')}><span className="sp-tool-icon"><ReceiptText size={25}/></span><span className="sp-tool-kicker">THE PUBLIC RECEIPTS</span><h3>Every decision.<br/>Out in the open.</h3><p>Explore the agent’s payments and refusals, with the rate, the rule, and the record.</p><span className="sp-tool-link">Explore the receipts</span></button><button className="sp-tool-card sp-tool-guide" onClick={()=>onNavigate('/how-it-works')}><span className="sp-tool-icon"><Sparkles size={25}/></span><span className="sp-tool-kicker">THE PLAIN-ENGLISH GUIDE</span><h3>New here?<br/>You’re in good company.</h3><p>Understand the rate rule and the currencies without learning a whole new language.</p><span className="sp-tool-link">Show me around</span></button></div></section>
    <section className="sp-rule-section"><div className="sp-shell sp-rule-grid"><div className="sp-rule-visual"><span className="sp-eyebrow">A RULE THAT LOOKS OUT FOR YOUR PLAN</span><div className="sp-rule-meter"><div><span>Not quite.</span><b>Below your rate</b></div><span className="sp-floor-pin"><ShieldCheck size={22}/><b>Your floor</b></span><div><span>That’s more like it.</span><b>Your rate is met</b></div></div><p>When the rate goes low,<br/><strong>your standards don’t have to.</strong></p></div><div className="sp-rule-copy"><span className="sp-eyebrow">YOUR MINIMUM MEANS SOMETHING</span><h2>The rate is low?<br/>It’s a <em>not yet.</em></h2><p>Set the least naira you’ll accept for one USDT. We compare it with the live quote, so you can see when the numbers work for you.</p><p className="sp-helper">A quote that meets your rate is still just a quote. You stay in control of what comes next.</p><button className="sp-button sp-button-dark" onClick={()=>onNavigate('/calculator')}>Try my minimum rate</button></div></div></section>
    <section className="sp-home-proof sp-shell"><div className="sp-section-heading"><div><span className="sp-eyebrow">THE RULE. THE RESULT. THE RECORD.</span><h2>Trust the paper trail.</h2></div><p>Published agent activity, with dry runs kept out of live totals.</p></div><LedgerSummary ledger={ledger}/><button className="sp-button-secondary" onClick={()=>onNavigate('/receipts')}>Explore the public receipts</button></section>
    <section className="sp-home-faq sp-shell"><div><span className="sp-eyebrow">FAIR QUESTIONS</span><h2>A little clarity<br/>goes a long way.</h2><p>Money is complicated enough.<br/>The explanation shouldn’t be.</p></div><div className="sp-faq-list">{faqs.map(([question,answer],index)=><div className="sp-faq-item" key={question}><h3><button aria-expanded={faq===index} aria-controls={`home-faq-${index}`} onClick={()=>setFaq(faq===index?null:index)}>{question}<ChevronDown className={faq===index?'is-open':''} size={18}/></button></h3><p id={`home-faq-${index}`} hidden={faq!==index}>{answer}</p></div>)}</div></section>
    <section className="sp-home-ending"><div className="sp-shell sp-ending-card"><span className="sp-ending-spark" aria-hidden="true"><svg viewBox="0 0 100 100" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" aria-hidden="true"><path d="M50 5v90M5 50h90M18 18l64 64M82 18L18 82"/></svg></span><div><span className="sp-eyebrow">YOUR NEXT MOVE, A LITTLE CLEARER.</span><h2>Less “what if”.<br/>More “let’s see”.</h2><p>Bring your invoice. We’ll bring the maths.</p></div><button className="sp-button sp-button-lg" onClick={()=>onNavigate('/calculator')}><Calculator size={19}/> Open the calculator</button></div></section>
  </>;
}
