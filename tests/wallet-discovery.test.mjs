import test from 'node:test';
import assert from 'node:assert/strict';
import {readAnnouncement,discoverWallets} from '../src/walletDiscovery.ts';
test('wallet metadata is validated and icons never become executable markup',()=>{
 const provider={request:async()=>[]};
 assert.equal(readAnnouncement({info:{uuid:'a',name:'Wallet',icon:'javascript:alert(1)'},provider}).icon,'');
 assert.equal(readAnnouncement({info:{uuid:'a',name:'Wallet'},provider:{}}),null);
 assert.equal(readAnnouncement({info:{uuid:'a',name:'Wallet',icon:'data:image/png;base64,AA=='},provider}).provider,provider);
});
test('discovery selects distinct providers, deduplicates announcements, and never requests accounts',async()=>{
 const prior=globalThis.window;const target=new EventTarget();target.setTimeout=setTimeout;target.clearTimeout=clearTimeout;globalThis.window=target;
 let calls=0;const p={request:()=>{calls++}};const q={request:()=>{calls++}};let wallets=[];
 const stop=discoverWallets(value=>wallets=value);
 const send=(id,provider)=>{const event=new Event('eip6963:announceProvider');event.detail={info:{uuid:id,name:id},provider};target.dispatchEvent(event);};
 try{send('Rabby',p);send('Rabby',p);send('MetaMask',q);assert.equal(wallets.length,2);assert.equal(wallets[1].provider,q);assert.equal(calls,0);stop();send('Zerion',{});assert.equal(wallets.length,2);}finally{stop();globalThis.window=prior;}
});
