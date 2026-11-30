import { ApplicationFailure, log, proxyActivities } from '@temporalio/workflow';
import type * as activities from './activities';
import { selectBestOffers } from '../lib/selectBestOffers';
import type { SupplierId, SupplierResult, WorkflowResult } from '../types';

// Supplier calls: short timeout, 3 attempts with backoff (1s, 2s).
const { fetchSupplierHotels } = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 seconds',
  retry: { initialInterval: '1 second', backoffCoefficient: 2, maximumAttempts: 3 },
});

const { saveHotelsToRedis } = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 seconds',
  retry: { initialInterval: '500 milliseconds', maximumAttempts: 3 },
});

const SUPPLIERS: SupplierId[] = ['A', 'B'];

/**
 * 1. Call Supplier A and Supplier B in parallel.
 * 2. Dedupe by hotel name and keep the cheaper offer (or the only one).
 * 3. Save the result in Redis for price filtering.
 * 4. Return the list.
 *
 * If one supplier is down after its retries, the workflow still returns the other
 * supplier's hotels and reports which one failed. Only if BOTH fail does it fail.
 */
export async function hotelOffersWorkflow(city: string): Promise<WorkflowResult> {
  const normalisedCity = city.trim().toLowerCase();
  log.info('Hotel offers workflow started', { city: normalisedCity });

  const settled = await Promise.allSettled(SUPPLIERS.map((s) => fetchSupplierHotels(s, normalisedCity)));

  const results: SupplierResult[] = settled.map((r, i) =>
    r.status === 'fulfilled'
      ? { supplier: SUPPLIERS[i], ok: true, hotels: r.value }
      : { supplier: SUPPLIERS[i], ok: false, hotels: [], error: String(r.reason?.cause?.message ?? r.reason?.message ?? r.reason) },
  );

  const failedSuppliers = results.filter((r) => !r.ok).map((r) => r.supplier);
  for (const r of results.filter((x) => !x.ok)) {
    log.warn('Supplier failed after retries, continuing without it', { supplier: r.supplier, error: r.error });
  }

  if (failedSuppliers.length === SUPPLIERS.length) {
    throw ApplicationFailure.nonRetryable('All suppliers are unavailable', 'AllSuppliersDown');
  }

  const hotels = selectBestOffers(results.filter((r) => r.ok));
  await saveHotelsToRedis(normalisedCity, hotels);

  log.info('Hotel offers workflow completed', { city: normalisedCity, count: hotels.length, failedSuppliers });
  return { city: normalisedCity, hotels, failedSuppliers };
}
