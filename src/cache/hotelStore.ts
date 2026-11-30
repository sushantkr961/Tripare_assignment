import type Redis from 'ioredis';
import type { HotelOffer } from '../types';
import { normaliseName } from '../lib/selectBestOffers';

/** "fresh" = the current list (short TTL). "stale" = last good list, kept longer as a fallback. */
export type StoreVariant = 'fresh' | 'stale';

/**
 * Stores the deduplicated list for a city in Redis and filters by price INSIDE Redis.
 *
 * Layout per city and variant (variant is "fresh" or "stale"):
 *   hotels:{city}:{variant}:by_price  -> SORTED SET  member = normalised hotel name, score = price
 *   hotels:{city}:{variant}:data      -> HASH        field  = normalised hotel name, value = JSON offer
 *   hotels:{city}:{variant}:meta      -> STRING      { count, savedAt } - marks the city as cached
 *
 * Every save writes both copies in one MULTI/EXEC:
 *   - fresh expires after cacheTtlSeconds (default 5 min)
 *   - stale expires after staleTtlSeconds (default 24 h) and is only read when
 *     ALL suppliers are down, so users still get the last known prices.
 *
 * Price filtering is a single ZRANGE ... BYSCORE on the sorted set (O(log N + M)),
 * followed by HMGET for just the matching hotels.
 */
export class HotelStore {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
    private readonly staleTtlSeconds: number = 24 * 60 * 60,
  ) {}

  static keys(city: string, variant: StoreVariant = 'fresh') {
    const prefix = `hotels:${city.trim().toLowerCase()}:${variant}`;
    return { byPrice: `${prefix}:by_price`, data: `${prefix}:data`, meta: `${prefix}:meta` };
  }

  /** Replace both the fresh and the stale copy for a city atomically, each with its own TTL. */
  async save(city: string, hotels: HotelOffer[]): Promise<void> {
    const tx = this.redis.multi();
    const savedAt = new Date().toISOString();

    for (const [variant, ttl] of [
      ['fresh', this.ttlSeconds],
      ['stale', this.staleTtlSeconds],
    ] as const) {
      const { byPrice, data, meta } = HotelStore.keys(city, variant);
      tx.del(byPrice, data);

      if (hotels.length > 0) {
        const zargs: Array<string | number> = [];
        const hargs: string[] = [];
        for (const h of hotels) {
          const member = normaliseName(h.name);
          zargs.push(h.price, member);
          hargs.push(member, JSON.stringify(h));
        }
        tx.zadd(byPrice, ...zargs).hset(data, ...hargs).expire(byPrice, ttl).expire(data, ttl);
      }

      // Meta marks the city as cached even when the list is empty ("no results" is a valid answer).
      tx.set(meta, JSON.stringify({ count: hotels.length, savedAt }), 'EX', ttl);
    }

    const results = await tx.exec();
    const failed = results?.find(([err]) => err);
    if (failed) throw failed[0];
  }

  /** True if this city's list is in Redis (and not expired). */
  async has(city: string, variant: StoreVariant = 'fresh'): Promise<boolean> {
    return (await this.redis.exists(HotelStore.keys(city, variant).meta)) === 1;
  }

  /** When the stored copy was saved, or null if there is none. */
  async savedAt(city: string, variant: StoreVariant = 'fresh'): Promise<string | null> {
    const raw = await this.redis.get(HotelStore.keys(city, variant).meta);
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as { savedAt?: string }).savedAt ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Hotels for a city with min <= price <= max, cheapest first.
   * Either bound can be left out (open-ended range).
   */
  async findByPriceRange(
    city: string,
    min?: number,
    max?: number,
    variant: StoreVariant = 'fresh',
  ): Promise<HotelOffer[]> {
    const { byPrice, data } = HotelStore.keys(city, variant);
    const lo = min === undefined ? '-inf' : String(min);
    const hi = max === undefined ? '+inf' : String(max);

    // ZRANGE ... BYSCORE (Redis 6.2+) replaces the deprecated ZRANGEBYSCORE.
    const members = await this.redis.zrange(byPrice, lo, hi, 'BYSCORE');
    if (members.length === 0) return [];

    const values = await this.redis.hmget(data, ...members);
    return values
      .filter((v): v is string => typeof v === 'string')
      .map((v) => JSON.parse(v) as HotelOffer);
  }
}
