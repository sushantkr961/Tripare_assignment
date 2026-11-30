import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import RedisMock from 'ioredis-mock';
import type Redis from 'ioredis';
import { createApp } from '../src/app';
import { HotelStore } from '../src/cache/hotelStore';
import { HotelService } from '../src/hotels/hotelService';
import { selectBestOffers } from '../src/lib/selectBestOffers';
import { supplierAHotels, supplierBHotels } from '../src/suppliers/data';
import type { WorkflowResult } from '../src/types';

/**
 * API tests. The Temporal workflow is replaced by a fake that runs the same
 * merge + save logic in-process, so these tests need no Temporal server.
 */
function setup(failed: Array<'A' | 'B'> = []) {
  const redis = new RedisMock() as unknown as Redis;
  const store = new HotelStore(redis, 300, 86400);
  const down = new Set<'A' | 'B'>(failed);
  const runWorkflow = vi.fn(async (city: string): Promise<WorkflowResult> => {
    if (down.size === 2) {
      // Same shape as Temporal's WorkflowFailedError -> ApplicationFailure('AllSuppliersDown')
      throw Object.assign(new Error('Workflow execution failed'), {
        cause: { type: 'AllSuppliersDown', message: 'All suppliers are unavailable' },
      });
    }
    const lists = [
      { supplier: 'A' as const, hotels: supplierAHotels.filter((h) => h.city === city) },
      { supplier: 'B' as const, hotels: supplierBHotels.filter((h) => h.city === city) },
    ].filter((l) => !down.has(l.supplier));
    const hotels = selectBestOffers(lists);
    await store.save(city, hotels);
    return { city, hotels, failedSuppliers: [...down] };
  });
  const app = createApp({
    hotelService: new HotelService(runWorkflow, store),
    healthChecks: {
      supplier: async (id) => ({ up: !down.has(id), latencyMs: 1 }),
      redis: async () => true,
      temporal: async () => true,
    },
  });
  return { app, runWorkflow, redis, down };
}

describe('GET /api/hotels', () => {
  beforeEach(async () => {
    await (new RedisMock() as unknown as Redis).flushall();
  });

  it('returns the deduplicated best offers in the required format', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/hotels?city=delhi').expect(200);
    expect(res.body).toHaveLength(7);
    expect(res.body).toContainEqual({ name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 });
    expect(res.body).toContainEqual({ name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 });
    expect(Object.keys(res.body[0]).sort()).toEqual(['commissionPct', 'name', 'price', 'supplier']);
    expect(res.headers['x-data-source']).toBe('workflow');
  });

  it('filters by price range using Redis', async () => {
    const { app, runWorkflow } = setup();
    await request(app).get('/api/hotels?city=delhi').expect(200);
    const res = await request(app).get('/api/hotels?city=delhi&minPrice=3000&maxPrice=6000').expect(200);
    expect(res.body.map((h: { name: string }) => h.name)).toEqual(['Lemon Tree', 'Holtin', 'Radison']);
    expect(res.headers['x-data-source']).toBe('cache');
    expect(runWorkflow).toHaveBeenCalledTimes(1);
  });

  it('runs the workflow first when the city is not in Redis yet', async () => {
    const { app, runWorkflow } = setup();
    const res = await request(app).get('/api/hotels?city=mumbai&minPrice=7000&maxPrice=9000').expect(200);
    expect(runWorkflow).toHaveBeenCalledTimes(1);
    expect(res.body.map((h: { name: string }) => h.name)).toEqual(['Novotel', 'Trident']);
  });

  it('returns an empty list for a city with no hotels', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/hotels?city=goa').expect(200);
    expect(res.body).toEqual([]);
  });

  it('returns partial results and a header when one supplier is down', async () => {
    const { app } = setup(['B']);
    const res = await request(app).get('/api/hotels?city=delhi').expect(200);
    expect(res.headers['x-failed-suppliers']).toBe('B');
    expect(res.body.every((h: { supplier: string }) => h.supplier === 'Supplier A')).toBe(true);
  });

  it('serves the last good list (stale) when ALL suppliers are down', async () => {
    const { app, down } = setup();
    await request(app).get('/api/hotels?city=delhi').expect(200); // saves a good list
    down.add('A');
    down.add('B');
    const res = await request(app).get('/api/hotels?city=delhi').expect(200);
    expect(res.headers['x-data-source']).toBe('stale');
    expect(res.headers['x-data-stale']).toBe('true');
    expect(res.headers['x-stale-since']).toMatch(/^\d{4}-/);
    expect(res.headers['x-failed-suppliers']).toBe('A,B');
    expect(res.body).toHaveLength(7);
  });

  it('applies the price filter in Redis to the stale list too', async () => {
    const { app, down, redis } = setup();
    await request(app).get('/api/hotels?city=delhi').expect(200);
    const fresh = HotelStore.keys('delhi');
    await redis.del(fresh.byPrice, fresh.data, fresh.meta); // fresh copy expired
    down.add('A');
    down.add('B');
    const res = await request(app).get('/api/hotels?city=delhi&minPrice=3000&maxPrice=6000').expect(200);
    expect(res.headers['x-data-source']).toBe('stale');
    expect(res.body.map((h: { name: string }) => h.name)).toEqual(['Lemon Tree', 'Holtin', 'Radison']);
  });

  it('returns 503 when all suppliers are down and there is no last good list', async () => {
    const { app } = setup(['A', 'B']);
    const res = await request(app).get('/api/hotels?city=delhi').expect(503);
    expect(res.body.error).toContain('unavailable');
  });

  it.each([
    ['/api/hotels', 'city is required'],
    ['/api/hotels?city=delhi&minPrice=abc', 'minPrice must be a non-negative number'],
    ['/api/hotels?city=delhi&minPrice=6000&maxPrice=1000', 'minPrice cannot be greater than maxPrice'],
    ['/api/hotels?city=del123', 'city must contain letters only'],
  ])('rejects bad input %s', async (url, message) => {
    const { app } = setup();
    const res = await request(app).get(url).expect(400);
    expect(res.body.error).toContain(message);
  });
});

describe('mock suppliers', () => {
  it('serve hotels filtered by city', async () => {
    const { app } = setup();
    const res = await request(app).get('/supplierA/hotels?city=delhi').expect(200);
    expect(res.body.every((h: { city: string }) => h.city === 'delhi')).toBe(true);
  });

  it('can be switched down and up for testing', async () => {
    const { app } = setup();
    await request(app).post('/mock/suppliers/B/status').send({ up: false }).expect(200);
    await request(app).get('/supplierB/hotels').expect(503);
    await request(app).post('/mock/suppliers/B/status').send({ up: true }).expect(200);
    await request(app).get('/supplierB/hotels').expect(200);
  });
});

describe('GET /health', () => {
  it('is ok when everything is up', async () => {
    const { app } = setup();
    const res = await request(app).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.suppliers.supplierA.status).toBe('up');
    expect(res.body.suppliers.supplierB.status).toBe('up');
  });

  it('is degraded when one supplier is down', async () => {
    const { app } = setup(['A']);
    const res = await request(app).get('/health').expect(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.suppliers.supplierA.status).toBe('down');
  });

  it('is down (503) when both suppliers are down', async () => {
    const { app } = setup(['A', 'B']);
    const res = await request(app).get('/health').expect(503);
    expect(res.body.status).toBe('down');
  });
});
