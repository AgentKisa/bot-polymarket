import { ClobClient } from '../api/clobClient';
import { GammaClient, ParsedMarketInfo } from '../api/gammaClient';
import { OrderManager } from './OrderManager';
import { InventoryTracker } from './InventoryTracker';
import { MarketWorker, MarketWorkerCallbacks } from './MarketWorker';
import { RiskManager, AutoStopReason } from '../risk/RiskManager';
import {
  insertMarket, getMarket, getActiveMarkets, getClosedMarkets,
  getAllMarkets, updateMarketState, logEvent, getInventory, DbMarket
} from '../db/database';
import { config } from '../config';
import { logger } from '../utils/logger';
import { formatCents, formatDollars, roundToTick } from '../utils/math';
import * as cron from 'node-cron';

export interface PortfolioCallbacks {
  sendTelegramMessage: (text: string, inlineButtons?: Array<{text: string, callbackData: string}>) => Promise<void>;
}

export class PortfolioManager {
  private clobClient: ClobClient;
  private gammaClient: GammaClient;
  private orderManager: OrderManager;
  private inventoryTracker: InventoryTracker;
  private riskManager: RiskManager;
  private workers: Map<string, MarketWorker> = new Map();
  private callbacks: PortfolioCallbacks;

  constructor(
    clobClient: ClobClient,
    gammaClient: GammaClient,
    callbacks: PortfolioCallbacks
  ) {
    this.clobClient = clobClient;
    this.gammaClient = gammaClient;
    this.orderManager = new OrderManager(clobClient);
    this.inventoryTracker = new InventoryTracker();
    this.riskManager = new RiskManager(this.inventoryTracker);
    this.callbacks = callbacks;
    this.setupCronJobs();
  }

  private setupCronJobs(): void {
    const userTz = config.timezone.userTimezone;
    const alertHourUtc = 24 - config.timezone.alertBeforePayoutHours;

    // Heartbeat every day at 09:00 local time
    cron.schedule('0 9 * * *', async () => {
      await this.sendDailyHeartbeat();
    }, {
      timezone: userTz
    });

    // Payout progress warning before midnight UTC
    cron.schedule(`0 ${alertHourUtc} * * *`, async () => {
      await this.checkProgressWarning();
    }, {
      timezone: 'UTC'
    });

    // Payout notification at exactly 00:00 UTC
    cron.schedule('0 0 * * *', async () => {
      await this.sendPayoutNotification();
    }, {
      timezone: 'UTC'
    });

    // Check reward rates drop
    cron.schedule('0 10 * * *', async () => {
      await this.checkRewardsDrop();
    }, {
      timezone: userTz
    });
  }

  private async sendDailyHeartbeat(): Promise<void> {
    const activeMarkets = getActiveMarkets();
    const totalRewards = activeMarkets.reduce((sum, m) => sum + (m.reward_rate || 0), 0);
    let executedOrders = 0; // We don't store total executed orders globally right now, but we have realized_pnl
    let totalPnl = 0;
    
    let attentionNeeded = '';

    for (const m of activeMarkets) {
      const inv = getInventory(m.id);
      totalPnl += inv.realized_pnl;
      
      const mid = m.last_mid || 0.5;
      const imbalance = Math.abs(inv.yes_tokens) * mid;
      if (imbalance > 5) {
        attentionNeeded += `  - Рынок ${m.name.substring(0, 20)}...: позиция накопилась ${formatDollars(imbalance)}\n`;
      }
    }

    let balance = 0;
    try {
      const bal = await this.clobClient.getBalanceAllowance();
      balance = bal.balance;
    } catch {}

    let msg = `📊 Отчёт за вчера:\n` +
      `  Заработано/PnL: ${formatDollars(totalPnl)}\n` +
      `  Ожидаемые награды: ~${totalRewards} USDC/день\n` +
      `  Активных рынков: ${activeMarkets.length}\n` +
      `  Баланс: ${formatDollars(balance)}\n\n`;

    if (attentionNeeded) {
      msg += `⚠️ Требуют внимания:\n${attentionNeeded}`;
    }

    await this.callbacks.sendTelegramMessage(msg);
  }

