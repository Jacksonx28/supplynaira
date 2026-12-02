import { useEffect, useRef, useState } from 'react';
import { ExternalLink, ShieldCheck, Wallet, X } from 'lucide-react';
import type { EIP1193Provider } from 'viem';
import { discoverWallets, type DiscoveredWallet } from './walletDiscovery';
import './walletPicker.css';
const choices = [
  {name:'Coinbase Wallet',url:'https://www.coinbase.com/wallet',icon:'/wallets/coinbase.svg'},
  {name:'Rabby',url:'https://rabby.io',icon:'/wallets/rabby.svg'},
  {name:'MetaMask',url:'https://metamask.io',icon:'/wallets/metamask.svg'},
  {name:'Zerion',url:'https://zerion.io',icon:'/wallets/zerion.svg'},
];
function WalletIcon({icon}:{icon:string}) {
  const [failed,setFailed]=useState(false);
  return <span className="sp-wallet-logo">{icon && !failed ? <img src={icon} alt="" onError={()=>setFailed(true)}/> : <Wallet size={23}/>}</span>;
}
export function useWalletPicker() {
  const [open,setOpen]=useState(false);
  const [wallets,setWallets]=useState<DiscoveredWallet[]>([]);
  const [name,setName]=useState('');
  const pending=useRef<((provider:EIP1193Provider|null)=>void)|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>discoverWallets(setWallets),[]);
  useEffect(()=>()=>{pending.current?.(null);pending.current=null;},[]);
  useEffect(()=>{
    if(!open || !dialog.current) return;
    const focused=document.activeElement as HTMLElement|null;
    dialog.current.showModal();
    return ()=>{dialog.current?.close();focused?.focus();};
  },[open]);
  function finish(provider:EIP1193Provider|null,walletName='') {
    if(provider) setName(walletName);
    pending.current?.(provider); pending.current=null; setOpen(false);
  }
  const pickWallet=()=>new Promise<EIP1193Provider|null>(resolve=>{pending.current?.(null);pending.current=resolve;setOpen(true);});
  const picker=<dialog ref={dialog} className="sp-dialog sp-wallet-dialog" aria-labelledby="wallet-picker-title" onCancel={e=>{e.preventDefault();finish(null);}}>
    <div className="sp-dialog-header"><span className="sp-pill">YOUR WALLET. YOUR CONTROL.</span><button className="sp-icon-button" aria-label="Close wallet picker" onClick={()=>finish(null)}><X size={20}/></button></div>
    <h2 id="wallet-picker-title">Choose your wallet.</h2><p className="sp-helper">Connect to share your address. You approve any payment separately in your wallet.</p>
    {wallets.length>0 ? <><p className="sp-wallet-section-label">AVAILABLE IN THIS BROWSER</p><div className="sp-wallet-options">{wallets.map(wallet=><button className="sp-wallet-option" key={wallet.id} onClick={()=>finish(wallet.provider,wallet.name)}><WalletIcon icon={wallet.icon}/><span><strong>{wallet.name}</strong><small>Connect wallet</small></span><span className="sp-wallet-detected">Detected</span></button>)}</div></> : <div className="sp-wallet-empty"><Wallet size={22}/><div><strong>No wallet detected yet.</strong><p>On your phone, open this website inside your wallet’s browser. On a computer, install a wallet extension and refresh.</p></div></div>}
    <details className="sp-wallet-learn" open={!wallets.length}><summary>{wallets.length?'Need a different wallet?':'Get a wallet'}</summary><div className="sp-wallet-options">{choices.map(choice=><a className="sp-wallet-option" key={choice.name} href={choice.url} target="_blank" rel="noopener noreferrer"><WalletIcon icon={choice.icon}/><span><strong>{choice.name}</strong><small>Official website</small></span><ExternalLink size={17}/></a>)}</div></details>
    <p className="sp-wallet-note"><ShieldCheck size={17}/>SupplyNaira never asks for your recovery phrase. Other EVM wallets appear here when detected.</p>
  </dialog>;
  return {pickWallet,picker,walletName:name};
}
