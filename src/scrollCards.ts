import { gsap } from 'gsap';

const CARD_SELECTOR = [
  '.sp-tool-card', '.sp-guide-step', '.sp-ledger-stats > div',
  '.sp-receipt-row', '.sp-rule-visual', '.sp-ending-card',
  '.sp-guide-page > .sp-panel', '.sp-wallet-banner', '.sp-batch-panel',
].join(',');

/** Replay card entrances after leaving view. Never hide focused content. */
export function animateScrollCards(root: HTMLElement) {
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let dispose = () => {};
  const setup = () => {
    dispose();
    if (preference.matches || !('IntersectionObserver' in window)) return;
    const cards = new Set<HTMLElement>();
    const waiting = new Set<HTMLElement>();
    const show = (card: HTMLElement, immediate = false) => {
      if (!waiting.delete(card)) return;
      gsap.killTweensOf(card);
      if (immediate) gsap.set(card, { clearProps: 'opacity,transform' });
      else gsap.to(card, { y: 0, opacity: 1, duration: .65, ease: 'power3.out', overwrite: true, clearProps: 'opacity,transform' });
    };
    const prepare = (card: HTMLElement, above: boolean) => {
      if (card.contains(document.activeElement)) return;
      waiting.add(card);
      gsap.killTweensOf(card);
      gsap.set(card, { opacity: 0, y: above ? -32 : 48 });
    };
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const card = entry.target as HTMLElement;
        if (entry.isIntersecting) show(card);
        // Reset only once fully offscreen, so visible content never fades away mid-read.
        else if (entry.boundingClientRect.bottom <= 0 || entry.boundingClientRect.top >= window.innerHeight) {
          prepare(card, entry.boundingClientRect.bottom <= 0);
        }
      });
    }, { threshold: 0 });
    const scan = () => {
      for (const card of cards) if (!root.contains(card)) { observer.unobserve(card); gsap.killTweensOf(card); cards.delete(card); waiting.delete(card); }
      root.querySelectorAll<HTMLElement>(CARD_SELECTOR).forEach(card => {
        // Nested animated cards move with their outer card, avoiding doubled movement.
        if (cards.has(card) || card.parentElement?.closest(CARD_SELECTOR)) return;
        cards.add(card);
        const box = card.getBoundingClientRect();
        if (box.top >= window.innerHeight || box.bottom <= 0) prepare(card, box.bottom <= 0);
        observer.observe(card);
      });
    };
    scan();
    const mutations = new MutationObserver(scan);
    mutations.observe(root, { childList: true, subtree: true });
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      for (const card of cards) if (card.contains(event.target)) show(card, true);
    };
    root.addEventListener('focusin', focus);
    dispose = () => {
      observer.disconnect(); mutations.disconnect(); root.removeEventListener('focusin', focus);
      cards.forEach(card => { gsap.killTweensOf(card); gsap.set(card, { clearProps: 'opacity,transform' }); });
      cards.clear(); waiting.clear();
    };
  };
  setup();
  preference.addEventListener('change', setup);
  return () => { dispose(); preference.removeEventListener('change', setup); };
}
