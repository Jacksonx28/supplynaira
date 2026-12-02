import type { EIP1193Provider } from 'viem';
export type DiscoveredWallet = { id: string; name: string; icon: string; provider: EIP1193Provider };
export function readAnnouncement(value: unknown): DiscoveredWallet | null {
  if (!value || typeof value !== 'object') return null;
  const { info, provider } = value as { info?: Record<string, unknown>; provider?: EIP1193Provider };
  if (!info || !provider || typeof provider.request !== 'function' || typeof info.uuid !== 'string' || info.uuid.length > 128 || !info.uuid || typeof info.name !== 'string' || !info.name || info.name.length > 100) return null;
  const icon = typeof info.icon === 'string' && info.icon.length < 200000 && /^data:image\/(png|webp|jpeg|svg\+xml)[;,]/i.test(info.icon) ? info.icon : '';
  return { id: info.uuid, name: info.name, icon, provider };
}
export function discoverWallets(onChange: (wallets: DiscoveredWallet[]) => void) {
  const found: DiscoveredWallet[] = [];
  const add = (wallet: DiscoveredWallet) => {
    if (found.some(item => item.id === wallet.id || item.provider === wallet.provider)) return;
    found.push(wallet); onChange([...found]);
  };
  const announce = (event: Event) => { const wallet = readAnnouncement((event as CustomEvent).detail); if (wallet) add(wallet); };
  window.addEventListener('eip6963:announceProvider', announce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  // Older wallet browsers can expose only EIP-1193. Never prefer this over announced wallets.
  const timer = window.setTimeout(() => {
    const ethereum = (window as unknown as { ethereum?: EIP1193Provider & { providers?: EIP1193Provider[] } }).ethereum;
    for (const [index, provider] of (ethereum?.providers ?? (ethereum ? [ethereum] : [])).entries()) {
      if (typeof provider?.request === 'function' && !found.some(item => item.provider === provider)) add({id:`browser-${index}`,name:'Browser wallet',icon:'',provider});
    }
  }, 300);
  return () => { window.clearTimeout(timer); window.removeEventListener('eip6963:announceProvider', announce); };
}
