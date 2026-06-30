/**
 * Test balance API with EOA address and also check the Polymarket docs for correct endpoints
 */
import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import crypto from 'crypto';
import axios from 'axios';

const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

function buildHmac(secret: string, timestamp: number, method: string, requestPath: string, body?: string): string {
  const message = `${timestamp}${method}${requestPath}${body || ''}`;
  const key = Buffer.from(secret, 'base64');
  return crypto.createHmac('sha256', key).update(message).digest('base64');
}

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });
  const sdk = await import('@polymarket/clob-client-v2');

  // Derive API key with POLY_1271
  const client1271 = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds1271 = await client1271.createOrDeriveApiKey();
  
  // Also derive with EOA
  const clientEOA = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.EOA,
  });
  const credsEOA = await clientEOA.createOrDeriveApiKey();

  console.log('POLY_1271 API Key:', creds1271.key);
  console.log('EOA API Key:', credsEOA.key);
  console.log('Same key?', creds1271.key === credsEOA.key);
  console.log('EOA:', account.address);
  console.log('Deposit Wallet:', DEPOSIT_WALLET);

  // Test: GET balance with EOA address using EOA-derived key
  console.log('\n=== GET /balance-allowance, POLY_ADDRESS=EOA, EOA key ===');
  {
    const ts = Math.floor(Date.now() / 1000);
    const path = '/balance-allowance?asset_type=COLLATERAL&signature_type=0';
    const sig = buildHmac(credsEOA.secret, ts, 'GET', path);
    try {
      const resp = await axios.get(`https://clob.polymarket.com${path}`, {
        headers: {
          'POLY_ADDRESS': account.address,
          'POLY_SIGNATURE': sig,
          'POLY_TIMESTAMP': `${ts}`,
          'POLY_API_KEY': credsEOA.key,
          'POLY_PASSPHRASE': credsEOA.passphrase,
        },
      });
      console.log('OK:', resp.status, JSON.stringify(resp.data));
    } catch (e: any) {
      console.log('ERR:', e.response?.status, JSON.stringify(e.response?.data));
    }
  }

  // Test: GET balance with DEPOSIT_WALLET address using EOA-derived key
  console.log('\n=== GET /balance-allowance, POLY_ADDRESS=DEPOSIT_WALLET, EOA key ===');
  {
    const ts = Math.floor(Date.now() / 1000);
    const path = '/balance-allowance?asset_type=COLLATERAL&signature_type=3';
    const sig = buildHmac(credsEOA.secret, ts, 'GET', path);
    try {
      const resp = await axios.get(`https://clob.polymarket.com${path}`, {
        headers: {
          'POLY_ADDRESS': DEPOSIT_WALLET,
          'POLY_SIGNATURE': sig,
          'POLY_TIMESTAMP': `${ts}`,
          'POLY_API_KEY': credsEOA.key,
          'POLY_PASSPHRASE': credsEOA.passphrase,
        },
      });
      console.log('OK:', resp.status, JSON.stringify(resp.data));
    } catch (e: any) {
      console.log('ERR:', e.response?.status, JSON.stringify(e.response?.data));
    }
  }
  
  // Test: updateBalanceAllowance via SDK with EOA key + POLY_1271 sigtype
  console.log('\n=== SDK updateBalanceAllowance (POLY_1271 client) ===');
  {
    const tradingClient = new sdk.ClobClient({
      host: 'https://clob.polymarket.com',
      chain: 137,
      signer: signer as any,
      creds: creds1271,
      signatureType: sdk.SignatureTypeV2.POLY_1271,
      funderAddress: DEPOSIT_WALLET,
    });
    try {
      const result = await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Sync result:', JSON.stringify(result));
    } catch (e: any) {
      console.log('Sync error:', e.message);
    }
    
    try {
      const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Balance:', JSON.stringify(bal));
    } catch (e: any) {
      console.log('Balance error:', e.message);
    }
  }

  // Test: updateBalanceAllowance via SDK with EOA-only client
  console.log('\n=== SDK updateBalanceAllowance (EOA client, no funderAddress) ===');
  {
    const eClient = new sdk.ClobClient({
      host: 'https://clob.polymarket.com',
      chain: 137,
      signer: signer as any,
      creds: credsEOA,
      signatureType: sdk.SignatureTypeV2.EOA,
    });
    try {
      const result = await eClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Sync result:', JSON.stringify(result));
    } catch (e: any) {
      console.log('Sync error:', e.message);
    }
    
    try {
      const bal = await eClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Balance:', JSON.stringify(bal));
    } catch (e: any) {
      console.log('Balance error:', e.message);
    }
  }
}

main().catch(console.error);
