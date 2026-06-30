/**
 * Test with EXACT URL from documentation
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

  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await client.createOrDeriveApiKey();
  console.log('API Key:', creds.key);

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  // Intercept to fix the balance-allowance URLs
  const origGet = (tradingClient as any).get.bind(tradingClient);
  (tradingClient as any).get = async (url: string, cfg?: any) => {
    if (url.includes('balance-allowance/update')) {
      // Force exact URL from docs
      url = 'https://clob.polymarket.com/balance-allowance/update?asset_type=COLLATERAL&signature_type=3';
      // Remove params from config to avoid duplication
      if (cfg?.params) delete cfg.params;
    } else if (url.includes('balance-allowance') && !url.includes('update')) {
      url = 'https://clob.polymarket.com/balance-allowance?asset_type=COLLATERAL&signature_type=3';
      if (cfg?.params) delete cfg.params;
    }
    console.log(`  GET: ${url}, POLY_ADDRESS: ${cfg?.headers?.POLY_ADDRESS}`);
    return origGet(url, cfg);
  };

  // 1. Sync
  console.log('\n--- Step 1: Sync balance ---');
  const syncResult = await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Sync result:', JSON.stringify(syncResult));

  console.log('Waiting 5 seconds for backend to index balance...');
  await new Promise(r => setTimeout(r, 5000));

  // 2. Check balance
  console.log('\n--- Step 2: Get balance ---');
  const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Balance:', JSON.stringify(bal));

  // 3. Place order
  console.log('\n--- Step 3: Place order ---');
  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  const result = await tradingClient.createAndPostOrder(
    { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
    { tickSize: '0.01', negRisk: false },
    sdk.OrderType.GTC
  );
  console.log('\n🎉 ORDER:', JSON.stringify(result, null, 2));
}

main().catch(console.error);
