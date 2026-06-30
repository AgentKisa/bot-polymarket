import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const PROXY_WALLET = '0x09D894AA771946F855DD4899E01c42787DF8C85d';
const ORDER_ID = '0x15c74914ec685045db224b5282724d4c4a10d446e43fb66b75876c78f73af668';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const sdk = await import('@polymarket/clob-client-v2');

  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_GNOSIS_SAFE,
    funderAddress: PROXY_WALLET,
  });
  const creds = await client.createOrDeriveApiKey();
  console.log('Test script creds:', creds);

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_GNOSIS_SAFE,
    funderAddress: PROXY_WALLET,
  });

  // Try cancelAll first
  console.log('Running cancelAll...');
  try {
    const res = await tradingClient.cancelAll();
    console.log('cancelAll result:', res);
  } catch (e: any) {
    console.error('cancelAll error:', e.message);
  }

  // Try cancelOrder directly
  console.log('Running cancelOrder for', ORDER_ID);
  try {
    const res = await tradingClient.cancelOrder({ orderID: ORDER_ID });
    console.log('cancelOrder result:', res);
  } catch (e: any) {
    console.error('cancelOrder error:', e.message);
  }
}

main().catch(console.error);
