import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';

async function main() {
  const sdk = await import('@polymarket/clob-client-v2');
  const { ClobClient: SdkClobClient, SignatureTypeV2, Side, OrderType } = sdk;

  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  const depositWallet = config.polymarket.depositWallet;
  console.log('EOA:', account.address);
  console.log('Deposit Wallet:', depositWallet);

  // Create client with funderAddress to create API key for deposit wallet
  const client = new SdkClobClient({
    host: config.polymarket.clobHost,
    chain: config.polymarket.chainId,
    signer: signer as any,
    signatureType: SignatureTypeV2.POLY_1271,
    funderAddress: depositWallet,
  });

  // Try creating with nonce=1 (new key)
  console.log('\n--- Creating new API key with nonce=1 ---');
  try {
    const creds1 = await client.createApiKey(1);
    console.log('New API Key (nonce=1):', creds1.key);
    
    // Now test order with this new key
    const tradingClient = new SdkClobClient({
      host: config.polymarket.clobHost,
      chain: config.polymarket.chainId,
      signer: signer as any,
      creds: creds1,
      signatureType: SignatureTypeV2.POLY_1271,
      funderAddress: depositWallet,
    });

    const result = await tradingClient.createAndPostOrder(
      { tokenID: '14415243958941576531782880017887568727143624796169107891989296747585752501254', price: 0.51, size: 29, side: Side.BUY },
      { tickSize: '0.01', negRisk: false },
      OrderType.GTC
    );
    console.log('Order result:', JSON.stringify(result, null, 2));
  } catch(e: any) {
    console.error('FAILED:', e.message);
    if (e.response?.data) console.error('Response:', e.response.data);
  }
}

main().catch(console.error);
