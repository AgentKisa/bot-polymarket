import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const sdk = await import('@polymarket/clob-client-v2');

  // Init with POLY_GNOSIS_SAFE (2)
  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_GNOSIS_SAFE,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await client.createOrDeriveApiKey();
  console.log('API Key:', creds.key);

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_GNOSIS_SAFE,
    funderAddress: DEPOSIT_WALLET,
  });

  // 1. Sync
  console.log('\n--- Syncing balance ---');
  await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });

  // 2. Check balance
  const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Balance:', JSON.stringify(bal));

  // 3. Place order
  console.log('\n--- Placing order ---');
  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  const result = await tradingClient.createAndPostOrder(
    { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
    { tickSize: '0.01', negRisk: false },
    sdk.OrderType.GTC
  );
  console.log('\n🎉 ORDER RESULT:', JSON.stringify(result, null, 2));
}

main().catch(console.error);
