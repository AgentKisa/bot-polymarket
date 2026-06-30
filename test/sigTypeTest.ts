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
  
  // Test multiple signature types
  const sigTypes = [0, 1, 2, 3];
  
  for (const sigType of sigTypes) {
    console.log(`\n=== Testing signature_type=${sigType} ===`);
    
    (tradingClient as any).get = async (url: string, cfg?: any) => {
      if (url.includes('balance-allowance')) {
        // Strip out existing params and force our sigType
        const base = url.split('?')[0];
        url = `${base}?asset_type=COLLATERAL&signature_type=${sigType}`;
      }
      return origGet(url, cfg);
    };

    console.log(`Syncing balance for sig_type=${sigType}...`);
    try {
      const syncResult = await tradingClient.updateBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Sync result:', syncResult);
    } catch (e: any) {
      console.log('Sync error:', e.message || e);
    }

    // Wait a bit
    await new Promise(r => setTimeout(r, 1000));

    try {
      const bal = await tradingClient.getBalanceAllowance({ asset_type: sdk.AssetType.COLLATERAL });
      console.log('Balance:', JSON.stringify(bal));
    } catch (e: any) {
      console.log('Balance error:', e.message || e);
    }
  }
}

main().catch(console.error);
