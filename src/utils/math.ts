/**
 * Round price to tick size (default 1 cent = 0.01)
 */
export function roundToTick(price: number, tickSize: number = 0.01): number {
  return Math.round(price / tickSize) * tickSize;
}

/**
 * Clamp price to valid range based on tickSize
 */
export function clampPrice(price: number, tickSize: number = 0.01): number {
  return Math.max(tickSize, Math.min(1 - tickSize, roundToTick(price, tickSize)));
}

/**
 * Calculate midpoint from best bid and ask
 */
export function calculateMid(bestBid: number, bestAsk: number, tickSize: number = 0.01): number {
  return roundToTick((bestBid + bestAsk) / 2, tickSize);
}

/**
 * Calculate order price based on order book position strategy.
 * Aims for 2nd-3rd position in the book, not the best price.
 */
export function calculateOrderPrice(
  side: 'buy' | 'sell',
  bookSide: Array<{ price: number; size: number }>,
  mid: number,
  maxSpread: number,
  targetPosition: number = 1, // 0-indexed, 1 means 2nd order
  skewFactor: number = 0,
  tickSize: number = 0.01
): number {
  if (side === 'buy') {
    // Bids sorted descending (best first)
    const sorted = [...bookSide].sort((a, b) => b.price - a.price);

    if (sorted.length > targetPosition) {
      const targetPrice = sorted[targetPosition].price;
      // Check it's within reward range
      if (mid - targetPrice <= maxSpread) {
        return clampPrice(targetPrice - skewFactor, tickSize);
      }
    }

    // Fallback: mid minus 90% of max spread (to be safe but aggressive)
    return clampPrice(mid - maxSpread * 0.9 - skewFactor, tickSize);
  }

  // Sell side
  // Asks sorted ascending (best first)
  const sorted = [...bookSide].sort((a, b) => a.price - b.price);

  if (sorted.length > targetPosition) {
    const targetPrice = sorted[targetPosition].price;
    if (targetPrice - mid <= maxSpread) {
      return clampPrice(targetPrice + skewFactor, tickSize);
    }
  }

  // Fallback: mid plus 90% of max spread
  return clampPrice(mid + maxSpread * 0.9 + skewFactor, tickSize);
}

/**
 * Convert dollar amount to token size at given price
 */
export function dollarsToSize(dollars: number, price: number): number {
  if (price <= 0) return 0;
  return Math.floor(dollars / price);
}

/**
 * Format price as cents string (e.g., 0.67 => "67¢")
 */
export function formatCents(price: number): string {
  return `${Math.round(price * 100)}¢`;
}

/**
 * Format dollar amount
 */
export function formatDollars(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/**
 * Check if price is in extreme range (too close to 0 or 1)
 */
export function isPriceExtreme(price: number, threshold: number = 0.03): boolean {
  return price < threshold || price > (1 - threshold);
}

/**
 * Sleep utility
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
