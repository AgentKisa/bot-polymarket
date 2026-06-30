/**
 * Test balance sync with funder_address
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

  const tradingClient = new sdk.ClobClient({
    host: 'https://clob.polymarket.com',
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.POLY_1271,
    funderAddress: DEPOSIT_WALLET,
  });

  const origGet = (tradingClient as any).get.bind(tradingClient);
  (tradingClient as any).get = async (url: string, cfg?: any) => {
    if (url.includes('balance-allowance')) {
      // Append funder_address to the URL query string
      const sep = url.includes('?') ? '&' : '?';
      url = `${url}${sep}funder_address=${DEPOSIT_WALLET}&funder=${DEPOSIT_WALLET}&maker=${DEPOSIT_WALLET}`;
      console.log(`  Patched GET: ${url}`);
    }
    return origGet(url, cfg);
  };

  console.log('\n--- Syncing balance ---');
  const syncResult = await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Sync:', JSON.stringify(syncResult));

  console.log('\n--- Get balance ---');
  const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
  console.log('Balance:', JSON.stringify(bal));
}

main().catch(console.error);
