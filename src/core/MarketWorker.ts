import { ClobClient, OrderBook } from '../api/clobClient';
import { GammaClient, ParsedMarketInfo } from '../api/gammaClient';
import { OrderManager } from './OrderManager';
import { InventoryTracker } from './InventoryTracker';
import { RiskManager, AutoStopReason } from '../risk/RiskManager';
import {
  DbMarket, getMarket, updateMarketState, updateMarketMid,
  updateMarketSkew, logEvent, getActiveOrders, MarketState
} from '../db/database';
import { config } from '../config';
import { logger } from '../utils/logger';
import { roundToTick, formatCents, formatDollars } from '../utils/math';

export interface MarketWorkerCallbacks {
  onOrderFilled: (marketId: string, side: string, size: number, price: number, marketName: string) => void;
  onAutoStop: (marketId: string, reason: AutoStopReason, message: string, marketName: string) => void;
  onRebalance: (marketId: string, oldMid: number, newMid: number, marketName: string) => void;
  onInventoryAlert: (marketId: string, imbalance: number, marketName: string) => void;
  onError: (marketId: string, error: string, marketName: string) => void;
  onSharpPriceMove: (marketId: string, oldMid: number, newMid: number, marketName: string) => void;
  onTightSpread: (marketId: string, spread: number, marketName: string) => void;
  onHighCompetition: (marketId: string, secondPosSize: number, marketName: string) => void;
}

export class MarketWorker {
  private clobClient: ClobClient;
  private gammaClient: GammaClient;
  private orderManager: OrderManager;
  private inventoryTracker: InventoryTracker;
  private riskManager: RiskManager;
  private callbacks: MarketWorkerCallbacks;
  private intervalHandle: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;
  private consecutiveErrors: number = 0;
  private maxConsecutiveErrors: number = 20; // ~5 min at 15s interval

  private lastBestBid: number | null = null;
  private lastBestAsk: number | null = null;
  private lastRewardCheckTime: number = 0;
  private lastDepthCheckTime: number = 0;

  constructor(
    clobClient: ClobClient,
    gammaClient: GammaClient,
    orderManager: OrderManager,
    inventoryTracker: InventoryTracker,
    riskManager: RiskManager,
    callbacks: MarketWorkerCallbacks
  ) {
    this.clobClient = clobClient;
    this.gammaClient = gammaClient;
    this.orderManager = orderManager;
    this.inventoryTracker = inventoryTracker;
    this.riskManager = riskManager;
    this.callbacks = callbacks;
  }

