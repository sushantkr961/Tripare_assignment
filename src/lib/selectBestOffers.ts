import type { HotelOffer, SupplierHotel, SupplierId } from '../types';
import { supplierLabel } from '../types';

/**
 * Dedupe hotels by name and keep the cheapest offer for each one.
 *
 * - Names are compared case- and whitespace-insensitively ("Holtin " == "holtin").
 * - If only one supplier has a hotel, that offer is kept.
 * - Tie on price: the higher commission wins (better for us); if that also ties,
 *   the first supplier in the input order wins, so the result is deterministic.
 * - Output is sorted by price ascending, then name.
 *
 * Pure function with no I/O: safe to call from inside a Temporal workflow.
 */
export function selectBestOffers(
  lists: Array<{ supplier: SupplierId; hotels: SupplierHotel[] }>,
): HotelOffer[] {
  const best = new Map<string, HotelOffer>();

  for (const { supplier, hotels } of lists) {
    for (const hotel of hotels) {
      if (!isValidHotel(hotel)) continue;

      const key = normaliseName(hotel.name);
      const candidate: HotelOffer = {
        name: hotel.name.trim(),
        price: hotel.price,
        supplier: supplierLabel(supplier),
        commissionPct: hotel.commissionPct,
      };

      const current = best.get(key);
      if (!current || isBetter(candidate, current)) {
        best.set(key, candidate);
      }
    }
  }

  return [...best.values()].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}

function isBetter(candidate: HotelOffer, current: HotelOffer): boolean {
  if (candidate.price !== current.price) return candidate.price < current.price;
  return candidate.commissionPct > current.commissionPct;
}

function isValidHotel(hotel: SupplierHotel): boolean {
  return (
    typeof hotel?.name === 'string' &&
    hotel.name.trim().length > 0 &&
    typeof hotel.price === 'number' &&
    Number.isFinite(hotel.price) &&
    hotel.price >= 0
  );
}

export const normaliseName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');
