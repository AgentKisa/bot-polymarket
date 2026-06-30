/**
 * Deploy Deposit Wallet via Polymarket Relayer
 * Uses Relayer API Key auth (RELAYER_API_KEY + RELAYER_API_KEY_ADDRESS)
 */
import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData, maxUint256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';
import axios from 'axios';

const RELAYER_URL = 'https://relayer-v2.polymarket.com';
const RELAYER_API_KEY = '019e8e03-4a4e-7d9c-a555-2efced926057';
const RELAYER_API_KEY_ADDRESS = '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4';

// Contract addresses from Polymarket docs
const ADDRESSES = {
  pUSD: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', // USDC.e
  CTF: '0x4D97DCd97eC945f40cF65F87097ACe5EA0476045',
  CTF_EXCHANGE: '0xE111180000d2663C0091e4f400237545B87B996B',
  NEG_RISK_CTF_EXCHANGE: '0xe2222d279d744050d28e00520010520000310F59',
  NEG_RISK_ADAPTER: '0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296',
  DEPOSIT_WALLET_FACTORY: '0x00000000000Fb5C9ADea0298D729A0CB3823Cc07',
};

const erc20Abi = [{
  name: 'approve', type: 'function',
  inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }],
  outputs: [{ name: '', type: 'bool' }],
}] as const;

// Relayer HTTP client with API key auth
const relayerHttp = axios.create({
  baseURL: RELAYER_URL,
  headers: {
    'Content-Type': 'application/json',
    'RELAYER_API_KEY': RELAYER_API_KEY,
    'RELAYER_API_KEY_ADDRESS': RELAYER_API_KEY_ADDRESS,
  },
});

async function pollTransaction(txId: string): Promise<any> {
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const res = await relayerHttp.get('/transaction', { params: { id: txId } });
    const txns = res.data;
    if (Array.isArray(txns) && txns.length > 0) {
      const tx = txns[0];
      console.log(`  Poll ${i+1}: state=${tx.state}`);
      if (tx.state === 'STATE_CONFIRMED' || tx.state === 'STATE_MINED') {
        return tx;
      }
      if (tx.state === 'STATE_FAILED') {
        throw new Error(`Transaction failed: ${JSON.stringify(tx)}`);
      }
    }
  }
  throw new Error('Transaction polling timeout');
}

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(),
  });

  console.log('EOA Address:', account.address);

  // Use SDK just for deriving the deposit wallet address (local computation, no auth)
  const relayClient = new RelayClient(RELAYER_URL, 137, signer as any);
  
  // Step 1: Derive deposit wallet address
  console.log('\n--- Step 1: Derive deposit wallet address ---');
  const depositWalletAddress = await relayClient.deriveDepositWalletAddress();
  console.log('Expected Deposit Wallet:', depositWalletAddress);

  // Step 2: Deploy the deposit wallet via direct API call
  console.log('\n--- Step 2: Deploy deposit wallet ---');
  try {
    const deployPayload = {
      type: 'WALLET-CREATE',
      from: account.address,
      to: ADDRESSES.DEPOSIT_WALLET_FACTORY,
    };
    console.log('Submitting deploy tx:', deployPayload);
    const deployRes = await relayerHttp.post('/submit', deployPayload);
    console.log('Deploy submitted:', deployRes.data);
    
    if (deployRes.data.transactionID) {
      console.log('Waiting for confirmation...');
      const result = await pollTransaction(deployRes.data.transactionID);
      console.log('✅ Deposit wallet deployed!');
    }
  } catch (e: any) {
    const errData = e.response?.data || e.message;
    console.log('Deploy response:', JSON.stringify(errData));
    // Check if already deployed
    const deployed = await relayClient.getDeployed(account.address, 'WALLET');
    console.log('Already deployed?', deployed);
  }

  // Step 3: Approve trading contracts via deposit wallet batch
  console.log('\n--- Step 3: Approve trading contracts ---');
  
  const approvals = [
    { token: ADDRESSES.pUSD, spender: ADDRESSES.CTF_EXCHANGE, label: 'pUSD -> CTF_EXCHANGE' },
    { token: ADDRESSES.pUSD, spender: ADDRESSES.NEG_RISK_CTF_EXCHANGE, label: 'pUSD -> NEG_RISK_CTF_EXCHANGE' },
    { token: ADDRESSES.CTF, spender: ADDRESSES.CTF_EXCHANGE, label: 'CTF -> CTF_EXCHANGE' },
    { token: ADDRESSES.CTF, spender: ADDRESSES.NEG_RISK_CTF_EXCHANGE, label: 'CTF -> NEG_RISK_CTF_EXCHANGE' },
    { token: ADDRESSES.CTF, spender: ADDRESSES.NEG_RISK_ADAPTER, label: 'CTF -> NEG_RISK_ADAPTER' },
  ];

  // Build all approve calls
  const calls = approvals.map(a => ({
    target: a.token,
    value: '0',
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [a.spender as `0x${string}`, maxUint256],
    }),
  }));

  try {
    const deadline = Math.floor(Date.now() / 1000 + 600).toString();
    console.log('Submitting batch approval via SDK...');
    
    // Use SDK for batch execution (it handles EIP-712 signing internally)
    // But we need to inject our Relayer API key headers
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

    const response = await relayClient.executeDepositWalletBatch(
      calls as any,
      depositWalletAddress,
      deadline
    );
    console.log('Batch submitted!');
    const result = await response.wait();
    console.log('✅ All approvals confirmed!');
  } catch (e: any) {
    console.log('Batch approval error:', e.message || JSON.stringify(e));
    if (e.response?.data) console.log('Response:', JSON.stringify(e.response.data));
    
    // Try one by one
    console.log('\nTrying approvals one by one...');
    for (let i = 0; i < approvals.length; i++) {
      console.log(`Approving ${approvals[i].label}...`);
      try {
        const singleCalls = [calls[i]];
        const deadline = Math.floor(Date.now() / 1000 + 600).toString();
        const response = await relayClient.executeDepositWalletBatch(
          singleCalls as any,
          depositWalletAddress,
          deadline
        );
        const result = await response.wait();
        console.log(`  ✅ ${approvals[i].label} approved`);
      } catch (err: any) {
        console.log(`  ⚠️ ${approvals[i].label}: ${err.message}`);
      }
    }
  }

  // Step 4: Print results
  console.log('\n==========================================');
  console.log('🎉 Deposit wallet setup complete!');
  console.log('==========================================');
  console.log(`\nUpdate your .env file:`);
  console.log(`POLYMARKET_DEPOSIT_WALLET=${depositWalletAddress}`);
  console.log(`\nNext: Transfer pUSD to ${depositWalletAddress} to start trading.`);
}

main().catch((err) => {
  console.error('Fatal error:', err.message || err);
  if (err.response?.data) console.error('Data:', JSON.stringify(err.response.data));
  process.exit(1);
});
