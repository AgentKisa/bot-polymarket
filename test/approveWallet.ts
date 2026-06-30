import { RelayClient } from '@polymarket/builder-relayer-client';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { config } from '../src/config';

const DEPOSIT_WALLET = '0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71';

async function main() {
  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({ account, chain: polygon, transport: http() });

  const relayClient = new RelayClient(
    'https://relayer-v2.polymarket.com',
    137,
    signer as any
  );

  // Patch headers
  const origSend = (relayClient as any).send.bind(relayClient);
  (relayClient as any).send = async (path: string, method: string, options?: any) => {
    const opts = options || {};
    opts.headers = {
      ...(opts.headers || {}),
      'RELAYER_API_KEY': '019e8e03-4a4e-7d9c-a555-2efced926057',
      'RELAYER_API_KEY_ADDRESS': account.address,
    };
    return origSend(path, method, opts);
  };

  console.log('--- Approving trading contracts ---');
  try {
    const sdkModule = (await import('@polymarket/builder-signing-sdk')) as any;
    const BuilderSigningSdk = sdkModule.default || sdkModule.BuilderSigningSdk;
    // Note: older versions might just export it directly or as default.
    // If it's the class itself exported as default:
    const sdk = new (BuilderSigningSdk as any)('https://relayer-v2.polymarket.com', 137);

    const deadline = Math.floor(Date.now() / 1000 + 600).toString();
    const calls = await sdk.buildApproveTradingCalls();

    console.log(`Submitting batch approval (${calls.length} calls)...`);
    const resp = await relayClient.executeDepositWalletBatch(
      calls as any,
      DEPOSIT_WALLET,
      deadline
    );

    console.log('Batch approval submitted. Wait for confirmation...');
    await resp.wait();
    console.log('✅ Approvals successful!');
  } catch (e: any) {
    console.log('Error:', e.message);
    if (e.response?.data) console.log(JSON.stringify(e.response.data, null, 2));
  }
}

main().catch(console.error);
