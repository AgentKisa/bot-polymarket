/**
 * Parse Polymarket URL to extract event slug
 *
 * Supported formats:
 *  - https://polymarket.com/event/slug-name
 *  - https://polymarket.com/event/slug-name/market-slug
 *  - slug-name (raw slug)
 */
export function parsePolymarketInput(input: string): { eventSlug: string; marketSlug?: string } | null {
  const trimmed = input.trim();

  // Full URL
  // Matches https://polymarket.com/event/slug or https://polymarket.com/ru/event/slug
  const urlMatch = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?polymarket\.com\/(?:[a-z]{2}\/)?event\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?/
  );

  if (urlMatch) {
    return {
      eventSlug: urlMatch[1],
      marketSlug: urlMatch[2] || undefined,
    };
  }

  // Raw slug (no spaces, no slashes except maybe one)
  if (/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?$/.test(trimmed)) {
    const parts = trimmed.split('/');
    return {
      eventSlug: parts[0],
      marketSlug: parts[1] || undefined,
    };
  }

  return null;
}

/**
 * Determine if a string looks like a Polymarket URL or slug
 */
export function isPolymarketUrl(text: string): boolean {
  return parsePolymarketInput(text) !== null;
}