  /**
   * Start the market making loop
   */
  async start(marketId: string): Promise<{ success: boolean; buyPrice?: number; sellPrice?: number; error?: string }> {
    const market = getMarket(marketId);
    if (!market) {
      return { success: false, error: 'Рынок не найден в БД' };
    }

    if (this.isRunning) {
      return { success: false, error: 'Рынок уже активен' };
    }

    updateMarketState(marketId, 'VALIDATING');
    this.isRunning = true;

    try {
      // Get the active token ID based on user's side
      const tokenId = market.user_side === 'YES' ? market.token_id_yes : market.token_id_no;

      // Fetch order book
      const book = await this.clobClient.getOrderBook(tokenId);
      const mid = roundToTick(book.mid);
      updateMarketMid(marketId, mid);

      // Get balance for initial orders
      let balance = 1000;
      try {
        const bal = await this.clobClient.getBalanceAllowance();
        balance = bal.balance;
      } catch {}

      // Place initial orders
      const amountPerSide = market.amount;
      const orderPair = await this.orderManager.placeOrderPair(
        tokenId, mid,
        book.bids, book.asks,
        amountPerSide,
        balance,
        0, // 0 tokens initially available for SELL
        market.min_size,
        market.max_spread,
        marketId,
        0, // no skew initially
        market.tick_size,
        market.neg_risk,
        market.target_position
      );

      updateMarketState(marketId, 'ACTIVE');
      logEvent(marketId, 'STARTED', { mid, amountPerSide });

      // Start the monitoring loop
      this.startLoop(marketId);

      // Calculate prices for response
      const buyPrice = orderPair.buyOrder ? undefined : mid - market.max_spread / 2;
      const sellPrice = orderPair.sellOrder ? undefined : mid + market.max_spread / 2;

      // Get actual prices from DB orders
      const orders = getActiveOrders(marketId);
      const buyOrd = orders.find(o => o.side === 'buy');
      const sellOrd = orders.find(o => o.side === 'sell');

      return {
        success: true,
        buyPrice: buyOrd?.price || buyPrice,
        sellPrice: sellOrd?.price || sellPrice,
      };
    } catch (error) {
      updateMarketState(marketId, 'PENDING');
      const errMsg = (error as Error).message;
      logger.error(`Failed to start market ${marketId}: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  }

  /**
   * Start the periodic monitoring loop
   */
  private startLoop(marketId: string): void {
    const intervalMs = config.risk.updateIntervalSec * 1000;

    this.intervalHandle = setInterval(async () => {
      if (!this.isRunning) return;

      try {
        await this.tick(marketId);
        this.consecutiveErrors = 0;
      } catch (error) {
        this.consecutiveErrors++;
        const errMsg = (error as Error).message;
        logger.error(`Tick error for market ${marketId} (${this.consecutiveErrors}/${this.maxConsecutiveErrors}): ${errMsg}`);

        if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
          const market = getMarket(marketId);
          this.callbacks.onError(
            marketId,
            `API недоступен более ${Math.round(this.consecutiveErrors * config.risk.updateIntervalSec / 60)} мин. Останавливаю рынок.`,
            market?.name || marketId
          );
          await this.stop(marketId, 'Слишком много ошибок подряд');
        }
      }
    }, intervalMs);
  }

  /**
   * Single tick of the monitoring loop
   */
  private async tick(marketId: string): Promise<void> {
    const market = getMarket(marketId);
    if (!market || market.state !== 'ACTIVE') {
      this.stopLoop();
      return;
    }

    const tokenId = market.user_side === 'YES' ? market.token_id_yes : market.token_id_no;

    // 1. Get current order book
    const book = await this.clobClient.getOrderBook(tokenId);
    const mid = roundToTick(book.mid);
    const tickVal = parseFloat(market.tick_size) || 0.01;

    // 1.1 Sharp price move check
    if (this.lastBestBid !== null && this.lastBestAsk !== null) {
      if (Math.abs(book.bestBid - this.lastBestBid) >= 0.03 || Math.abs(book.bestAsk - this.lastBestAsk) >= 0.03) {
        this.callbacks.onSharpPriceMove(marketId, (this.lastBestBid + this.lastBestAsk)/2, mid, market.name);
      }
    }
    this.lastBestBid = book.bestBid;
    this.lastBestAsk = book.bestAsk;

    // 1.2 Tight spread check
    const spread = book.bestAsk - book.bestBid;
    if (spread > 0 && spread <= tickVal) {
      this.callbacks.onTightSpread(marketId, spread, market.name);
    }

    // 1.3 Depth check every hour
    const nowMs = Date.now();
    if (nowMs - this.lastDepthCheckTime > 3600 * 1000) {
      this.lastDepthCheckTime = nowMs;
      const targetPos = config.risk.orderBookPosition - 1; // e.g. 1
      const bidSize = book.bids.length > targetPos ? book.bids[targetPos].size : 0;
      const askSize = book.asks.length > targetPos ? book.asks[targetPos].size : 0;
      const maxCompetition = Math.max(bidSize, askSize);
      if (maxCompetition > 5000) {
        this.callbacks.onHighCompetition(marketId, maxCompetition, market.name);
      }
    }

    // 1.4 Reward percentages check every 5 mins
    if (nowMs - this.lastRewardCheckTime > 300 * 1000) {
      this.lastRewardCheckTime = nowMs;
      try {
        const percentages = await this.clobClient.getRewardPercentages();
        if (!Array.isArray(percentages)) {
          logger.warn(`Reward percentages response is not an array: ${typeof percentages}`);
          return;
        }
        const myReward = percentages.find(p => p.asset_id === tokenId);
        if (myReward && parseFloat(myReward.percentage) === 0) {
          const activeOrders = getActiveOrders(marketId);
          if (activeOrders.length > 0) {
             logger.warn(`Market ${marketId}: Reward % is 0 but orders are active. Someone jumped ahead!`);
             // We can trigger rebalance or alert
          }
        }
      } catch (e) {
        logger.error(`Failed to fetch reward percentages: ${(e as Error).message}`);
      }
    }

    // 2. Sync order statuses (detect fills)
    const filledOrders = await this.orderManager.syncOrderStatuses(marketId, tokenId);

    // 3. Handle filled orders
    for (const order of filledOrders) {
      if (order.side === 'buy') {
        this.inventoryTracker.recordBuy(marketId, order.size, order.price);
      } else {
        this.inventoryTracker.recordSell(marketId, order.size, order.price);
      }

      this.callbacks.onOrderFilled(
        marketId,
        order.side.toUpperCase(),
        order.size,
        order.price,
        market.name
      );

      logEvent(marketId, 'ORDER_FILLED', {
        orderId: order.id,
        side: order.side,
        size: order.size,
        price: order.price,
      });
    }

    // 4. Check inventory and set skew
    const inv = this.inventoryTracker.getInventory(marketId);
    const imbalance = Math.abs(inv.yesTokens) * mid;

    if (imbalance > config.risk.maxInventoryPerMarket * 0.7) {
      const skew = this.inventoryTracker.calculateSkew(marketId, mid);
      updateMarketSkew(marketId, skew);
      this.callbacks.onInventoryAlert(marketId, imbalance, market.name);
    }

    // 5. Check auto-stops
    // Refresh market data from Gamma periodically (every ~10 ticks)
    let rewardRate = market.reward_rate;
    let isResolved = false;
    let endDate = market.ends_at;

    let acceptingOrders = true;
    let enableOrderBook = true;
    let restricted = false;
    let negRisk = market.neg_risk;

    try {
      // First try CLOB API for accurate total_daily_rate (native + sponsored)
      const clobRewardsMap = await this.clobClient.getMarketRewardConfigs([market.condition_id.toLowerCase()]);
      const clobRewards = clobRewardsMap.get(market.condition_id.toLowerCase());
      if (clobRewards) {
        rewardRate = clobRewards.totalDailyRate;
      }
    } catch {
      // Fallback below
    }

    try {
      const gammaMarket = await this.gammaClient.getMarketByConditionId(market.condition_id);
      if (gammaMarket) {
        // If we didn't get reward rate from CLOB, use Gamma fallback
        if (rewardRate <= 0) {
          rewardRate = gammaMarket.rewardsRate
            || (gammaMarket.clobRewards && gammaMarket.clobRewards.length > 0
                ? gammaMarket.clobRewards[0].rewardsDailyRate
                : 0);
        }
        isResolved = gammaMarket.closed;
        endDate = gammaMarket.endDate;
        acceptingOrders = gammaMarket.acceptingOrders !== false;
        enableOrderBook = gammaMarket.enableOrderBook !== false;
        restricted = gammaMarket.restricted === true;
        negRisk = gammaMarket.negRisk === true;
      }
    } catch {
      // Use cached values
    }

    let balance = -1; // -1 means unknown
    try {
      const bal = await this.clobClient.getBalanceAllowance();
      balance = bal.balance;
    } catch {
      // Ignore balance check errors
    }

    const riskCheck = this.riskManager.checkAutoStops(
      marketId, mid, rewardRate, isResolved,
      endDate, market.ends_at, balance, market.min_size,
      acceptingOrders, enableOrderBook, restricted, negRisk
    );

    if (riskCheck.shouldStop) {
      this.callbacks.onAutoStop(
        marketId,
        riskCheck.reason!,
        riskCheck.message!,
        market.name
      );
      await this.stop(marketId, riskCheck.message!);
      return;
    }

    // 6. Rebalance orders if book moved
    const lastMid = market.last_mid || mid;
    updateMarketState(marketId, 'REBALANCING');

    const updatedMarket = getMarket(marketId);
    const skew = updatedMarket?.skew_factor || 0;
    const amountPerSide = market.amount;

    await this.orderManager.cancelAndReplace(
      tokenId, marketId, mid,
      book.bids, book.asks,
      amountPerSide,
      balance > 0 ? balance : 1000, // fallback if check failed
      inv.yesTokens, // available tokens for SELL
      market.min_size,
      market.max_spread,
      skew,
      market.tick_size,
      market.neg_risk,
      market.target_position
    );

    if (Math.abs(mid - lastMid) > 0.01) {
      this.callbacks.onRebalance(marketId, lastMid, mid, market.name);
      logEvent(marketId, 'REBALANCE', { oldMid: lastMid, newMid: mid });
    }

    updateMarketState(marketId, 'ACTIVE');

    // 7. Update mid in DB
    updateMarketMid(marketId, mid);
  }

  /**
   * Stop the market worker
   */
  async stop(marketId: string, reason: string = 'Manual stop'): Promise<void> {
    this.isRunning = false;
    this.stopLoop();

    const market = getMarket(marketId);
    if (!market) return;

    updateMarketState(marketId, 'STOPPING');

    // Cancel all orders
    await this.orderManager.cancelMarketOrders(marketId);

    // Save final state
    updateMarketState(marketId, 'CLOSED');
    logEvent(marketId, 'STOPPED', { reason });

    logger.info(`Market ${marketId} stopped: ${reason}`);
  }

  /**
   * Stop the interval loop
   */
  private stopLoop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /**
   * Check if this worker is running
   */
  getIsRunning(): boolean {
    return this.isRunning;
  }
}
