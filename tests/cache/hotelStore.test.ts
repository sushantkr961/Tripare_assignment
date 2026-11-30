import { beforeEach, describe, expect, it } from 'vitest';
import RedisMock from 'ioredis-mock';
import type Redis from 'ioredis';
import { HotelStore } from '../../src/cache/hotelStore';
import type { HotelOffer } from '../../src/types';

const hotels: HotelOffer[] = [
  { name: 'Ibis', price: 2900, supplier: 'Supplier B', commissionPct: 10 },
  { name: 'Lemon Tree', price: 3100, supplier: 'Supplier B', commissionPct: 11 },
  { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
  { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 },
  { name: 'Taj Palace', price: 9450, supplier: 'Supplier B', commissionPct: 16 },
];

describe('HotelStore (Redis sorted set)', () => {
  let redis: Redis;
  let store: HotelStore;

  beforeEach(async () => {
    redis = new RedisMock() as unknown as Redis;
    await redis.flushall();
    store = new HotelStore(redis, 300);
    await store.save('delhi', hotels);
  });

  it('filters by price range inside Redis, cheapest first', async () => {
    const result = await store.findByPriceRange('delhi', 3000, 6000);
    expect(result.map((h) => h.name)).toEqual(['Lemon Tree', 'Holtin', 'Radison']);
  });

  it('treats the bounds as inclusive', async () => {
    const result = await store.findByPriceRange('delhi', 5340, 5340);
    expect(result).toEqual([hotels[2]]);
  });

  it('supports open-ended ranges', async () => {
    expect((await store.findByPriceRange('delhi', 9000)).map((h) => h.name)).toEqual(['Taj Palace']);
    expect((await store.findByPriceRange('delhi', undefined, 3000)).map((h) => h.name)).toEqual(['Ibis']);
  });

  it('returns an empty list when nothing matches', async () => {
    expect(await store.findByPriceRange('delhi', 20000, 30000)).toEqual([]);
  });

  it('marks a city as cached, even with zero hotels', async () => {
    expect(await store.has('delhi')).toBe(true);
    expect(await store.has('goa')).toBe(false);
    await store.save('goa', []);
    expect(await store.has('goa')).toBe(true);
    expect(await store.findByPriceRange('goa', 0, 100000)).toEqual([]);
  });

  it('replaces old data on save', async () => {
    await store.save('delhi', [hotels[0]]);
    expect(await store.findByPriceRange('delhi')).toEqual([hotels[0]]);
  });

  it('keeps a longer-lived stale copy alongside the fresh one', async () => {
    expect(await store.has('delhi', 'stale')).toBe(true);
    const staleTtl = await redis.ttl(HotelStore.keys('delhi', 'stale').byPrice);
    expect(staleTtl).toBeGreaterThan(300);
    expect((await store.findByPriceRange('delhi', 3000, 6000, 'stale')).map((h) => h.name)).toEqual([
      'Lemon Tree',
      'Holtin',
      'Radison',
    ]);
    expect(await store.savedAt('delhi', 'stale')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('still serves the stale copy after the fresh copy expires', async () => {
    const fresh = HotelStore.keys('delhi', 'fresh');
    await redis.del(fresh.byPrice, fresh.data, fresh.meta); // simulate TTL expiry
    expect(await store.has('delhi')).toBe(false);
    expect(await store.findByPriceRange('delhi', undefined, undefined, 'stale')).toHaveLength(5);
  });

  it('sets a TTL on the keys', async () => {
    const ttl = await redis.ttl(HotelStore.keys('delhi').byPrice);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
  });
});
