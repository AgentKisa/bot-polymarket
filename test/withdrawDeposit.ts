import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';

const RELAYER_URL = 'https://relayer-v2.polymarket.com';
const RELAYER_API_KEY = '019e8e03-4a4e-7d9c-a555-2efced926057';
const RELAYER_API_KEY_ADDRESS = '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4';

const USDC = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';
const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  const relayClient = new RelayClient(RELAYER_URL, 137, signer as any);
  
  // Inject Relayer API Key
  const origSend = (relayClient as any).send.bind(relayClient);
  (relayClient as any).send = async (path: string, method: string, options?: any) => {
    const opts = options || {};
    opts.headers = {
      ...(opts.headers || {}),
      'RELAYER_API_KEY': RELAYER_API_KEY,
      'RELAYER_API_KEY_ADDRESS': RELAYER_API_KEY_ADDRESS,
    };
    return origSend(path, method, opts);
  };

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

  const publicClient = (relayClient as any).publicClient;
  const balance = await publicClient.readContract({
    address: USDC,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [DEPOSIT_WALLET]
  });

  console.log(`Balance to withdraw: ${balance} USDC.e`);
  
  if (balance === 0n) {
    console.log('No balance to withdraw!');
    return;
  }

  const transferData = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [account.address, balance]
  });

  const calls = [
    {
      target: USDC,
      data: transferData,
      value: "0"
    }
  ];

  console.log('Sending withdrawal transaction using executeDepositWalletBatch...');
  try {
    // 10 minutes deadline
    const deadline = Math.floor(Date.now() / 1000 + 600).toString();
    const result = await relayClient.executeDepositWalletBatch(calls, DEPOSIT_WALLET, deadline);
    console.log('Execute result:', result);
    
    if (result && result.transactionID) {
      console.log('Waiting for execution state...');
      const tx = await relayClient.pollUntilState(result.transactionID, ['STATE_CONFIRMED', 'STATE_MINED'], 'STATE_FAILED');
      console.log('Tx:', tx);
    }
  } catch (e: any) {
    console.error('Error executing transaction:', e.response?.data || e.message);
  }
}

main().catch(console.error);
