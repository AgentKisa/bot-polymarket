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
    signatureType: sdk.SignatureTypeV2.POLY_GNOSIS_SAFE, // 2
    funderAddress: DEPOSIT_WALLET,
  });

  // Intercept post() to modify the order JSON before sending it!
  const origPost = (tradingClient as any).post.bind(tradingClient);
  (tradingClient as any).post = async (url: string, data: any, config?: any) => {
    if (url.includes('order')) {
      console.log('Original order JSON:', JSON.stringify(data, null, 2));
      
      // If data is a string (serialized), parse it
      let parsed = data;
      if (typeof data === 'string') parsed = JSON.parse(data);
      else if (data.data) parsed = JSON.parse(data.data); // sometimes axios does this
      
      // Let's just modify the generated order via orderBuilder instead!
    }
    return origPost(url, data, config);
  };
}

main();
