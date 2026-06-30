import { ClobClient } from '../src/api/clobClient';
import { config } from '../src/config';

async function run() {
  const c = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );
  await c.init();
  try {
    const allowance = await (c as any).sdkClient.getAllowance();
    console.log('Allowance:', allowance);
    const balance = await (c as any).sdkClient.getCollateral();
    console.log('Collateral balance:', balance);
  } catch(e: any) {
    console.error('Error caught:', e.message);
  }
  process.exit(0);
}
run();
