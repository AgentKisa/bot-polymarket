const { RelayClient } = require('@polymarket/builder-relayer-client');
const client = new RelayClient('https://relayer-v2.polymarket.com', 137, { getAddress: () => '0x40ee78B6487C2D001C6558a7816668dbfb5b10D4' });
client.deriveDepositWalletAddress().then((address) => {
  console.log('Deposit Wallet:', address);
  process.exit(0);
});
