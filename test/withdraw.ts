/**
 * Withdraw Native USDC from Deposit Wallet back to MetaMask
 */
import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData, createPublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';

const RELAYER_URL = 'https://relayer-v2.polymarket.com';
const RELAYER_API_KEY = '019e8e03-4a4e-7d9c-a555-2efced926057';
const RELAYER_API_KEY_ADDRESS = '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4';

const NATIVE_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359';
const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

const erc20Abi = [
  { name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { name: 'transfer', type: 'function', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
] as const;

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(),
  });
  const pubClient = createPublicClient({ chain: polygon, transport: http() });

  console.log('--- Withdrawal Script ---');
  console.log('From (Deposit Wallet):', DEPOSIT_WALLET);
  console.log('To (MetaMask):', account.address);

  // 1. Get exact balance of Native USDC
  const balance = await pubClient.readContract({
    address: NATIVE_USDC,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [DEPOSIT_WALLET as `0x${string}`],
  });

  if (balance === 0n) {
    console.log('❌ No Native USDC found on Deposit Wallet!');
    process.exit(0);
  }

  console.log(`\nFound Balance: ${(Number(balance) / 1e6).toFixed(2)} Native USDC`);

  // 2. Prepare transfer call
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [account.address as `0x${string}`, balance],
  });

  const calls = [{
    target: NATIVE_USDC,
    value: '0',
    data: data,
  }];

  // 3. Initialize Relayer Client and patch auth headers
  const relayClient = new RelayClient(RELAYER_URL, 137, signer as any);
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

  // 4. Submit withdrawal transaction
  console.log('\nSubmitting withdrawal transaction to Polymarket Relayer...');
  try {
    const deadline = Math.floor(Date.now() / 1000 + 600).toString();
    const response = await relayClient.executeDepositWalletBatch(
      calls as any,
      DEPOSIT_WALLET,
      deadline
    );
    
    console.log('Transaction submitted. Waiting for confirmation...');
    const result = await response.wait();
    console.log('\n✅ Withdrawal successful!');
    console.log(`Native USDC has been returned to your MetaMask: ${account.address}`);
    console.log('Теперь вы можете обменять их на USDC.e (Bridged USDC) на Uniswap или 1inch и отправить обратно на Deposit Wallet.');
  } catch (e: any) {
    console.error('\n❌ Withdrawal failed:', e.message || JSON.stringify(e));
    if (e.response?.data) console.error('API Response:', JSON.stringify(e.response.data));
  }
}

main().catch(console.error);
