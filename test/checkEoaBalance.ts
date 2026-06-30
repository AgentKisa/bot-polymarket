import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const sdk = await import('@polymarket/clob-client-v2');

  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: 0,
  });
  const creds = await client.createOrDeriveApiKey();

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: 0,
  });

  await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  await new Promise(r => setTimeout(r, 2000));
  const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Balance:', bal);

  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  console.log('Placing order...');
  const result = await tradingClient.createAndPostOrder(
    { tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY },
    { tickSize: '0.01', negRisk: false },
    sdk.OrderType.GTC
  );
  console.log('Order result:', result);
}

main().catch(console.error);
