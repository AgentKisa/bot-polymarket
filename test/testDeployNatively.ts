import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';

const RELAYER_URL = 'https://relayer-v2.polymarket.com';
const RELAYER_API_KEY = '019e8e03-4a4e-7d9c-a555-2efced926057';
const RELAYER_API_KEY_ADDRESS = '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  console.log('EOA:', account.address);

  const relayClient = new RelayClient(RELAYER_URL, 137, signer as any);
  
  // Inject Relayer API Key for the deploy command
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

  try {
    console.log('Deploying correct Deposit Wallet...');
    const result = await relayClient.deployDepositWallet();
    console.log('Deploy result:', result);
    
    if (result && result.transactionID) {
      console.log('Waiting for deployment state...');
      const tx = await relayClient.pollUntilState(result.transactionID, ['STATE_CONFIRMED', 'STATE_MINED'], 'STATE_FAILED');
      console.log('Tx:', tx);
    }
  } catch (e: any) {
    console.error('Error:', e.response?.data || e.message);
  }
}

main().catch(console.error);
