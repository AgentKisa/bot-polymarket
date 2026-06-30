import { config } from '../config';
import { logger } from '../utils/logger';
import { getInventory, updateInventory } from '../db/database';

export interface InventoryState {
  marketId: string;
  yesTokens: number;
  avgBuyPrice: number | null;
  realizedPnl: number;
  imbalanceDollars: number;
}

export class InventoryTracker {
  /**
   * Get current inventory for a market
   */
  getInventory(marketId: string): InventoryState {
    const inv = getInventory(marketId);
    const currentPrice = 0.5; // Will be updated by caller
    const imbalanceDollars = Math.abs(inv.yes_tokens) * currentPrice;

    return {
      marketId,
      yesTokens: inv.yes_tokens,
      avgBuyPrice: inv.avg_buy_price,
      realizedPnl: inv.realized_pnl,
      imbalanceDollars,
    };
  }

  /**
   * Record a buy fill
   */
  recordBuy(marketId: string, size: number, price: number): InventoryState {
    const inv = getInventory(marketId);
    const newTokens = inv.yes_tokens + size;

    // Update average buy price (weighted average)
    let newAvg: number;
    if (inv.yes_tokens > 0 && inv.avg_buy_price !== null) {
      newAvg = (inv.avg_buy_price * inv.yes_tokens + price * size) / newTokens;
    } else {
      newAvg = price;
    }

    updateInventory(marketId, newTokens, newAvg, inv.realized_pnl);
    logger.info(`Inventory BUY recorded: ${marketId} +${size} tokens @ ${price}`, {
      newTotal: newTokens,
      avgPrice: newAvg,
    });

    return {
      marketId,
      yesTokens: newTokens,
      avgBuyPrice: newAvg,
      realizedPnl: inv.realized_pnl,
      imbalanceDollars: Math.abs(newTokens) * price,
    };
  }

  /**
   * Record a sell fill
   */
  recordSell(marketId: string, size: number, price: number): InventoryState {
    const inv = getInventory(marketId);
    const newTokens = inv.yes_tokens - size;

    // Calculate realized PnL if we had tokens
    let pnl = inv.realized_pnl;
    if (inv.avg_buy_price !== null && inv.yes_tokens > 0) {
      const sellPnl = (price - inv.avg_buy_price) * Math.min(size, inv.yes_tokens);
      pnl += sellPnl;
    }

    updateInventory(marketId, newTokens, inv.avg_buy_price, pnl);
    logger.info(`Inventory SELL recorded: ${marketId} -${size} tokens @ ${price}`, {
      newTotal: newTokens,
      realizedPnl: pnl,
    });

    return {
      marketId,
      yesTokens: newTokens,
      avgBuyPrice: inv.avg_buy_price,
      realizedPnl: pnl,
      imbalanceDollars: Math.abs(newTokens) * price,
    };
  }

  /**
   * Check if inventory exceeds limit
   */
  isOverLimit(marketId: string, currentPrice: number): boolean {
    const inv = getInventory(marketId);
    const imbalance = Math.abs(inv.yes_tokens) * currentPrice;
    return imbalance > config.risk.maxInventoryPerMarket;
  }

  /**
   * Calculate skew factor based on inventory imbalance
   */
  calculateSkew(marketId: string, currentPrice: number): number {
    const inv = getInventory(marketId);
    const imbalance = inv.yes_tokens * currentPrice;

    // If we're long, skew sell price down (more aggressive sell)
    // If we're short, skew buy price up (more aggressive buy)
    const maxInv = config.risk.maxInventoryPerMarket;
    const skew = (imbalance / maxInv) * 0.02; // Max 2 cents skew

    return Math.min(Math.abs(skew), 0.03); // Cap at 3 cents
  }

  /**
   * Get total inventory across all markets
   */
  getTotalImbalance(marketIds: string[], priceMap: Map<string, number>): number {
    let total = 0;
    for (const id of marketIds) {
      const inv = getInventory(id);
      const price = priceMap.get(id) || 0.5;
      total += Math.abs(inv.yes_tokens) * price;
    }
    return total;
  }

  /**
   * Reset inventory for a market (on close)
   */
  reset(marketId: string): void {
    updateInventory(marketId, 0, null, getInventory(marketId).realized_pnl);
  }
}
