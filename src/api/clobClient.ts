import axios, { AxiosInstance, AxiosError } from 'axios';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { logger } from '../utils/logger';
import { sleep } from '../utils/math';
import { config } from '../config';

export interface OrderBookEntry {
  price: number;
  size: number;
}

export interface OrderBook {
  bids: OrderBookEntry[];
  asks: OrderBookEntry[];
  bestBid: number;
  bestAsk: number;
  mid: number;
}

export interface ClobOrder {
  id: string;
  status: string; // 'LIVE', 'MATCHED', 'CANCELLED', etc.
  side: 'BUY' | 'SELL';
  price: string;
  size: string;
  sizeMatched: string;
  tokenId: string;
  createdAt: string;
}

export interface PostOrderResult {
  orderID: string;
  status: string;
}

/**
 * CLOB API client wrapping direct REST and the official SDK.
 * We use direct REST for read operations and the SDK for signed trading operations.
 */
export class ClobClient {
  private restClient: AxiosInstance;
  private sdkClient: any = null;
  private privateKey: `0x${string}`;
  private depositWallet: string;
  private host: string;
  private chainId: number;
  private initialized: boolean = false;
  private rateLimitQueue: number[] = [];
  private maxRequestsPerSecond: number = 8;

  constructor(
    host: string,
    chainId: number,
    privateKey: `0x${string}`,
    depositWallet: string
  ) {
    this.host = host;
    this.chainId = chainId;
    this.privateKey = privateKey;
    this.depositWallet = depositWallet;

    this.restClient = axios.create({
      baseURL: host,
      timeout: 15000,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /**
   * Initialize the SDK client (lazy, so we can handle import errors gracefully).
   * Uses API keys from .env if available, otherwise derives them from private key.
   */
  async init(): Promise<void> {
    if (this.initialized) return;

    try {
      // Dynamic import of the SDK
      const sdk = await import('@polymarket/clob-client-v2');
      const { ClobClient: SdkClobClient, AssetType } = sdk;

      const formattedKey = this.privateKey;
      const account = privateKeyToAccount(formattedKey);
      const signer = createWalletClient({
        account,
        chain: polygon,
        transport: http(),
      });

      // Try to use API credentials from .env first
      let apiKey = process.env.POLYMARKET_API_KEY;
      let apiSecret = process.env.POLYMARKET_API_SECRET;
      let apiPassphrase = process.env.POLYMARKET_API_PASSPHRASE;

      let creds: { key: string; secret: string; passphrase: string };

      if (apiKey && apiSecret && apiPassphrase) {
        logger.info('Using API credentials from .env');
        creds = {
          key: apiKey,
          secret: apiSecret,
          passphrase: apiPassphrase,
        };
      } else {
        // Derive API credentials WITH funderAddress so the key binds to deposit wallet.
        // The SDK's createL1Headers uses funderAddress as POLY_ADDRESS when present.
        logger.info('Deriving API credentials from private key...');
        const tempClient = new SdkClobClient({
          host: this.host,
          chain: this.chainId,
          signer: signer as any,
          signatureType: Number(process.env.POLYMARKET_SIGNATURE_TYPE || 2),
          funderAddress: this.depositWallet,
        });

        const apiCreds = await tempClient.createOrDeriveApiKey();
        console.log('Derived API keys:', apiCreds);
        creds = {
          key: apiCreds.key,
          secret: apiCreds.secret,
          passphrase: apiCreds.passphrase,
        };
        logger.info('API credentials derived successfully');
        logger.info(`  👉 Add to .env to avoid re-deriving:`);
        logger.info(`  POLYMARKET_API_KEY=${creds.key}`);
        logger.info(`  POLYMARKET_API_SECRET=${creds.secret}`);
        logger.info(`  POLYMARKET_API_PASSPHRASE=${creds.passphrase}`);
      }

      this.sdkClient = new SdkClobClient({
        host: this.host,
        chain: this.chainId,
        signer: signer as any,
        creds: creds,
        signatureType: Number(process.env.POLYMARKET_SIGNATURE_TYPE || 2), 
        funderAddress: this.depositWallet,
      });


      // Sync CLOB balances for the deposit wallet
      try {
        await this.sdkClient.updateBalanceAllowance({
          asset_type: AssetType.COLLATERAL,
        });
        logger.info('Balance/allowance synced for deposit wallet');
      } catch (syncErr) {
        logger.warn('Balance sync warning (non-fatal):', { error: (syncErr as Error).message });
      }

      this.initialized = true;
      logger.info('CLOB client initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize CLOB client', { error: (error as Error).message });
      throw error;
    }
  }

  /**
   * Rate limiter
   */
  private async rateLimit(): Promise<void> {
    const now = Date.now();
    this.rateLimitQueue = this.rateLimitQueue.filter(t => now - t < 1000);
    if (this.rateLimitQueue.length >= this.maxRequestsPerSecond) {
      const oldest = this.rateLimitQueue[0];
      const waitMs = 1000 - (now - oldest) + 50;
      await sleep(waitMs);
    }
    this.rateLimitQueue.push(Date.now());
  }

  /**
   * Retry wrapper
   */
  private async retry<T>(fn: () => Promise<T>, retries: number = 3): Promise<T> {
    for (let i = 0; i < retries; i++) {
      try {
        await this.rateLimit();
        return await fn();
      } catch (error) {
        const err = error as Error;
        if (i === retries - 1) throw error;
        const waitMs = (i + 1) * 2000;
        logger.warn(`CLOB API request failed (attempt ${i + 1}/${retries}): ${err.message}. Retrying in ${waitMs}ms`);
        await sleep(waitMs);
      }
    }
    throw new Error('Unreachable');
  }

  /**
   * Get order book for a token
   */
  async getOrderBook(tokenId: string): Promise<OrderBook> {
    return this.retry(async () => {
      const resp = await this.restClient.get('/book', {
        params: { token_id: tokenId },
      });

      const data = resp.data;
      const bids: OrderBookEntry[] = (data.bids || []).map((b: any) => ({
        price: parseFloat(b.price),
        size: parseFloat(b.size),
      }));
      const asks: OrderBookEntry[] = (data.asks || []).map((a: any) => ({
        price: parseFloat(a.price),
        size: parseFloat(a.size),
      }));

      // Sort: bids descending, asks ascending
      bids.sort((a, b) => b.price - a.price);
      asks.sort((a, b) => a.price - b.price);

      const bestBid = bids.length > 0 ? bids[0].price : 0;
      const bestAsk = asks.length > 0 ? asks[0].price : 1;
      const mid = (bestBid + bestAsk) / 2;

      return { bids, asks, bestBid, bestAsk, mid };
    });
  }

  /**
   * Get midpoint price via REST
   */
  async getMidpoint(tokenId: string): Promise<number> {
    return this.retry(async () => {
      const resp = await this.restClient.get('/midpoint', {
        params: { token_id: tokenId },
      });
      return parseFloat(resp.data.mid || '0.5');
    });
  }

  /**
   * Place a limit order using the SDK.
   * Uses createAndPostOrder with correct argument order:
   *   arg1 = UserOrder, arg2 = CreateOrderOptions, arg3 = OrderType
   */
  async createOrder(
    tokenId: string,
    side: 'BUY' | 'SELL',
    price: number,
    size: number,
    tickSize: string = '0.01',
    negRisk: boolean = false
  ): Promise<PostOrderResult> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      const sdk = await import('@polymarket/clob-client-v2');
      const sideEnum = side === 'BUY' ? sdk.Side.BUY : sdk.Side.SELL;

      const result = await this.sdkClient.createAndPostOrder(
        {
          tokenID: tokenId,
          price,
          size,
          side: sideEnum,
        },
        {
          tickSize,
          negRisk,
        },
        sdk.OrderType.GTC
      );

      const statusStr = result.status ? result.status.toString() : '';
      if (result.errorMsg || statusStr === '400' || statusStr === 'error' || !result.orderID) {
        const errorDetail = result.errorMsg || `status ${statusStr}`;
        logger.error(`Order rejected: ${side} ${size} @ ${price} - ${errorDetail}. RAW: ${JSON.stringify(result)}`);
        throw new Error(`Order rejected: ${errorDetail}`);
      }

      logger.info(`Order created: ${side} ${size} @ ${price}`, {
        orderId: result.orderID,
        status: result.status,
      });

      return {
        orderID: result.orderID,
        status: result.status,
      };
    });
  }

