import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData, createPublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const USDC = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';
const PROXY_WALLET = '0x09D894AA771946F855DD4899E01c42787DF8C85d';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const publicClient = createPublicClient({ chain: polygon, transport: http() });

  const erc20Abi = [
    {
      "constant": false,
      "inputs": [
        { "name": "to", "type": "address" },
        { "name": "value", "type": "uint256" }
      ],
      "name": "transfer",
      "outputs": [{ "name": "", "type": "bool" }],
      "type": "function"
    },
    {
      "constant": true,
      "inputs": [{ "name": "who", "type": "address" }],
      "name": "balanceOf",
      "outputs": [{ "name": "", "type": "uint256" }],
      "type": "function"
    }
  ];

  const balance = await publicClient.readContract({
    address: USDC,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [account.address]
  });

  console.log(`EOA Balance to transfer: ${balance} USDC.e`);
  
  if (balance === 0n) {
    console.log('No balance to transfer!');
    return;
  }

  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [PROXY_WALLET, balance]
  });

  console.log('Sending transfer tx...');
  try {
    const hash = await signer.sendTransaction({
      account,
      to: USDC,
      data,
      value: 0n
    });
    console.log(`Tx sent: ${hash}`);
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`Transfer complete!`);
  } catch (e: any) {
    console.error(`Error:`, e.message);
  }
}

main().catch(console.error);
