import { ClobClient } from '../src/api/clobClient';
import { config } from '../src/config';
import { createWalletClient, http } from 'viem';
import { polygon } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

async function main() {
  const c = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );
  
  (c as any).signatureType = 1;
  config.polymarket.signatureType = 1;
  await c.init();
  
  const sdk = (c as any).sdkClient;
  
  // Patch post
  const originalPost = sdk.post.bind(sdk);
  sdk.post = async function(url: string, configObj: any) {
    if (configObj && configObj.headers && configObj.headers['POLY_ADDRESS']) {
      console.log('Original POLY_ADDRESS:', configObj.headers['POLY_ADDRESS']);
      configObj.headers['POLY_ADDRESS'] = config.polymarket.depositWallet;
      console.log('Overridden POLY_ADDRESS:', configObj.headers['POLY_ADDRESS']);
    }
    return originalPost(url, configObj);
  };

  try {
    const r = await c.createOrder('14415243958941576531782880017887568727143624796169107891989296747585752501254', 'BUY', 0.51, 29);
    console.log(`SUCCESS order!`, r);
  } catch(e: any) {
    console.error('FAILED:', e.message);
  }
}

main();
