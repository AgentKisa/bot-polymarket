import { ClobClient } from '../src/api/clobClient';
import { config } from '../src/config';
import { Wallet } from 'ethers';
import axios from 'axios';
const { createL1Headers } = require('@polymarket/clob-client-v2');

async function main() {
  const signer = new Wallet(config.polymarket.privateKey);

  const ts = Math.floor(Date.now() / 1e3);
  const nonce = 0;
  
  const proxyAddress = config.polymarket.depositWallet;
  console.log('Signing L1 header for proxy:', proxyAddress);
  
  const headers = await createL1Headers(signer, config.polymarket.chainId, nonce, ts, proxyAddress);

  try {
    console.log('Creating API key for Proxy...');
    const res = await axios.post(`${config.polymarket.clobHost}/auth/api-key`, undefined, { headers });
    console.log('Created!', res.data);
    
    // Now try to place an order using this API key!
    const c = new ClobClient(
      config.polymarket.clobHost,
      config.polymarket.chainId,
      config.polymarket.privateKey,
      config.polymarket.depositWallet
    );
    config.polymarket.signatureType = 1;
    (c as any).signatureType = 1;
    await c.init();
    
    (c as any).sdkClient.creds = {
      key: res.data.apiKey,
      secret: res.data.secret,
      passphrase: res.data.passphrase,
    };
    (c as any).sdkClient.signatureType = 1;

    const r = await c.createOrder('14415243958941576531782880017887568727143624796169107891989296747585752501254', 'BUY', 0.51, 29);
    console.log(`SUCCESS order!`, r);
  } catch(e: any) {
    console.error('FAILED:', e.message);
    if (e.response) console.error(e.response.data);
  }
}

main();
