// Viem broadcaster: the real on-chain half of src/execute.js.
//
// Built from the operator-supplied viem account (src/signer.js). Every
// send waits for its transaction receipt before returning, because the
// Textile docs are explicit that the approval must confirm before the
// swap is broadcast (the reactor pulls the sell token inside the swap,
// so a same-block race can revert it).
//
// Approval follows the docs' TypeScript walkthrough:
//   - read the standing allowance for quote.reactor first; skip the
//     approval entirely when it already covers takerPays;
//   - USDT-style tokens reject approve(nonzero -> nonzero), so a
//     nonzero-but-insufficient allowance is reset to 0 first;
//   - prefer the API-returned transactions.approval calldata, falling
//     back to a locally encoded approve(reactor, takerPays).

import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
} from 'viem';
import { celo } from 'viem/chains';
import { DEFAULT_RPC_URL } from './config.js';

export function createViemBroadcaster({ account, rpcUrl = DEFAULT_RPC_URL } = {}) {
  if (!account) throw new Error('createViemBroadcaster needs a viem account');
  const transport = http(rpcUrl);
  const publicClient = createPublicClient({ chain: celo, transport });
  const walletClient = createWalletClient({ account, chain: celo, transport });

  async function readAllowance(token, spender) {
    return publicClient.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account.address, spender],
    });
  }

  async function sendAndWait({ to, data, value = 0n }) {
    const hash = await walletClient.sendTransaction({
      to,
      data,
      value: BigInt(value),
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  return {
    address: account.address,
    publicClient,
    walletClient,

    async readBalance(token) {
      return publicClient.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [account.address],
      });
    },

    readAllowance,

    async ensureApproval({ token, reactor, amount, approvalTx = null }) {
      const required = BigInt(amount);
      const allowance = await readAllowance(token, reactor);
      if (allowance >= required) return null;
      if (allowance > 0n) {
        // USDT-style reset: nonzero -> nonzero approve is rejected.
        await sendAndWait({
          to: token,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [reactor, 0n],
          }),
        });
      }
      if (approvalTx?.to && approvalTx?.data) {
        return sendAndWait({
          to: approvalTx.to,
          data: approvalTx.data,
          value: approvalTx.value ?? '0',
        });
      }
      const hash = await walletClient.writeContract({
        address: token,
        abi: erc20Abi,
        functionName: 'approve',
        args: [reactor, required],
      });
      await publicClient.waitForTransactionReceipt({ hash });
      return hash;
    },

    async send({ to, data, value = '0' }) {
      return sendAndWait({ to, data, value });
    },

    async transfer({ token, to, amount }) {
      const hash = await walletClient.writeContract({
        address: token,
        abi: erc20Abi,
        functionName: 'transfer',
        args: [to, BigInt(amount)],
      });
      await publicClient.waitForTransactionReceipt({ hash });
      return hash;
    },
  };
}
