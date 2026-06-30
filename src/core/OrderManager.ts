import { ClobClient, PostOrderResult } from '../api/clobClient';
import { logger } from '../utils/logger';
import { calculateOrderPrice, clampPrice, roundToTick, dollarsToSize } from '../utils/math';
import { insertOrder, updateOrderStatus, getActiveOrders, cancelAllOrdersForMarket, DbOrder } from '../db/database';
import { config } from '../config';

export interface OrderPair {
  buyOrder: PostOrderResult | null;
  sellOrder: PostOrderResult | null;
}

export class OrderManager {
  private clobClient: ClobClient;

  constructor(clobClient: ClobClient) {
    this.clobClient = clobClient;
  }

  /**
   * Place a pair of orders (buy and sell) for market making.
   *
   * @param tokenId - The token ID (YES or NO side)
   * @param mid - Current midpoint
   * @param bookBids - Order book bid side
   * @param bookAsks - Order book ask side
   * @param amountPerSide - Dollar amount per side
   * @param maxSpread - Max incentive spread
   * @param marketId - Our internal market ID
   * @param skewFactor - Inventory skew adjustment
   * @param tickSize - Market tick size
   * @param negRisk - Whether market is neg risk
   */
  async placeOrderPair(
    tokenId: string,
    mid: number,
    bookBids: Array<{ price: number; size: number }>,
    bookAsks: Array<{ price: number; size: number }>,
    amountPerSide: number,
    availableUsdc: number,
    availableTokens: number,
    minSizeTokens: number,
    maxSpread: number,
    marketId: string,
    skewFactor: number = 0,
    tickSize: string = '0.01',
    negRisk: boolean = false,
    targetPositionRaw: number = 2
  ): Promise<OrderPair> {
    const targetPosition = targetPositionRaw - 1; // Convert to 0-indexed
    const tick = parseFloat(tickSize) || 0.01;

    // Calculate prices
    const buyPrice = calculateOrderPrice('buy', bookBids, mid, maxSpread, targetPosition, skewFactor, tick);
    const sellPrice = calculateOrderPrice('sell', bookAsks, mid, maxSpread, targetPosition, skewFactor, tick);

    // Ensure buy < sell
    if (buyPrice >= sellPrice) {
      logger.warn(`Invalid spread: buy ${buyPrice} >= sell ${sellPrice}. Adjusting.`);
      const adjustedBuy = clampPrice(mid - tick, tick);
      const adjustedSell = clampPrice(mid + tick, tick);
      return this.placeOrderPairAtPrices(
        tokenId, adjustedBuy, adjustedSell, amountPerSide, availableUsdc, availableTokens, minSizeTokens, marketId, tickSize, negRisk
      );
    }

    return this.placeOrderPairAtPrices(
      tokenId, buyPrice, sellPrice, amountPerSide, availableUsdc, availableTokens, minSizeTokens, marketId, tickSize, negRisk
    );
  }

  /**
   * Place orders at specific prices
   */
  private async placeOrderPairAtPrices(
    tokenId: string,
    buyPrice: number,
    sellPrice: number,
    amountPerSide: number,
    availableUsdc: number,
    availableTokens: number,
    minSizeTokens: number,
    marketId: string,
    tickSize: string,
    negRisk: boolean
  ): Promise<OrderPair> {
    const result: OrderPair = { buyOrder: null, sellOrder: null };

    // 1. Calculate ideal sizes
    let idealBuySize = dollarsToSize(amountPerSide, buyPrice);
    let idealSellSize = dollarsToSize(amountPerSide, sellPrice);

    // 2. Cap sizes based on availability
    const buySize = Math.min(idealBuySize, Math.floor(availableUsdc / buyPrice));
    const sellSize = Math.min(idealSellSize, availableTokens);

    // Get active orders for deduplication
    const activeOrders = getActiveOrders(marketId);
    let activeBuy = activeOrders.find(o => o.side === 'buy');
    let activeSell = activeOrders.find(o => o.side === 'sell');

    // Cancel mismatching BUY orders
    if (activeBuy && (activeBuy.price !== buyPrice || activeBuy.size !== buySize)) {
      try {
        await this.clobClient.cancelOrder(activeBuy.id);
        const { updateOrderStatus } = require('../db/database');
        updateOrderStatus(activeBuy.id, 'cancelled');
        logger.info(`Cancelled mismatching buy order ${activeBuy.id}`);
        activeBuy = undefined; // Cleared
      } catch (e) {
        logger.error(`Failed to cancel mismatching buy order ${activeBuy.id}`);
      }
    }

    // Cancel mismatching SELL orders
    if (activeSell && (activeSell.price !== sellPrice || activeSell.size !== sellSize)) {
      try {
        await this.clobClient.cancelOrder(activeSell.id);
        const { updateOrderStatus } = require('../db/database');
        updateOrderStatus(activeSell.id, 'cancelled');
        logger.info(`Cancelled mismatching sell order ${activeSell.id}`);
        activeSell = undefined; // Cleared
      } catch (e) {
        logger.error(`Failed to cancel mismatching sell order ${activeSell.id}`);
      }
    }

    // 3. Place BUY order if enough USDC
    if (buySize < minSizeTokens) {
      logger.warn(`Buy size too small or insufficient USDC: ${buySize} tokens < ${minSizeTokens} min. Skipping buy.`);
    } else if (activeBuy && activeBuy.price === buyPrice && activeBuy.size === buySize) {
      logger.info(`Dedup: Buy order already exists at ${buyPrice} with size ${buySize}`);
    } else {
      try {
        result.buyOrder = await this.clobClient.createOrder(tokenId, 'BUY', buyPrice, buySize, tickSize, negRisk);
        if (result.buyOrder?.orderID) {
          insertOrder({
            id: result.buyOrder.orderID, market_id: marketId, side: 'buy',
            price: buyPrice, size: buySize, status: 'active', filled_size: 0,
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          });
        }
      } catch (error) {
        logger.error(`Failed to place buy order: ${(error as Error).message}`, { tokenId, buyPrice, buySize });
      }
    }

    // 4. Place SELL order if enough tokens
    if (sellSize < minSizeTokens) {
      logger.warn(`Sell size too small or insufficient tokens: ${sellSize} tokens < ${minSizeTokens} min. Skipping sell.`);
    } else if (activeSell && activeSell.price === sellPrice && activeSell.size === sellSize) {
      logger.info(`Dedup: Sell order already exists at ${sellPrice} with size ${sellSize}`);
    } else {
      try {
        result.sellOrder = await this.clobClient.createOrder(tokenId, 'SELL', sellPrice, sellSize, tickSize, negRisk);
        if (result.sellOrder?.orderID) {
          insertOrder({
            id: result.sellOrder.orderID, market_id: marketId, side: 'sell',
            price: sellPrice, size: sellSize, status: 'active', filled_size: 0,
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          });
        }
      } catch (error) {
        logger.error(`Failed to place sell order: ${(error as Error).message}`, { tokenId, sellPrice, sellSize });
      }
    }

    return result;
  }

