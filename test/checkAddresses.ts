import { createPublicClient, http } from 'viem';
import { polygon } from 'viem/chains';

async function main() {
  const client = createPublicClient({ chain: polygon, transport: http() });

  const addresses = {
    'MetaMask EOA (from .env)': '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4',
    'Polymarket Deposit (from UI)': '0xC44d87Dc4c8d3f416deB0c41F77F747E4EB11a25',
    'Polymarket Profile (from UI)': '0x09D84f09aD1263d59E819aF0c2E2A6e1180cC85D',
    'New Deposit Wallet': '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71',
  };

  for (const [name, addr] of Object.entries(addresses)) {
    try {
      const balance = await client.getBalance({ address: addr as `0x${string}` });
      const code = await client.getCode({ address: addr as `0x${string}` });
      
      // Get USDC balance
      const usdcBalance = await client.readContract({
        address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', // USDC.e
        abi: [{ name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }],
        functionName: 'balanceOf',
        args: [addr as `0x${string}`]
      });

      console.log(`\n--- ${name} ---`);
      console.log(`Address: ${addr}`);
      console.log(`MATIC: ${(Number(balance) / 1e18).toFixed(4)}`);
      console.log(`USDC: ${(Number(usdcBalance) / 1e6).toFixed(2)}`);
      console.log(`Is Contract: ${!!code && code !== '0x'} (length: ${code?.length || 0})`);
    } catch (e: any) {
      console.log(`Error checking ${addr}: ${e.message}`);
    }
  }
}

main().catch(console.error);
