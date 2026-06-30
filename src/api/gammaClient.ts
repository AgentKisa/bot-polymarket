import axios, { AxiosInstance, AxiosError } from 'axios';
import { logger } from '../utils/logger';
import { sleep } from '../utils/math';

export interface GammaEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  active: boolean;
  closed: boolean;
  markets: GammaMarket[];
}

export interface GammaMarket {
  id: string;
  question: string;
  conditionId: string;
  slug: string;
  active: boolean;
  closed: boolean;
  endDate: string;
  outcomePrices: string; // JSON string like "[0.67, 0.33]"
  outcomes: string; // JSON string like '["Yes", "No"]'
  clobTokenIds: string; // JSON string like '["tokenId1", "tokenId2"]'
  rewardsMinSize: number;
  rewardsMaxSpread: number;
  rewardsRate: number; // daily rewards
  volume: number;
  liquidity: number;
  negRisk: boolean;
  tickSize?: string;
  acceptingOrders?: boolean;
  enableOrderBook?: boolean;
  restricted?: boolean;
  competitive?: number;
  clobRewards?: Array<{ rewardsDailyRate: number }>;
}

export interface ParsedMarketInfo {
  id: string;
  question: string;
  conditionId: string;
  slug: string;
  active: boolean;
  closed: boolean;
  endDate: string;
  yesPrice: number;
  noPrice: number;
  tokenIdYes: string;
  tokenIdNo: string;
  rewardsMinSize: number;
  rewardsMaxSpread: number;
  rewardsRate: number;
  negRisk: boolean;
  tickSize: string;
  acceptingOrders: boolean;
  enableOrderBook: boolean;
  restricted: boolean;
  marketCompetitiveness: number;
}

export class GammaClient {
  private client: AxiosInstance;

  constructor(baseUrl: string = 'https://gamma-api.polymarket.com') {
    this.client = axios.create({
      baseURL: baseUrl,
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  private async retryRequest<T>(fn: () => Promise<T>, retries: number = 3): Promise<T> {
    for (let i = 0; i < retries; i++) {
      try {
        return await fn();
      } catch (error) {
        const axError = error as AxiosError;
        if (i === retries - 1) throw error;
        const waitMs = (i + 1) * 2000;
        logger.warn(`Gamma API request failed (attempt ${i + 1}/${retries}): ${axError.message}. Retrying in ${waitMs}ms`);
        await sleep(waitMs);
      }
    }
    throw new Error('Unreachable');
  }

  /**
   * Fetch event by slug. Returns the event with all its markets.
   */
  async getEventBySlug(slug: string): Promise<GammaEvent | null> {
    return this.retryRequest(async () => {
      // Try the path endpoint first
      try {
        const resp = await this.client.get(`/events/slug/${slug}`);
        if (resp.data) return resp.data as GammaEvent;
      } catch {
        // Fallback to query parameter
      }

      // Try query parameter
      const resp = await this.client.get('/events', { params: { slug } });
      const events = resp.data;
      if (Array.isArray(events) && events.length > 0) {
        return events[0] as GammaEvent;
      }

      return null;
    });
  }

  /**
   * Fetch market by slug
   */
  async getMarketBySlug(slug: string): Promise<GammaMarket | null> {
    return this.retryRequest(async () => {
      try {
        const resp = await this.client.get(`/markets/slug/${slug}`);
        if (resp.data) return resp.data as GammaMarket;
      } catch {
        // Fallback
      }

      const resp = await this.client.get('/markets', { params: { slug } });
      const markets = resp.data;
      if (Array.isArray(markets) && markets.length > 0) {
        return markets[0] as GammaMarket;
      }

      return null;
    });
  }

  /**
   * Fetch market by condition ID
   */
  async getMarketByConditionId(conditionId: string): Promise<GammaMarket | null> {
    return this.retryRequest(async () => {
      const resp = await this.client.get('/markets', {
        params: { condition_id: conditionId },
      });
      const markets = resp.data;
      if (Array.isArray(markets) && markets.length > 0) {
        return markets[0] as GammaMarket;
      }
      return null;
    });
  }

  /**
   * Parse a Gamma market into a cleaner format
   */
  parseMarket(market: GammaMarket): ParsedMarketInfo {
    let prices: number[] = [];
    try {
      prices = JSON.parse(market.outcomePrices || '[]');
    } catch {
      prices = [0.5, 0.5];
    }

    let tokenIds: string[] = [];
    try {
      tokenIds = JSON.parse(market.clobTokenIds || '[]');
    } catch {
      tokenIds = [];
    }

    return {
      id: market.id,
      question: market.question,
      conditionId: market.conditionId,
      slug: market.slug,
      active: market.active,
      closed: market.closed,
      endDate: market.endDate,
      yesPrice: prices[0] || 0.5,
      noPrice: prices[1] || 0.5,
      tokenIdYes: tokenIds[0] || '',
      tokenIdNo: tokenIds[1] || '',
      rewardsMinSize: market.rewardsMinSize || 0,
      // API returns 4.5 for 4.5%, we need it as a probability (0.045)
      rewardsMaxSpread: market.rewardsMaxSpread ? market.rewardsMaxSpread / 100 : 0,
      // API returns rewards daily rate inside clobRewards array
      rewardsRate: market.rewardsRate || (market.clobRewards && market.clobRewards.length > 0 ? market.clobRewards[0].rewardsDailyRate : 0),
      negRisk: market.negRisk || false,
      tickSize: market.tickSize || '0.01',
      acceptingOrders: market.acceptingOrders !== false, // default true
      enableOrderBook: market.enableOrderBook !== false, // default true
      restricted: market.restricted === true, // default false
      marketCompetitiveness: market.competitive || 0,
    };
  }
}