  /**
   * Cancel all active orders for a market and mark them in DB
   */
  async cancelMarketOrders(marketId: string): Promise<number> {
    const activeOrders = getActiveOrders(marketId);
    let cancelled = 0;

    for (const order of activeOrders) {
      try {
        await this.clobClient.cancelOrder(order.id);
        updateOrderStatus(order.id, 'cancelled');
        cancelled++;
      } catch (error) {
        logger.error(`Failed to cancel order ${order.id}: ${(error as Error).message}`);
        // Mark as cancelled in DB anyway (the order may already be filled/cancelled)
        updateOrderStatus(order.id, 'cancelled');
      }
    }

    if (cancelled > 0) {
      logger.info(`Cancelled ${cancelled} orders for market ${marketId}`);
    }

    return cancelled;
  }

  /**
   * Cancel and replace - cancel existing orders and place new ones
   */
  async cancelAndReplace(
    tokenId: string,
    marketId: string,
    mid: number,
    bookBids: Array<{ price: number; size: number }>,
    bookAsks: Array<{ price: number; size: number }>,
    amountPerSide: number,
    availableUsdc: number,
    availableTokens: number,
    minSizeTokens: number,
    maxSpread: number,
    skewFactor: number = 0,
    tickSize: string = '0.01',
    negRisk: boolean = false,
    targetPosition: number = 2
  ): Promise<OrderPair> {
    // We now rely on placeOrderPairAtPrices to cancel specifically mismatching orders
    // to preserve position in queue and avoid API spam
    return this.placeOrderPair(
      tokenId, mid, bookBids, bookAsks,
      amountPerSide, availableUsdc, availableTokens, minSizeTokens,
      maxSpread, marketId,
      skewFactor, tickSize, negRisk, targetPosition
    );
  }

  /**
   * Cancel ALL orders across all markets (emergency stop)
   */
  async cancelAllOrders(): Promise<void> {
    try {
      await this.clobClient.cancelAllOrders();
      logger.info('Emergency: All orders cancelled via API');
    } catch (error) {
      logger.error(`Failed to cancel all orders: ${(error as Error).message}`);
    }
  }

  /**
   * Sync order statuses with the exchange
   */
  async syncOrderStatuses(marketId: string, tokenId: string): Promise<DbOrder[]> {
    const activeOrders = getActiveOrders(marketId);
    const filled: DbOrder[] = [];

    if (activeOrders.length === 0) return filled;

    try {
      const exchangeOrders = await this.clobClient.getOpenOrders(tokenId);
      const exchangeOrderIds = new Set(exchangeOrders.map(o => o.id));

      for (const order of activeOrders) {
        if (!exchangeOrderIds.has(order.id)) {
          // Order is no longer on the exchange - likely filled or cancelled
          // Check trades to see if it was filled
          updateOrderStatus(order.id, 'filled', order.size);
          filled.push({ ...order, status: 'filled', filled_size: order.size });
          logger.info(`Order ${order.id} detected as filled: ${order.side} ${order.size} @ ${order.price}`);
        }
      }
    } catch (error) {
      logger.error(`Failed to sync order statuses: ${(error as Error).message}`);
    }

    return filled;
  }
}