  /**
   * Cancel a specific order.
   * SDK expects an object: { orderID: string }
   */
  async cancelOrder(orderId: string): Promise<void> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      await this.sdkClient.cancelOrder({ orderID: orderId });
      logger.info(`Order cancelled: ${orderId}`);
    });
  }

  /**
   * Cancel all open orders
   */
  async cancelAllOrders(): Promise<void> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      await this.sdkClient.cancelAll();
      logger.info('All orders cancelled');
    });
  }

  /**
   * Get open orders
   */
  async getOpenOrders(marketTokenId?: string): Promise<ClobOrder[]> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      let orders;
      if (marketTokenId) {
        orders = await this.sdkClient.getOpenOrders({
          asset_id: marketTokenId,
        });
      } else {
        orders = await this.sdkClient.getOpenOrders();
      }
      return (orders || []) as ClobOrder[];
    });
  }

  /**
   * Get trades
   */
  async getTrades(marketTokenId?: string): Promise<any[]> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      let trades;
      if (marketTokenId) {
        trades = await this.sdkClient.getTrades({
          asset_id: marketTokenId,
        });
      } else {
        trades = await this.sdkClient.getTrades();
      }
      return trades || [];
    });
  }

  /**
   * Get the USDC balance (collateral).
   * Returns balance in USDC (divided by 1_000_000 since API returns micro-USDC).
   */
  async getBalanceAllowance(): Promise<{ balance: number }> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      try {
        const { createPublicClient, http } = await import('viem');
        const { polygon } = await import('viem/chains');
        
        const pubClient = createPublicClient({
          chain: polygon,
          transport: http('https://polygon-rpc.com')
        });
        
        const USDC_E = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';
        const balance = await pubClient.readContract({
          address: USDC_E,
          abi: [{ name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }],
          functionName: 'balanceOf',
          args: [this.depositWallet as `0x${string}`],
        });
        
        // Return balance divided by 1e6
        return { balance: Number(balance) / 1_000_000 };
      } catch (e) {
        return { balance: 1000 };
      }
    });
  }

  /**
   * Get reward percentages for all markets in real-time
   */
  async getRewardPercentages(): Promise<any[]> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      const res = await this.sdkClient.getRewardPercentages();
      return Array.isArray(res) ? res : [];
    });
  }

  /**
   * Get reward configurations for multiple markets from CLOB API.
   * Uses the bulk /rewards/markets/current endpoint which includes total_daily_rate
   * (native + sponsored), matching the Polymarket website display.
   * The per-market endpoint does NOT include sponsored rates.
   */
  async getMarketRewardConfigs(conditionIds: string[]): Promise<Map<string, {
    totalDailyRate: number;
    nativeDailyRate: number;
    sponsoredDailyRate: number;
    rewardsMinSize: number;
    rewardsMaxSpread: number;
  }>> {
    const result = new Map<string, {
      totalDailyRate: number;
      nativeDailyRate: number;
      sponsoredDailyRate: number;
      rewardsMinSize: number;
      rewardsMaxSpread: number;
    }>();

    const conditionSet = new Set(conditionIds.map(id => id.toLowerCase()));
    let cursor = '';
    let pages = 0;
    const maxPages = 100; // Increased safety limit since Polymarket has many pages

    try {
      do {
        pages++;
        const params: any = {};
        if (cursor && cursor !== 'LTE=') params.next_cursor = cursor;

        const url = `${this.host}/rewards/markets/current`;
        const resp = await axios.get(url, { params, timeout: 15000 });
        const body = resp.data;

        cursor = body.next_cursor || 'LTE=';

        for (const entry of body.data || []) {
          const entryConditionId = entry.condition_id.toLowerCase();
          if (conditionSet.has(entryConditionId)) {
            const nativeRate = (entry.rewards_config || []).reduce(
              (sum: number, c: any) => sum + (c.rate_per_day || 0), 0
            );
            result.set(entryConditionId, {
              totalDailyRate: entry.total_daily_rate ?? nativeRate,
              nativeDailyRate: entry.native_daily_rate ?? nativeRate,
              sponsoredDailyRate: entry.sponsored_daily_rate ?? 0,
              rewardsMinSize: entry.rewards_min_size || 0,
              rewardsMaxSpread: entry.rewards_max_spread || 0,
            });
          }
        }

        // Stop early if we found all markets
        if (result.size >= conditionIds.length) break;

      } while (cursor && cursor !== 'LTE=' && pages < maxPages);

      logger.info(`CLOB rewards: found ${result.size}/${conditionIds.length} markets in ${pages} page(s)`);
    } catch (error) {
      logger.error(`Failed to fetch CLOB rewards: ${(error as Error).message}`);
    }

    return result;
  }

  /**
   * Get total earnings for the user for a specific day
   */
  async getTotalEarningsForUserForDay(date: string): Promise<any> {
    if (!this.initialized) await this.init();

    return this.retry(async () => {
      const res = await this.sdkClient.getTotalEarningsForUserForDay(date);
      return res;
    });
  }

  /**
   * Check if the client has been initialized
   */
  isInitialized(): boolean {
    return this.initialized;
  }
}
