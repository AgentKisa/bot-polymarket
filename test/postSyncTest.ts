import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import axios from 'axios';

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

  const tradingClient = new sdk.ClobClient({ host: 'https://clob.polymarket.com', chain: 137, signer: signer as any, creds });
  try {
    const endpoint = '/balance-allowance/update';
    const body = { maker: DEPOSIT_WALLET, funder_address: DEPOSIT_WALLET, signature_type: 3, asset_type: 'COLLATERAL' };
    
    console.log('Sending POST /balance-allowance/update...');
    const res = await (tradingClient as any).post(`https://clob.polymarket.com${endpoint}`, body);
    console.log('POST Sync Result:', res);
  } catch (e: any) {
    console.log('POST Sync Error:', e.response?.data || e.message);
  }
}

main();
