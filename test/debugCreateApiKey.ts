import { ClobClient } from '../src/api/clobClient';
import { config } from '../src/config';

async function runTest(sigType: number) {
  console.log(`\n=== Testing createApiKey with SignatureType = ${sigType} ===`);
  const c = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );
  
  // Override signature type
  (c as any).signatureType = sigType;
  await c.init();
  
  // Actually create a new API key instead of deriving it
  try {
    const creds = await (c as any).sdkClient.createApiKey();
    console.log(`SUCCESS created API key with sigType ${sigType}:`, creds);
    
    // Assign creds and try order
    (c as any).sdkClient.creds = creds;
    const r = await c.createOrder('14415243958941576531782880017887568727143624796169107891989296747585752501254', 'BUY', 0.51, 29);
    console.log(`SUCCESS order with sigType ${sigType}!`, r);
  } catch(e: any) {
    console.error(`FAILED with sigType ${sigType}:`, e.message);
  }
}

async function main() {
  await runTest(2); // POLY_GNOSIS_SAFE
}

main();
