import { ClobClient } from '../src/api/clobClient';
import { config } from '../src/config';

async function main() {
  console.log('=== Testing POLY_1271 (deposit wallet flow) ===');
  console.log(`Private key generates EOA, deposit wallet = ${config.polymarket.depositWallet}`);
  
  const c = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );
  
  await c.init();

  try {
    const r = await c.createOrder(
      '14415243958941576531782880017887568727143624796169107891989296747585752501254',
      'BUY', 0.51, 29
    );
    console.log('SUCCESS!', r);
  } catch(e: any) {
    console.error('FAILED:', e.message);
  }
}

main();