  private async checkRewardsDrop(): Promise<void> {
    const activeMarkets = getActiveMarkets();
    for (const m of activeMarkets) {
      try {
        const gammaMarket = await this.gammaClient.getMarketByConditionId(m.condition_id);
        if (gammaMarket) {
          const currentRate = gammaMarket.rewardsRate || 0;
          const initialRate = m.reward_rate || 0;

          if (currentRate === 0 && initialRate > 0) {
            await this.callbacks.sendTelegramMessage(
              `🚫 Рынок ${m.name}:\nнаграды исчезли\nЧто делаем?`,
              [
                { text: 'Выйти из рынка', callbackData: `stop_${m.id.substring(0, 32)}` },
                { text: 'Продолжать без наград', callbackData: 'ignore_alert' }
              ]
            );
          } else if (initialRate > 0 && currentRate < initialRate * 0.5) {
            await this.callbacks.sendTelegramMessage(
              `⚠️ Рынок ${m.name}:\nнаграды упали с ${initialRate} до ${currentRate}/день\nЧто делаем?`,
              [
                { text: 'Продолжать', callbackData: 'ignore_alert' },
                { text: 'Остановить', callbackData: `stop_${m.id.substring(0, 32)}` }
              ]
            );
          }
        }
      } catch (e) {
        logger.error(`Error checking rewards drop for ${m.id}: ${(e as Error).message}`);
      }
    }
  }

  private async checkProgressWarning(): Promise<void> {
    try {
      const today = new Date().toISOString().split('T')[0]; // UTC date
      const res = await this.clobClient.getTotalEarningsForUserForDay(today);
      if (res && res.length > 0) {
        const earningsCents = parseFloat(res[0].total_earnings || '0');
        const earningsDollars = earningsCents / 100;
        
        if (earningsDollars < 1) {
          const missing = (1 - earningsDollars).toFixed(2);
          const alertHours = config.timezone.alertBeforePayoutHours;
          await this.callbacks.sendTelegramMessage(
            `⚠️ Накоплено за сегодня: **$${earningsDollars.toFixed(2)}**\n` +
            `До выплаты не хватает $${missing}.\n` +
            `Выплата наград через ${alertHours} ч.\n\n` +
            `Может не хватить до $1. Награды сгорят!\n` +
            `Возможно стоит добавить капитал или переключиться на более активный рынок.`
          );
        }
      }
    } catch (e) {
      logger.error(`Failed to check progress warning: ${(e as Error).message}`);
    }
  }

  private async sendPayoutNotification(): Promise<void> {
    try {
      // Get earnings for the previous day since it's 00:00 UTC now
      const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
      const res = await this.clobClient.getTotalEarningsForUserForDay(yesterday);
      if (res && res.length > 0) {
        const earningsCents = parseFloat(res[0].total_earnings || '0');
        const earningsDollars = earningsCents / 100;
        if (earningsDollars >= 1) {
          await this.callbacks.sendTelegramMessage(`💰 Награды выплачены: **$${earningsDollars.toFixed(2)}**`);
        } else {
          await this.callbacks.sendTelegramMessage(`❌ Выплата не состоялась (заработано $${earningsDollars.toFixed(2)} < $1)`);
        }
      }
    } catch (e) {
      logger.error(`Failed to send payout notification: ${(e as Error).message}`);
    }
  }

