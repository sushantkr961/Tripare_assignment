import { ApplicationFailure, log } from '@temporalio/activity';
import { config } from '../config';
import { HotelStore } from '../cache/hotelStore';
import { getRedis } from '../redis';
import type { HotelOffer, SupplierHotel, SupplierId } from '../types';

/**
 * Activities = the steps that touch the outside world (HTTP, Redis).
 * Temporal retries them automatically using the retry policy set in the workflow.
 */

/** Call one supplier's hotel API for a city. */
export async function fetchSupplierHotels(supplier: SupplierId, city: string): Promise<SupplierHotel[]> {
  const url = `${config.supplierBaseUrl}/supplier${supplier}/hotels?city=${encodeURIComponent(city)}`;
  const started = Date.now();

  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(config.supplierTimeoutMs) });
  } catch (err) {
    // Network error or timeout: retryable.
    log.warn('Supplier request failed', { supplier, city, error: (err as Error).message });
    throw err;
  }

  if (res.status >= 500 || res.status === 429) {
    log.warn('Supplier unavailable', { supplier, city, status: res.status });
    throw ApplicationFailure.retryable(`Supplier ${supplier} returned ${res.status}`, 'SupplierUnavailable');
  }
  if (!res.ok) {
    // 4xx (other than 429) will not fix itself on retry.
    throw ApplicationFailure.nonRetryable(`Supplier ${supplier} returned ${res.status}`, 'SupplierBadRequest');
  }

  const body: unknown = await res.json();
  if (!Array.isArray(body)) {
    throw ApplicationFailure.nonRetryable(`Supplier ${supplier} returned an invalid payload`, 'SupplierBadPayload');
  }

  log.info('Supplier responded', { supplier, city, count: body.length, ms: Date.now() - started });
  return body as SupplierHotel[];
}

/** Save the deduplicated list for a city in Redis (sorted set by price + hash of offers). */
export async function saveHotelsToRedis(city: string, hotels: HotelOffer[]): Promise<void> {
  const store = new HotelStore(getRedis(), config.cacheTtlSeconds, config.staleTtlSeconds);
  await store.save(city, hotels);
  log.info('Saved hotels to Redis', { city, count: hotels.length });
}
