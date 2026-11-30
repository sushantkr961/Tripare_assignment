import type { HotelOffer, WorkflowResult } from '../types';
import type { HotelStore } from '../cache/hotelStore';
import { isAllSuppliersDown } from '../errors';

export type RunWorkflow = (city: string) => Promise<WorkflowResult>;

export interface HotelQueryResult {
  hotels: HotelOffer[];
  failedSuppliers: WorkflowResult['failedSuppliers'];
  source: 'workflow' | 'cache' | 'stale';
  /** Set when source is "stale": when that last good list was saved. */
  staleSince?: string;
}

/**
 * - No price range: always run the Temporal workflow (fresh supplier data). The workflow
 *   also saves the list to Redis.
 * - With a price range: use the Redis copy if it exists, otherwise run the workflow first
 *   to fill Redis; the filtering itself always happens in Redis (ZRANGE ... BYSCORE).
 * - If ALL suppliers are down: serve the last good list for the city from Redis
 *   (marked stale) instead of failing. With no last good list, the error is rethrown (503).
 */
export class HotelService {
  constructor(
    private readonly runWorkflow: RunWorkflow,
    private readonly store: HotelStore,
  ) {}

  async getHotels(city: string, minPrice?: number, maxPrice?: number): Promise<HotelQueryResult> {
    const hasRange = minPrice !== undefined || maxPrice !== undefined;

    try {
      if (!hasRange) {
        const result = await this.runWorkflow(city);
        return { hotels: result.hotels, failedSuppliers: result.failedSuppliers, source: 'workflow' };
      }

      let failedSuppliers: WorkflowResult['failedSuppliers'] = [];
      let source: HotelQueryResult['source'] = 'cache';
      if (!(await this.store.has(city))) {
        const result = await this.runWorkflow(city);
        failedSuppliers = result.failedSuppliers;
        source = 'workflow';
      }

      const hotels = await this.store.findByPriceRange(city, minPrice, maxPrice);
      return { hotels, failedSuppliers, source };
    } catch (err) {
      if (!isAllSuppliersDown(err) || !(await this.store.has(city, 'stale'))) throw err;

      // Graceful degradation: last known prices, still filtered inside Redis.
      const hotels = await this.store.findByPriceRange(city, minPrice, maxPrice, 'stale');
      const staleSince = (await this.store.savedAt(city, 'stale')) ?? undefined;
      return { hotels, failedSuppliers: ['A', 'B'], source: 'stale', staleSince };
    }
  }
}
