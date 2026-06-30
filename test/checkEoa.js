const { privateKeyToAccount } = require('viem/accounts');
require('dotenv').config();
const pkey = process.env.POLYMARKET_PRIVATE_KEY;
if (!pkey) {
  console.error("Missing POLYMARKET_PRIVATE_KEY in .env");
  process.exit(1);
}
const key = pkey.startsWith('0x') ? pkey : `0x${pkey}`;
console.log(privateKeyToAccount(key).address);
