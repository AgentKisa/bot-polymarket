import { config } from './config';
import { logger } from './utils/logger';
import { initDatabase, closeDatabase } from './db/database';
import { ClobClient } from './api/clobClient';
import { GammaClient } from './api/gammaClient';
import { PortfolioManager } from './core/PortfolioManager';
import { TelegramBot } from './bot/telegramBot';
import cron from 'node-cron';

let telegramBot: TelegramBot;
let portfolioManager: PortfolioManager;
let isShuttingDown = false;

async function main() {
  logger.info('========================================');
  logger.info('  Polymarket Market-Making Bot Starting');
  logger.info('========================================');

  // 1. Initialize database
  initDatabase(config.db.path);

  // 2. Initialize API clients
  const gammaClient = new GammaClient(config.polymarket.gammaHost);

  const clobClient = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );

  // Initialize CLOB client (derive API keys)
  logger.info('Initializing CLOB client...');
  await clobClient.init();
  logger.info('CLOB client ready');

  // 3. Create portfolio manager
  let tgBot: TelegramBot;

  portfolioManager = new PortfolioManager(
    clobClient,
    gammaClient,
    {
      sendTelegramMessage: async (text: string, inlineButtons?: Array<{text: string, callbackData: string}>) => {
        if (tgBot) {
          await tgBot.sendMessage(text, inlineButtons);
        }
      },
    }
  );

  // 4. Create and start Telegram bot
  tgBot = new TelegramBot(gammaClient, portfolioManager, clobClient);
  telegramBot = tgBot;

  // 5. Restore active markets from DB (after restart)
  const restored = await portfolioManager.restoreActiveMarkets();
  if (restored > 0) {
    logger.info(`Restored ${restored} active markets from database`);
    await tgBot.sendMessage(`🔄 Бот перезапущен. Восстановлено рынков: ${restored}`);
  }

  // 6. Setup daily report cron is now handled by PortfolioManager
  // We can remove it from here since PortfolioManager handles it

  // 7. Start the Telegram bot
  await tgBot.start();

  // 8. Send startup notification
  await tgBot.sendMessage(
    `🟢 Бот запущен!\n` +
    `⏰ ${new Date().toLocaleString('ru-RU')}\n` +
    `📊 Активных рынков: ${portfolioManager.getActiveCount()}\n` +
    `Отправь ссылку на событие Polymarket чтобы начать.`
  );

  logger.info('Bot is running. Press Ctrl+C to stop.');
}

/**
 * Graceful shutdown handler
 */
async function gracefulShutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info(`Received ${signal}. Starting graceful shutdown...`);

  try {
    // 1. Notify via Telegram
    if (telegramBot) {
      await telegramBot.sendMessage('🔴 Бот останавливается... Отменяю все ордера.');
    }

    // 2. Stop all markets and cancel orders
    if (portfolioManager) {
      await portfolioManager.shutdown();
    }

    // 3. Stop Telegram bot
    if (telegramBot) {
      await telegramBot.sendMessage('🔴 Бот остановлен. Все ордера отменены.');
      await telegramBot.stop();
    }

    // 4. Close database
    closeDatabase();

    logger.info('Graceful shutdown complete');
  } catch (error) {
    logger.error(`Error during shutdown: ${(error as Error).message}`);
  }

  process.exit(0);
}

// Register shutdown handlers
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception:', error);
  gracefulShutdown('uncaughtException');
});
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection:', reason);
});

// Start the bot
main().catch((error) => {
  logger.error('Fatal error:', error);
  process.exit(1);
});
