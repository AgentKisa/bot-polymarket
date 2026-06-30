import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalEnv(name: string, defaultValue: string): string {
  return process.env[name] || defaultValue;
}

export const config = {
  // Polymarket
  polymarket: {
    privateKey: (() => {
      const key = requireEnv('POLYMARKET_PRIVATE_KEY');
      return (key.startsWith('0x') ? key : `0x${key}`) as `0x${string}`;
    })(),
    depositWallet: requireEnv('POLYMARKET_DEPOSIT_WALLET'),
    signatureType: parseInt(optionalEnv('POLYMARKET_SIGNATURE_TYPE', '2'), 10),
    clobHost: 'https://clob.polymarket.com',
    gammaHost: 'https://gamma-api.polymarket.com',
    chainId: 137, // Polygon mainnet
  },

  // Telegram
  telegram: {
    botToken: requireEnv('TELEGRAM_BOT_TOKEN'),
    chatId: requireEnv('TELEGRAM_CHAT_ID'),
  },

  // Risk parameters
  risk: {
    maxInventoryPerMarket: parseFloat(optionalEnv('MAX_INVENTORY_PER_MARKET', '10')),
    maxTotalInventory: parseFloat(optionalEnv('MAX_TOTAL_INVENTORY', '50')),
    orderBookPosition: parseInt(optionalEnv('ORDER_BOOK_POSITION', '3'), 10),
    updateIntervalSec: parseInt(optionalEnv('UPDATE_INTERVAL_SEC', '15'), 10),
    closePositionHoursBeforeEnd: parseInt(optionalEnv('CLOSE_POSITION_HOURS_BEFORE_END', '24'), 10),
  },

  // Timezone and Payout
  timezone: {
    userTimezone: optionalEnv('USER_TIMEZONE', 'Europe/Kiev'),
    alertBeforePayoutHours: parseInt(optionalEnv('ALERT_BEFORE_PAYOUT_HOURS', '4'), 10),
  },

  // Database
  db: {
    path: optionalEnv('DATABASE_PATH', path.join(process.cwd(), 'data', 'bot.db')),
  },
};
