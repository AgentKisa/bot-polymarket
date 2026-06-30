import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

async function main() {
  const sdk = await import('@polymarket/clob-client-v2');
  const { ClobClient: SdkClobClient, SignatureTypeV2 } = sdk;

  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  const depositWallet = config.polymarket.depositWallet;

  require('dotenv').config();
  const apiKey = process.env.POLYMARKET_API_KEY;
  const apiSecret = process.env.POLYMARKET_API_SECRET;
  const apiPassphrase = process.env.POLYMARKET_API_PASSPHRASE;

  if (!apiKey || !apiSecret || !apiPassphrase) {
    console.error("Missing Polymarket API credentials in .env");
    process.exit(1);
  }

  // Create client WITH creds to check API keys
  const client = new SdkClobClient({
    host: config.polymarket.clobHost,
    chain: config.polymarket.chainId,
    signer: signer as any,
    creds: {
      key: apiKey,
      secret: apiSecret,
      passphrase: apiPassphrase,
    },
    signatureType: SignatureTypeV2.POLY_1271,
    funderAddress: depositWallet,
  });

  const keys = await client.getApiKeys();
  console.log('API Keys:', JSON.stringify(keys, null, 2));
}

main().catch(console.error);
