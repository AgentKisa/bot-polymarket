import { ClobClient } from '../src/api/clobClient';

async function main() {
  const client = new ClobClient();
  await client.init();
  
  const balance = await client.getBalance();
  console.log('Balance:', balance);
}

main().catch(console.error);
