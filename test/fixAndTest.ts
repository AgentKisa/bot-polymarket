/**
 * Complete setup for Deposit Wallet:
 * 1. Fix all approvals (USDC.e via approve, CTF via setApprovalForAll)
 * 2. Sync balance with CLOB API  
 * 3. Test order placement
 */
import { config } from '../src/config';
import { createWalletClient, http, encodeFunctionData, maxUint256, createPublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { RelayClient } from '@polymarket/builder-relayer-client';

const RELAYER_URL = 'https://relayer-v2.polymarket.com';
const RELAYER_API_KEY = '019e8e03-4a4e-7d9c-a555-2efced926057';
const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

const USDC_E = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';
const CTF = '0x4D97DCd97eC945f40cF65F87097ACe5EA0476045';
const CTF_EXCHANGE = '0xE111180000d2663C0091e4f400237545B87B996B';
const NEG_RISK_CTF_EXCHANGE = '0xe2222d279d744050d28e00520010520000310F59';
const NEG_RISK_ADAPTER = '0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296';

const erc20ApproveAbi = [{
  name: 'approve', type: 'function',
  inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }],
  outputs: [{ name: '', type: 'bool' }],
}] as const;

const erc1155SetApprovalAbi = [{
  name: 'setApprovalForAll', type: 'function',
  inputs: [{ name: 'operator', type: 'address' }, { name: 'approved', type: 'bool' }],
  outputs: [],
}] as const;

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const pub = createPublicClient({ chain: polygon, transport: http() });

  console.log('EOA:', account.address);
  console.log('Deposit Wallet:', DEPOSIT_WALLET);

  // Check on-chain balance
  const balance = await pub.readContract({
    address: USDC_E,
    abi: [{ name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }],
    functionName: 'balanceOf',
    args: [DEPOSIT_WALLET as `0x${string}`],
  });
  console.log(`On-chain USDC.e balance: ${(Number(balance) / 1e6).toFixed(2)}`);

  // Setup RelayClient with auth
  const relayClient = new RelayClient(RELAYER_URL, 137, signer as any);
  const origSend = (relayClient as any).send.bind(relayClient);
  (relayClient as any).send = async (path: string, method: string, options?: any) => {
    const opts = options || {};
    opts.headers = {
      ...(opts.headers || {}),
      'RELAYER_API_KEY': RELAYER_API_KEY,
      'RELAYER_API_KEY_ADDRESS': account.address,
    };
    return origSend(path, method, opts);
  };

  // ========== STEP 1: Approvals ==========
  console.log('\n========== STEP 1: Approvals ==========');
  
  const approvals = [
    // USDC.e approvals (ERC-20 approve)
    {
      label: 'USDC.e -> CTF_EXCHANGE',
      target: USDC_E,
      data: encodeFunctionData({ abi: erc20ApproveAbi, functionName: 'approve', args: [CTF_EXCHANGE as `0x${string}`, maxUint256] }),
    },
    {
      label: 'USDC.e -> NEG_RISK_CTF_EXCHANGE',
      target: USDC_E,
      data: encodeFunctionData({ abi: erc20ApproveAbi, functionName: 'approve', args: [NEG_RISK_CTF_EXCHANGE as `0x${string}`, maxUint256] }),
    },
    // CTF approvals (ERC-1155 setApprovalForAll)
    {
      label: 'CTF -> CTF_EXCHANGE',
      target: CTF,
      data: encodeFunctionData({ abi: erc1155SetApprovalAbi, functionName: 'setApprovalForAll', args: [CTF_EXCHANGE as `0x${string}`, true] }),
    },
    {
      label: 'CTF -> NEG_RISK_CTF_EXCHANGE',
      target: CTF,
      data: encodeFunctionData({ abi: erc1155SetApprovalAbi, functionName: 'setApprovalForAll', args: [NEG_RISK_CTF_EXCHANGE as `0x${string}`, true] }),
    },
    {
      label: 'CTF -> NEG_RISK_ADAPTER',
      target: CTF,
      data: encodeFunctionData({ abi: erc1155SetApprovalAbi, functionName: 'setApprovalForAll', args: [NEG_RISK_ADAPTER as `0x${string}`, true] }),
    },
  ];

  for (const approval of approvals) {
    console.log(`\nApproving ${approval.label}...`);
    try {
      const deadline = Math.floor(Date.now() / 1000 + 600).toString();
      const calls = [{ target: approval.target, value: '0', data: approval.data }];
      const resp = await relayClient.executeDepositWalletBatch(calls as any, DEPOSIT_WALLET, deadline);
      await resp.wait();
      console.log(`  ✅ ${approval.label} approved!`);
    } catch (e: any) {
      const msg = e.message || JSON.stringify(e);
      if (msg.includes('wallet busy')) {
        console.log(`  ⏳ Wallet busy, waiting 5s and retrying...`);
        await sleep(5000);
        try {
          const deadline = Math.floor(Date.now() / 1000 + 600).toString();
          const calls = [{ target: approval.target, value: '0', data: approval.data }];
          const resp = await relayClient.executeDepositWalletBatch(calls as any, DEPOSIT_WALLET, deadline);
          await resp.wait();
          console.log(`  ✅ ${approval.label} approved (retry)!`);
        } catch (e2: any) {
          console.log(`  ❌ ${approval.label} failed: ${e2.message}`);
        }
      } else {
        console.log(`  ❌ ${approval.label}: ${msg}`);
      }
    }
    // Small delay between approvals to avoid "wallet busy"
    await sleep(3000);
  }

  // ========== STEP 2: Sync balance with CLOB API ==========
  console.log('\n========== STEP 2: Sync balance ==========');
  const sdk = await import('@polymarket/clob-client-v2');
  
  // Create client with POLY_1271 for deposit wallet
  const tempClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await tempClient.createOrDeriveApiKey();
  console.log('API Key:', creds.key);

  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  // Try updateBalanceAllowance
  try {
    const syncResult = await client.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
    console.log('Sync result:', JSON.stringify(syncResult));
  } catch (e: any) {
    console.log('Sync error:', e.message);
  }

  // Try getBalanceAllowance
  try {
    const bal = await client.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
    console.log('CLOB balance:', JSON.stringify(bal));
  } catch (e: any) {
    console.log('Balance error:', e.message);
  }

  // ========== STEP 3: Test order ==========
  console.log('\n========== STEP 3: Test order ==========');
  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  
  try {
    const result = await client.createAndPostOrder(
      { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
      { tickSize: '0.01', negRisk: false },
      sdk.OrderType.GTC
    );
    console.log('\n🎉 ORDER RESULT:', JSON.stringify(result, null, 2));
  } catch (e: any) {
    console.error('\n❌ Order failed:', e.message);
  }
}

main().catch(console.error);
