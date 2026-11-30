import { Router, type Request, type Response } from 'express';
import type { HotelService } from './hotelService';

export class ValidationError extends Error {}

/** Parses an optional non-negative number query param. */
function parsePrice(value: unknown, field: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a single number`);
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${field} must be a non-negative number`);
  return n;
}

export function parseHotelQuery(query: Request['query']) {
  const city = typeof query.city === 'string' ? query.city.trim().toLowerCase() : '';
  if (!city) throw new ValidationError('city is required, e.g. /api/hotels?city=delhi');
  if (!/^[a-z][a-z\s-]{0,49}$/.test(city)) throw new ValidationError('city must contain letters only');

  const minPrice = parsePrice(query.minPrice, 'minPrice');
  const maxPrice = parsePrice(query.maxPrice, 'maxPrice');
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new ValidationError('minPrice cannot be greater than maxPrice');
  }
  return { city, minPrice, maxPrice };
}

/**
 * GET /api/hotels?city=delhi
 * GET /api/hotels?city=delhi&minPrice=3000&maxPrice=6000
 *
 * Body is exactly the array format from the assignment.
 * Extra info goes in headers so the body stays clean:
 *   X-Data-Source:      workflow | cache | stale
 *   X-Failed-Suppliers: e.g. "B" when Supplier B was down (partial result)
 *   X-Data-Stale / X-Stale-Since: both suppliers down, last good list served
 */
export function hotelRouter(service: HotelService): Router {
  const router = Router();

  router.get('/api/hotels', async (req: Request, res: Response) => {
    const { city, minPrice, maxPrice } = parseHotelQuery(req.query);
    const result = await service.getHotels(city, minPrice, maxPrice);

    res.setHeader('X-Data-Source', result.source);
    if (result.source === 'stale') {
      res.setHeader('X-Data-Stale', 'true');
      if (result.staleSince) res.setHeader('X-Stale-Since', result.staleSince);
      req.log?.warn({ city, staleSince: result.staleSince }, 'All suppliers down: serving last good list from Redis');
    }
    if (result.failedSuppliers.length > 0) {
      res.setHeader('X-Failed-Suppliers', result.failedSuppliers.join(','));
      req.log?.warn({ city, failedSuppliers: result.failedSuppliers }, 'Partial result: some suppliers failed');
    }
    res.json(result.hotels);
  });

  return router;
}
