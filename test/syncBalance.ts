/**
 * Sync deposit wallet balance with correct endpoint from docs:
 * GET /balance-allowance/update?asset_type=COLLATERAL&signature_type=3
 */
import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const sdk = await import('@polymarket/clob-client-v2');

  // Create client with POLY_1271
  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await client.createOrDeriveApiKey();
  console.log('API Key:', creds.key);

  // Create authenticated trading client
  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  // 1. Sync balance using the CORRECT endpoint from docs
  console.log('\n--- Syncing balance (correct endpoint) ---');
  
  // The SDK's updateBalanceAllowance should call the right endpoint.
  // Let's intercept to see what it actually calls.
  const origGet = (tradingClient as any).get.bind(tradingClient);
  const origPost = (tradingClient as any).post.bind(tradingClient);
  
  (tradingClient as any).get = async (url: string, cfg?: any) => {
    console.log(`  SDK GET: ${url}`);
    if (cfg?.headers) console.log(`  Headers POLY_ADDRESS: ${cfg.headers.POLY_ADDRESS}`);
    return origGet(url, cfg);
  };
  (tradingClient as any).post = async (url: string, cfg?: any) => {
    console.log(`  SDK POST: ${url}`);
    if (cfg?.headers) console.log(`  Headers POLY_ADDRESS: ${cfg.headers.POLY_ADDRESS}`);
    return origPost(url, cfg);
  };

  // Try SDK's updateBalanceAllowance
  console.log('\nSDK updateBalanceAllowance:');
  try {
    const result = await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
    console.log('Result:', JSON.stringify(result));
  } catch (e: any) {
    console.log('Error:', e.message);
  }

  // Try SDK's getBalanceAllowance
  console.log('\nSDK getBalanceAllowance:');
  try {
    const result = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
    console.log('Result:', JSON.stringify(result));
  } catch (e: any) {
    console.log('Error:', e.message);
  }

  // 2. Now try placing order directly
  console.log('\n--- Placing test order ---');
  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  try {
    const result = await tradingClient.createAndPostOrder(
      { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
      { tickSize: '0.01', negRisk: false },
      sdk.OrderType.GTC
    );
    console.log('Order result:', JSON.stringify(result, null, 2));
  } catch (e: any) {
    console.log('Order error:', e.message);
  }
}

main().catch(console.error);
