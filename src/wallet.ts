/**
 * Wallet access for the non-custodial P2P flow.
 *
 * Everything goes through one EIP-1193 provider seam: today that is the
 * injected wallet (window.ethereum). A WalletConnect provider or an
 * embedded passkey provider can be supplied later through
 * setWalletProviderResolver without touching the execution code, because
 * every provider exposes the same request method.
 *
 * This module never holds a key. It asks the user's own wallet to sign
 * and send, and it reads public balances through the same provider.
 */
import {
  createPublicClient, createWalletClient, custom, encodeFunctionData, erc20Abi,
} from 'viem';
import { celo } from 'viem/chains';
import type {
  Address, CustomTransport, EIP1193Provider, Hex, JsonRpcAccount, PublicClient, WalletClient,
} from 'viem';

export const CELO_CHAIN_ID = 42220;
export const CELO_CHAIN_HEX = '0xa4ec'; // 42220
export const CELO_RPC_URL = 'https://forno.celo.org';

export const USDT_ADDRESS: Address = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
export const CNGN_ADDRESS: Address = '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f';
export const TOKEN_DECIMALS = 6;

/** Where SupplyNaira fees are paid when the fee is switched on. */
export const FEE_WALLET: Address = '0x3622fC18e57d4ADea145A4d411FA94c0135435F0';

/** The ERC-8004 identity of the orchestrating agent, shown on receipts. */
export const AGENT_ID = 10201;
export const AGENT_IDENTITY = 'eip155:42220:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
export const AGENT_WALLET: Address = '0xEaf286E0A356685D0A0B313304eF41882528811E';

/** Below this CELO balance the payment step warns about network fees. */
export const GAS_WARN_THRESHOLD = 50_000_000_000_000_000n; // 0.05 CELO

/** Thrown when the user closes or rejects a wallet prompt. */
export class WalletActionCancelled extends Error {
  constructor(message = 'You closed the wallet prompt. Nothing was sent.') {
    super(message);
    this.name = 'WalletActionCancelled';
  }
}

export function isUserRejection(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current != null; depth++) {
    if (typeof current === 'object') {
      const code = (current as { code?: unknown }).code;
      if (code === 4001 || code === 'ACTION_REJECTED') return true;
      const message = (current as { message?: unknown }).message;
      if (typeof message === 'string' && /user rejected|user denied|rejected the request|request rejected/i.test(message)) return true;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

function rethrowWalletError(error: unknown): never {
  if (isUserRejection(error)) throw new WalletActionCancelled();
  throw error instanceof Error ? error : new Error('Your wallet could not complete that step. Please try again.');
}

export type WalletSession = {
  provider: EIP1193Provider;
  address: Address;
  walletClient: WalletClient<CustomTransport, typeof celo, JsonRpcAccount>;
  publicClient: PublicClient<CustomTransport, typeof celo>;
};

/** Resolves the EIP-1193 provider to use. Swappable for future providers. */
export type WalletProviderResolver = () => Promise<EIP1193Provider | null>;

function injectedProvider(): EIP1193Provider | null {
  if (typeof window === 'undefined') return null;
  const ethereum = (window as { ethereum?: unknown }).ethereum;
  if (ethereum && typeof ethereum === 'object' && typeof (ethereum as { request?: unknown }).request === 'function') {
    return ethereum as EIP1193Provider;
  }
  return null;
}

let providerResolver: WalletProviderResolver = async () => injectedProvider();

/** Future providers (WalletConnect, embedded passkey) plug in here. */
export function setWalletProviderResolver(resolver: WalletProviderResolver): void {
  providerResolver = resolver;
}

export async function resolveWalletProvider(): Promise<EIP1193Provider | null> {
  return providerResolver();
}

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export function isWalletAddress(value: string): value is Address {
  return ADDRESS_PATTERN.test(value);
}

/** Public pages show wallets masked: first 8 characters, last 6. */
export function maskAddress(address: string): string {
  if (!isWalletAddress(address)) return address;
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

async function ensureCeloChain(provider: EIP1193Provider): Promise<void> {
  const current = await provider.request({ method: 'eth_chainId' });
  if (typeof current === 'string' && parseInt(current, 16) === CELO_CHAIN_ID) return;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: CELO_CHAIN_HEX }],
    });
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (code !== 4902) rethrowWalletError(error);
    try {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: CELO_CHAIN_HEX,
          chainName: 'Celo Mainnet',
          nativeCurrency: { name: 'CELO', symbol: 'CELO', decimals: 18 },
          rpcUrls: [CELO_RPC_URL],
          blockExplorerUrls: ['https://celoscan.io'],
        }],
      });
    } catch (addError) {
      rethrowWalletError(addError);
    }
  }
}

/**
 * Connect the user's wallet and make sure it is on Celo. Returns a
 * session the rest of the flow uses for reads, signatures and sends.
 */
