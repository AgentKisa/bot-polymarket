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
    signatureType: sdk.SignatureTypeV2.POLY_1271, // 3
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await client.createOrDeriveApiKey();

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271, // 3 for orders
    funderAddress: DEPOSIT_WALLET,
  });

  const origGet = (tradingClient as any).get.bind(tradingClient);
  (tradingClient as any).get = async (url: string, cfg?: any) => {
    if (url.includes('balance-allowance')) {
      // Force POLY_GNOSIS_SAFE (2) for balance sync
      const base = url.split('?')[0];
      url = `${base}?asset_type=COLLATERAL&signature_type=${sdk.SignatureTypeV2.POLY_GNOSIS_SAFE}`;
    }
    return origGet(url, cfg);
  };

  // 1. Sync with POLY_GNOSIS_SAFE (2)
  console.log('\n--- Syncing balance (POLY_GNOSIS_SAFE=2) ---');
  await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  await new Promise(r => setTimeout(r, 1000));
  const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Balance:', JSON.stringify(bal));

  // 2. Place order with POLY_1271 (3)
  console.log('\n--- Placing order (POLY_1271=3) ---');
  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469'; // Will Reya launch a token by June 30? No
  
  const result = await tradingClient.createAndPostOrder(
    { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
    { tickSize: '0.01', negRisk: false },
    sdk.OrderType.GTC
  );
  console.log('\n🎉 ORDER RESULT:', JSON.stringify(result, null, 2));
}

main().catch(console.error);