  /**
   * Create worker callbacks that send Telegram notifications
   */
  private createWorkerCallbacks(): MarketWorkerCallbacks {
    return {
      onOrderFilled: async (marketId, side, size, price, marketName) => {
        const msg = `✅ Ордер исполнен!\n` +
          `📊 ${marketName}\n` +
          `${side === 'BUY' ? '🟢' : '🔴'} ${side} ${size} @ ${formatCents(price)}\n` +
          `💰 Сумма: ${formatDollars(size * price)}`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onAutoStop: async (marketId, reason, message, marketName) => {
        const inv = getInventory(marketId);
        const msg = `🛑 Автостоп!\n` +
          `📊 ${marketName}\n` +
          `Причина: ${message}\n` +
          `📦 Позиция: ${inv.yes_tokens.toFixed(2)} токенов\n` +
          `💰 Реализованный PnL: ${formatDollars(inv.realized_pnl)}`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onRebalance: async (marketId, oldMid, newMid, marketName) => {
        const msg = `🔄 Ребаланс ордеров\n` +
          `📊 ${marketName}\n` +
          `Mid: ${formatCents(oldMid)} → ${formatCents(newMid)}`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onInventoryAlert: async (marketId, imbalance, marketName) => {
        const msg = `⚠️ Накопилась позиция!\n` +
          `📊 ${marketName}\n` +
          `📦 Дисбаланс: ${formatDollars(imbalance)}\n` +
          `Включен skew для снижения позиции`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onError: async (marketId, error, marketName) => {
        const msg = `❌ Ошибка на рынке\n` +
          `📊 ${marketName}\n` +
          `${error}`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onSharpPriceMove: async (marketId, oldMid, newMid, marketName) => {
        const msg = `⚡ Резкое движение цены!\n` +
          `📊 ${marketName}\n` +
          `Mid: ${formatCents(oldMid)} → ${formatCents(newMid)}\n` +
          `Возможен инсайд. Будьте осторожны.`;
        await this.callbacks.sendTelegramMessage(msg);
      },

      onTightSpread: async (marketId, spread, marketName) => {
        // Optional: comment out if it spams too much
        // const msg = `🧊 Спред сузился до 1 тика!\n` +
        //  `📊 ${marketName}\n` +
        //  `Маркет-мейкинг может быть невыгоден.`;
        // await this.callbacks.sendTelegramMessage(msg);
      },

      onHighCompetition: async (marketId, secondPosSize, marketName) => {
        const msg = `🔥 Конкуренция высокая!\n` +
          `📊 ${marketName}\n` +
          `На 2-й позиции стоит ${secondPosSize.toFixed(0)} токенов.\n` +
          `Твой % наград будет маленьким.`;
        await this.callbacks.sendTelegramMessage(msg, [
          { text: 'Остановить', callbackData: `stop_${marketId.substring(0, 32)}` },
          { text: 'Продолжать', callbackData: 'ignore_alert' }
        ]);
      },
    };
  }

  /**
   * Add and start a new market
   */
  async addMarket(
    marketInfo: ParsedMarketInfo,
    userSide: 'YES' | 'NO',
    amount: number,
    days: number,
    targetPosition: number = 2
  ): Promise<{ success: boolean; buyPrice?: number; sellPrice?: number; error?: string; competitiveness?: number }> {
    const marketId = marketInfo.conditionId;

    // Check if already tracking
    const existing = getMarket(marketId);
    if (existing && existing.state !== 'CLOSED') {
      return { success: false, error: 'Этот рынок уже отслеживается' };
    }

    // Get current order book to validate
    const tokenId = userSide === 'YES' ? marketInfo.tokenIdYes : marketInfo.tokenIdNo;
    let book;
    try {
      book = await this.clobClient.getOrderBook(tokenId);
    } catch (error) {
      return { success: false, error: `Не удалось получить книгу ордеров: ${(error as Error).message}` };
    }

    const mid = roundToTick(book.mid);

    // Get balance
    let balance = -1;
    try {
      const bal = await this.clobClient.getBalanceAllowance();
      balance = bal.balance;
    } catch {
      // Can't check balance - proceed anyway
    }

    // Validate
    const validation = this.riskManager.validateMarket(
      marketInfo.rewardsRate,
      marketInfo.endDate,
      mid,
      balance,
      marketInfo.rewardsMinSize,
      amount,
      marketInfo.acceptingOrders,
      marketInfo.enableOrderBook,
      marketInfo.restricted,
      marketInfo.negRisk
    );

    if (!validation.valid) {
      return { success: false, error: validation.reason };
    }

    // Save to DB
    const now = new Date();
    const endsAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    insertMarket({
      id: marketId,
      condition_id: marketInfo.conditionId,
      token_id_yes: marketInfo.tokenIdYes,
      token_id_no: marketInfo.tokenIdNo,
      name: marketInfo.question,
      user_side: userSide,
      amount,
      days,
      started_at: now.toISOString(),
      ends_at: endsAt.toISOString(),
      state: 'PENDING',
      max_spread: marketInfo.rewardsMaxSpread || 0.04,
      min_size: marketInfo.rewardsMinSize || 5,
      reward_rate: marketInfo.rewardsRate,
      neg_risk: marketInfo.negRisk,
      tick_size: marketInfo.tickSize,
      target_position: targetPosition,
    });

    logEvent(marketId, 'MARKET_ADDED', {
      name: marketInfo.question,
      side: userSide,
      amount,
      days,
    });

    // Create and start worker
    const worker = new MarketWorker(
      this.clobClient,
      this.gammaClient,
      this.orderManager,
      this.inventoryTracker,
      this.riskManager,
      this.createWorkerCallbacks()
    );

    this.workers.set(marketId, worker);
    const result = await worker.start(marketId);

    if (!result.success) {
      this.workers.delete(marketId);
    }

    return {
      ...result,
      competitiveness: marketInfo.marketCompetitiveness
    };
  }

  /**
   * Check if depth is high (to warn user before adding market)
   */
  async checkDepthWarning(tokenId: string, targetPosition: number = 2): Promise<{ isHigh: boolean; size: number }> {
    try {
      const book = await this.clobClient.getOrderBook(tokenId);
      const targetPos = targetPosition - 1; // e.g. 1
      const bidSize = book.bids.length > targetPos ? book.bids[targetPos].size : 0;
      const askSize = book.asks.length > targetPos ? book.asks[targetPos].size : 0;
      const maxCompetition = Math.max(bidSize, askSize);
      return { isHigh: maxCompetition > 5000, size: maxCompetition };
    } catch {
      return { isHigh: false, size: 0 };
    }
  }

  /**
   * Stop a specific market
   */
  async stopMarket(marketIdOrPrefix: string): Promise<boolean> {
    // Find the full marketId first
    let fullMarketId = marketIdOrPrefix;
    if (marketIdOrPrefix.length < 60) {
       const workerKey = Array.from(this.workers.keys()).find(k => k.startsWith(marketIdOrPrefix));
       if (workerKey) {
           fullMarketId = workerKey;
       } else {
         const m = getActiveMarkets().find(m => m.id.startsWith(marketIdOrPrefix));
         if (m) fullMarketId = m.id;
       }
    }

    const worker = this.workers.get(fullMarketId);
    if (worker) {
      await worker.stop(fullMarketId, 'Manual stop');
      this.workers.delete(fullMarketId);
      return true;
    }

    // Maybe it's in DB but worker was lost (restart scenario)
    const market = getMarket(fullMarketId);
    if (market && market.state !== 'CLOSED') {
      await this.orderManager.cancelMarketOrders(fullMarketId);
      updateMarketState(fullMarketId, 'CLOSED');
      logEvent(fullMarketId, 'STOPPED', { reason: 'Manual stop (no worker)' });
      return true;
    }

    return false;
  }

  /**
   * Stop all markets (emergency)
   */
  async stopAll(): Promise<number> {
    let stopped = 0;

    // Stop all workers
    for (const [marketId, worker] of this.workers) {
      try {
        await worker.stop(marketId, 'Stop all command');
        stopped++;
      } catch (error) {
        logger.error(`Error stopping market ${marketId}: ${(error as Error).message}`);
      }
    }
    this.workers.clear();

    // Also cancel via API as safety net
    try {
      await this.orderManager.cancelAllOrders();
    } catch (error) {
      logger.error(`Error cancelling all orders: ${(error as Error).message}`);
    }

    // Mark any remaining active markets as closed
    const activeMarkets = getActiveMarkets();
    for (const m of activeMarkets) {
      updateMarketState(m.id, 'CLOSED');
      logEvent(m.id, 'STOPPED', { reason: 'Stop all command' });
      stopped++;
    }

    return stopped;
  }

  /**
   * Get status summary
   */
  getStatusSummary(): string {
    const activeMarkets = getActiveMarkets();

    if (activeMarkets.length === 0) {
      return '📋 Нет активных рынков';
    }

    let msg = `📋 Активные рынки (${activeMarkets.length}):\n\n`;

    for (const market of activeMarkets) {
      const inv = getInventory(market.id);
      const mid = market.last_mid || 0.5;
      const imbalance = Math.abs(inv.yes_tokens) * mid;

      const endsAt = new Date(market.ends_at);
      const hoursLeft = Math.max(0, (endsAt.getTime() - Date.now()) / (1000 * 60 * 60));

      msg += `📊 ${market.name}\n`;
      msg += `   Сторона: ${market.user_side} | Сумма: ${formatDollars(market.amount)}\n`;
      msg += `   Mid: ${formatCents(mid)} | Спред: ±${formatCents(market.max_spread)}\n`;
      msg += `   Позиция: ${inv.yes_tokens.toFixed(1)} токенов (${formatDollars(imbalance)})\n`;
      msg += `   PnL: ${formatDollars(inv.realized_pnl)}\n`;
      msg += `   Состояние: ${market.state} | Осталось: ${Math.round(hoursLeft)} ч.\n`;
      msg += `   ID: \`${market.id.substring(0, 16)}...\`\n\n`;
    }

    return msg;
  }

  /**
   * Get history of closed markets
   */
  getHistorySummary(): string {
    const closedMarkets = getClosedMarkets();

    if (closedMarkets.length === 0) {
      return '📜 Нет истории завершённых рынков';
    }

    let msg = `📜 Завершённые рынки (${closedMarkets.length}):\n\n`;

    for (const market of closedMarkets) {
      const inv = getInventory(market.id);
      msg += `📊 ${market.name}\n`;
      msg += `   Сторона: ${market.user_side} | Сумма: ${formatDollars(market.amount)}\n`;
      msg += `   PnL: ${formatDollars(inv.realized_pnl)}\n`;
      msg += `   Период: ${new Date(market.started_at).toLocaleDateString()} - ${new Date(market.ends_at).toLocaleDateString()}\n\n`;
    }

    return msg;
  }

  /**
   * Get daily report
   */
  getDailyReport(): string {
    const activeMarkets = getActiveMarkets();
    const totalRewards = activeMarkets.reduce((sum, m) => sum + (m.reward_rate || 0), 0);
    let totalPnl = 0;

    for (const m of activeMarkets) {
      const inv = getInventory(m.id);
      totalPnl += inv.realized_pnl;
    }

    return `📊 Ежедневный отчёт\n\n` +
      `🔄 Активных рынков: ${activeMarkets.length}\n` +
      `🏆 Суммарные награды: ~${totalRewards}/день\n` +
      `💰 Реализованный PnL: ${formatDollars(totalPnl)}\n` +
      `⏰ ${new Date().toLocaleString('ru-RU')}`;
  }

  /**
   * Restore workers for active markets from DB (after restart)
   */
  async restoreActiveMarkets(): Promise<number> {
    const activeMarkets = getActiveMarkets();
    let restored = 0;

    for (const market of activeMarkets) {
      if (this.workers.has(market.id)) continue;

      logger.info(`Restoring worker for market: ${market.name} (${market.id})`);

      const worker = new MarketWorker(
        this.clobClient,
        this.gammaClient,
        this.orderManager,
        this.inventoryTracker,
        this.riskManager,
        this.createWorkerCallbacks()
      );

      this.workers.set(market.id, worker);

      try {
        const result = await worker.start(market.id);
        if (result.success) {
          restored++;
          logger.info(`Restored market: ${market.name}`);
        } else {
          this.workers.delete(market.id);
          logger.warn(`Failed to restore market ${market.name}: ${result.error}`);
        }
      } catch (error) {
        this.workers.delete(market.id);
        logger.error(`Error restoring market ${market.name}: ${(error as Error).message}`);
      }
    }

    return restored;
  }

  /**
   * Graceful shutdown
   */
  async shutdown(): Promise<void> {
    logger.info('Portfolio manager shutting down...');
    await this.stopAll();
    logger.info('Portfolio manager shutdown complete');
  }

  getActiveCount(): number {
    return this.workers.size;
  }
}
