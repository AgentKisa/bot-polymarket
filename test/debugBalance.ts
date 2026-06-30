import { config } from '../src/config';
import { createWalletClient, http, createPublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

async function main() {
  const sdk = await import('@polymarket/clob-client-v2');
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  // 1. Derive API key
  const tempClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.EOA,
    funderAddress: DEPOSIT_WALLET,
  });
  const creds = await tempClient.createOrDeriveApiKey();

  // 2. Create trading client
  const client = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  // Intercept GET to see headers
  const origGet = (client as any).get.bind(client);
  (client as any).get = async (url: string, cfg?: any) => {
    if (cfg?.headers?.POLY_ADDRESS) {
      cfg.headers.POLY_ADDRESS = DEPOSIT_WALLET;
    }
    return origGet(url, cfg);
  };
  
  const origPost = (client as any).post.bind(client);
  (client as any).post = async (url: string, cfg?: any) => {
    if (cfg?.headers?.POLY_ADDRESS) {
      cfg.headers.POLY_ADDRESS = DEPOSIT_WALLET;
    }
    return origPost(url, cfg);
  };

  // 3. Sync balance
  try {
    const syncRes = await client.updateBalanceAllowance({
      asset_type: sdk.AssetType.COLLATERAL,
    });
    console.log('Sync Result:', syncRes);
  } catch (e: any) {
    console.log('Sync Error:', e.message);
  }

  // 4. Get balance
  try {
    const bal = await client.getBalanceAllowance({
      asset_type: sdk.AssetType.COLLATERAL,
    });
    console.log('\n--- API Balance ---');
    console.log(bal);
  } catch (e: any) {
    console.log('Balance Error:', e.message);
  }
}

main().catch(console.error);
