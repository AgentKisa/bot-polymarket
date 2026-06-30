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

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  const tokenId = '110145576330683874546785482966857129946771431353080362535716198231163162381469';
  
  // 1. Generate the order via order builder
  const order = await tradingClient.createOrder({ tokenID: tokenId, price: 0.11, size: 20, side: sdk.Side.BUY });
  console.log('Order generated:', JSON.stringify(order, null, 2));

  // 2. See what order_to_json does (if we can)
  const origPost = (tradingClient as any).post.bind(tradingClient);
  (tradingClient as any).post = async (url: string, data: any, cfg?: any) => {
    if (url.includes('order')) {
      console.log('POST payload:', typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    }
    return origPost(url, data, cfg);
  };

  const result = await tradingClient.postOrder(order, sdk.OrderType.GTC);
  console.log('\n🎉 ORDER RESULT:', JSON.stringify(result, null, 2));
}

main().catch(console.error);
