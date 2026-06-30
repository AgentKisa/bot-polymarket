import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData, createPublicClient, maxUint256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const USDC = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';

const EXCHANGES = [
  '0xE111180000d2663C0091e4f400237545B87B996B', // CTF_EXCHANGE
  '0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296', // NEG_RISK_CTF_EXCHANGE
  '0xe2222d279d744050d28e00520010520000310F59'  // NEG_RISK_ADAPTER
];

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const publicClient = createPublicClient({ chain: polygon, transport: http() });

  const erc20Abi = [
    {
      "constant": false,
      "inputs": [
        { "name": "spender", "type": "address" },
        { "name": "value", "type": "uint256" }
      ],
      "name": "approve",
      "outputs": [{ "name": "", "type": "bool" }],
      "type": "function"
    }
  ];

  for (const exchange of EXCHANGES) {
    console.log(`Approving ${exchange}...`);
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [exchange, maxUint256]
    });

    try {
      const hash = await signer.sendTransaction({
        account,
        to: USDC,
        data,
        value: 0n
      });
      console.log(`Tx sent: ${hash}`);
      await publicClient.waitForTransactionReceipt({ hash });
      console.log(`Approved!`);
    } catch (e: any) {
      console.error(`Error:`, e.message);
    }
  }

  // Also need to approve the CTF itself!
  const CTF = '0x4D97DCd97eC945f40CF65F87097ACe5EA0476045';
  const ctfAbi = [
    {
      "inputs": [
        { "internalType": "address", "name": "operator", "type": "address" },
        { "internalType": "bool", "name": "approved", "type": "bool" }
      ],
      "name": "setApprovalForAll",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    }
  ];

  for (const exchange of EXCHANGES) {
    console.log(`Approving CTF for ${exchange}...`);
    const data = encodeFunctionData({
      abi: ctfAbi,
      functionName: 'setApprovalForAll',
      args: [exchange, true]
    });

    try {
      const hash = await signer.sendTransaction({
        account,
        to: CTF,
        data,
        value: 0n
      });
      console.log(`Tx sent: ${hash}`);
      await publicClient.waitForTransactionReceipt({ hash });
      console.log(`Approved CTF!`);
    } catch (e: any) {
      console.error(`Error:`, e.message);
    }
  }

}

main().catch(console.error);