export async function connectWallet(selectedProvider?: EIP1193Provider): Promise<WalletSession> {
  const provider = selectedProvider ?? await resolveWalletProvider();
  if (!provider) {
    throw new Error('No wallet was found in this browser. Open this page in a wallet browser, or install a wallet, then try again.');
  }
  let accounts: unknown;
  try {
    accounts = await provider.request({ method: 'eth_requestAccounts' });
  } catch (error) {
    rethrowWalletError(error);
  }
  const first = Array.isArray(accounts) ? accounts[0] : null;
  if (typeof first !== 'string' || !isWalletAddress(first)) {
    throw new Error('Your wallet did not share an account. Unlock it and try again.');
  }
  const address = first as Address;
  await ensureCeloChain(provider);
  const transport = custom(provider);
  const walletClient = createWalletClient({ account: address, chain: celo, transport });
  const publicClient = createPublicClient({ chain: celo, transport });
  return { provider, address, walletClient, publicClient };
}

export type WalletBalances = { usdt: bigint; cngn: bigint; celo: bigint };

export async function readTokenBalance(session: WalletSession, token: Address): Promise<bigint> {
  return session.publicClient.readContract({
    address: token, abi: erc20Abi, functionName: 'balanceOf', args: [session.address],
  });
}

export async function readBalances(session: WalletSession): Promise<WalletBalances> {
  const [usdt, cngn, celoBalance] = await Promise.all([
    readTokenBalance(session, USDT_ADDRESS),
    readTokenBalance(session, CNGN_ADDRESS),
    session.publicClient.getBalance({ address: session.address }),
  ]);
  return { usdt, cngn, celo: celoBalance };
}

export async function readAllowance(session: WalletSession, token: Address, spender: Address): Promise<bigint> {
  return session.publicClient.readContract({
    address: token, abi: erc20Abi, functionName: 'allowance', args: [session.address, spender],
  });
}

export type WalletTxRequest = { to: Address; data?: Hex; value?: bigint };

/**
 * Ask the wallet to send a transaction and wait until it is confirmed
 * on chain before returning its hash. The approval-before-swap ordering
 * in the Textile docs depends on this wait.
 */
export async function sendWalletTransaction(session: WalletSession, tx: WalletTxRequest): Promise<Hex> {
  let hash: Hex;
  try {
    hash = await session.walletClient.sendTransaction({
      account: session.address,
      chain: celo,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
    });
  } catch (error) {
    rethrowWalletError(error);
  }
  const receipt = await session.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw new Error('That transaction did not go through on the network. Nothing else was sent. Please try again.');
  }
  return hash;
}

/** Send an ERC-20 transfer from the connected wallet and wait for it. */
export async function transferToken(session: WalletSession, token: Address, to: Address, amount: bigint): Promise<Hex> {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
  return sendWalletTransaction(session, { to: token, data });
}

export type ApprovalTx = { to: string; data: string; value?: string } | null;

/**
 * Make sure the reactor may spend the needed USDT, following the proven
 * agent-side rules: skip when the standing allowance already covers the
 * amount; reset a nonzero-but-insufficient allowance to zero first
 * (USDT-style tokens reject nonzero to nonzero approvals); prefer the
 * ready-made approval transaction from the quote, and fall back to a
 * locally encoded approval. Returns the approval hash, or null when no
 * approval was needed.
 */
export async function ensureApproval(
  session: WalletSession,
  { token, reactor, amount, approvalTx = null }: { token: Address; reactor: Address; amount: bigint; approvalTx?: ApprovalTx },
): Promise<Hex | null> {
  const allowance = await readAllowance(session, token, reactor);
  if (allowance >= amount) return null;
  if (allowance > 0n) {
    const resetData = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [reactor, 0n] });
    await sendWalletTransaction(session, { to: token, data: resetData });
  }
  if (approvalTx && isWalletAddress(approvalTx.to) && /^0x(?:[0-9a-fA-F]{2})*$/.test(approvalTx.data)) {
    return sendWalletTransaction(session, {
      to: approvalTx.to as Address,
      data: approvalTx.data as Hex,
      value: approvalTx.value ? BigInt(approvalTx.value) : 0n,
    });
  }
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [reactor, amount] });
  return sendWalletTransaction(session, { to: token, data });
}

/** The typed-data shape the Textile TakerControl proof uses. */
export type TypedDataPayload = {
  domain: { name: string; version: string; chainId: number };
  types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** Ask the connected wallet for an EIP-712 signature (no gas, off chain). */
export async function signTypedDataWithWallet(session: WalletSession, payload: TypedDataPayload): Promise<Hex> {
  try {
    const params = {
      account: session.address,
      domain: payload.domain,
      types: payload.types,
      primaryType: payload.primaryType,
      message: payload.message,
    } as Parameters<WalletSession['walletClient']['signTypedData']>[0];
    return await session.walletClient.signTypedData(params);
  } catch (error) {
    rethrowWalletError(error);
  }
}
