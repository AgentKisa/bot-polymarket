import { createPublicClient, http } from 'viem';
import { polygon } from 'viem/chains';

async function main() {
  const client = createPublicClient({ chain: polygon, transport: http() });

  const addresses = {
    'Polymarket Deposit (from UI)': '0xC44d87Dc4c8d3f416deB0c41F77F747E4EB11a25',
    'Polymarket Profile (from UI)': '0x09d84f09ad1263d59e819af0c2e2a6e1180cc85d',
    'New Deposit Wallet': '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71',
    'Deposit Wallet (.env)': '0x09D894AA771946F855DD4899E01c42787DF8C85d',
  };

  const tokens = {
    'USDC.e': '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174',
    'USDC (Native)': '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
  };

  for (const [name, addr] of Object.entries(addresses)) {
    console.log(`\n--- ${name} ---`);
    for (const [tokenName, tokenAddr] of Object.entries(tokens)) {
      try {
        const bal = await client.readContract({
          address: tokenAddr as `0x${string}`,
          abi: [{ name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }],
          functionName: 'balanceOf',
          args: [addr as `0x${string}`]
        });
        console.log(`${tokenName}: ${(Number(bal) / 1e6).toFixed(2)}`);
      } catch (e: any) {
        console.log(`Error checking ${tokenName} for ${addr}: ${e.message}`);
      }
    }
  }
}

main().catch(console.error);
