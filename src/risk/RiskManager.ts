import { config } from '../config';
import { logger } from '../utils/logger';
import { getInventory } from '../db/database';
import { InventoryTracker } from '../core/InventoryTracker';

export type AutoStopReason =
  | 'MARKET_RESOLVED'
  | 'NO_REWARDS'
  | 'PRICE_EXTREME'
  | 'INVENTORY_LIMIT'
  | 'TIME_EXPIRED'
  | 'LOW_BALANCE'
  | 'CLOSE_TO_END'
  | 'MANUAL_STOP'
  | 'MARKET_RESTRICTED'
  | 'ORDER_BOOK_DISABLED'
  | 'NOT_ACCEPTING_ORDERS'
  | 'NEG_RISK_DETECTED'
  | 'STOP_LOSS';

export interface RiskCheckResult {
  shouldStop: boolean;
  reason?: AutoStopReason;
  message?: string;
}

export class RiskManager {
  private inventoryTracker: InventoryTracker;

  constructor(inventoryTracker: InventoryTracker) {
    this.inventoryTracker = inventoryTracker;
  }

  /**
   * Run all risk checks for a market
   */
  checkAutoStops(
    marketId: string,
    mid: number,
    rewardRate: number,
    isResolved: boolean,
    endDate: string,
    endsAt: string, // our own market end time
    balance: number,
    minSize: number,
    acceptingOrders: boolean = true,
    enableOrderBook: boolean = true,
    restricted: boolean = false,
    negRisk: boolean = false
  ): RiskCheckResult {
    // 1. Market resolved
    if (isResolved) {
      return {
        shouldStop: true,
        reason: 'MARKET_RESOLVED',
        message: '🏁 Рынок разрешился (resolved)',
      };
    }

    // Security checks
    // We ignore 'restricted' flag because it's for Frontend UI only. API enforces geo-blocking via HTTP 403.

    if (!acceptingOrders) {
      return {
        shouldStop: true,
        reason: 'NOT_ACCEPTING_ORDERS',
        message: '🚫 Рынок не принимает ордера',
      };
    }

    if (!enableOrderBook) {
      return {
        shouldStop: true,
        reason: 'ORDER_BOOK_DISABLED',
        message: '🚫 Order book отключен для этого рынка',
      };
    }

    /*
    if (negRisk) {
      return {
        shouldStop: true,
        reason: 'NEG_RISK_DETECTED',
        message: '⚠️ Рынок использует negRisk, маркет-мейкинг временно не поддерживается',
      };
    }
    */

    // 2. No rewards
    if (rewardRate <= 0) {
      return {
        shouldStop: true,
        reason: 'NO_REWARDS',
        message: '💤 Награды отключены (rewardRate = 0)',
      };
    }

    // 3. Price extreme
    if (mid < 0.03 || mid > 0.97) {
      return {
        shouldStop: true,
        reason: 'PRICE_EXTREME',
        message: `⚠️ Цена в крайних значениях (mid = ${Math.round(mid * 100)}¢)`,
      };
    }

    // 4. Inventory limit & Stop Loss
    const inv = getInventory(marketId);
    const imbalance = Math.abs(inv.yes_tokens) * mid;
    if (imbalance > config.risk.maxInventoryPerMarket) {
      return {
        shouldStop: true,
        reason: 'INVENTORY_LIMIT',
        message: `📦 Позиция превысила лимит: $${imbalance.toFixed(2)} > $${config.risk.maxInventoryPerMarket}`,
      };
    }

    const stopLossThreshold = 0.10; // 10 cents
    if (inv.yes_tokens > 0 && inv.avg_buy_price !== null) {
      if (inv.avg_buy_price - mid >= stopLossThreshold) {
        return {
          shouldStop: true,
          reason: 'STOP_LOSS',
          message: `📉 Stop-Loss! Цена упала на ${(inv.avg_buy_price - mid).toFixed(2)}¢ (Вход: ${inv.avg_buy_price.toFixed(2)}, Текущая: ${mid.toFixed(2)})`,
        };
      }
    }

    // 5. Our time expired
    const now = new Date();
    const endTime = new Date(endsAt);
    if (now >= endTime) {
      return {
        shouldStop: true,
        reason: 'TIME_EXPIRED',
        message: '⏰ Время работы истекло',
      };
    }

    // 6. Close to market end date
    const marketEnd = new Date(endDate);
    const hoursToEnd = (marketEnd.getTime() - now.getTime()) / (1000 * 60 * 60);
    if (hoursToEnd <= config.risk.closePositionHoursBeforeEnd && hoursToEnd > 0) {
      return {
        shouldStop: true,
        reason: 'CLOSE_TO_END',
        message: `📅 До окончания рынка осталось ${Math.round(hoursToEnd)} ч.`,
      };
    }

    // 7. Low balance
    // Min required balance is enough to buy minSize shares at current price (mid) + 20% safety margin
    const minRequired = minSize * mid * 1.2;
    if (balance > 0 && balance < minRequired) {
      return {
        shouldStop: true,
        reason: 'LOW_BALANCE',
        message: `💰 Низкий баланс: $${balance.toFixed(2)} (нужно минимум $${minRequired.toFixed(2)})`,
      };
    }

    return { shouldStop: false };
  }

  /**
   * Validate market before starting
   */
  validateMarket(
    rewardRate: number,
    endDate: string,
    mid: number,
    balance: number,
    minSize: number,
    amount: number,
    acceptingOrders: boolean = true,
    enableOrderBook: boolean = true,
    restricted: boolean = false,
    negRisk: boolean = false
  ): { valid: boolean; reason?: string } {
    // We ignore 'restricted' flag because it's for Frontend UI only. API enforces geo-blocking via HTTP 403.

    if (!acceptingOrders) {
      return { valid: false, reason: '❌ Рынок в данный момент не принимает ордера (acceptingOrders: false)' };
    }

    if (!enableOrderBook) {
      return { valid: false, reason: '❌ На этом рынке отключена книга ордеров (enableOrderBook: false)' };
    }

    /*
    if (negRisk) {
      return { valid: false, reason: '❌ Рынки с negRisk временно не поддерживаются (высокий риск)' };
    }
    */

    if (rewardRate <= 0) {
      return { valid: false, reason: '❌ На этом рынке нет активных наград (rewardRate = 0)' };
    }

    const endTime = new Date(endDate);
    if (endTime <= new Date()) {
      return { valid: false, reason: '❌ Рынок уже истёк' };
    }

    if (mid < 0.03 || mid > 0.97) {
      return { valid: false, reason: `❌ Цена в крайних значениях (${Math.round(mid * 100)}¢). Маркет-мейкинг нецелесообразен.` };
    }

    const minRequired = Math.ceil(minSize * mid * 1.2);
    if (amount < minRequired) {
      return { valid: false, reason: `❌ Сумма ($${amount}) меньше минимальной. Нужно минимум $${minRequired} для покрытия ${minSize} долей.` };
    }

    if (balance > 0 && balance < amount) {
      return { valid: false, reason: `❌ Недостаточно баланса: $${balance.toFixed(2)} < $${amount}` };
    }

    return { valid: true };
  }
}
