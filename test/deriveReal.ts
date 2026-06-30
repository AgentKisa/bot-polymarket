import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  const relayClient = new RelayClient('https://relayer-v2.polymarket.com', 137, signer as any);
  
  const derived = await relayClient.deriveDepositWalletAddress();
  console.log('Derived Deposit Wallet:', derived);
}

main().catch(console.error);
