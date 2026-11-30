import { describe, expect, it } from 'vitest';
import { selectBestOffers } from '../../src/lib/selectBestOffers';
import { supplierAHotels, supplierBHotels } from '../../src/suppliers/data';

const delhi = (list: typeof supplierAHotels) => list.filter((h) => h.city === 'delhi');

describe('selectBestOffers', () => {
  it('keeps the cheaper offer when both suppliers have the same hotel', () => {
    const result = selectBestOffers([
      { supplier: 'A', hotels: delhi(supplierAHotels) },
      { supplier: 'B', hotels: delhi(supplierBHotels) },
    ]);
    const byName = Object.fromEntries(result.map((h) => [h.name, h]));

    expect(byName['Holtin']).toEqual({ name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 });
    expect(byName['Radison']).toEqual({ name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 });
    expect(byName['Taj Palace'].supplier).toBe('Supplier B');
  });

  it('keeps hotels that only one supplier has', () => {
    const result = selectBestOffers([
      { supplier: 'A', hotels: delhi(supplierAHotels) },
      { supplier: 'B', hotels: delhi(supplierBHotels) },
    ]);
    const names = result.map((h) => h.name);
    expect(names).toContain('ITC Maurya'); // A only
    expect(names).toContain('The Oberoi'); // B only
    expect(names).toContain('Ibis'); // B only
  });

  it('returns each hotel once (deduplicated) and sorted by price', () => {
    const result = selectBestOffers([
      { supplier: 'A', hotels: delhi(supplierAHotels) },
      { supplier: 'B', hotels: delhi(supplierBHotels) },
    ]);
    expect(result).toHaveLength(7);
    expect(new Set(result.map((h) => h.name.toLowerCase())).size).toBe(result.length);
    const prices = result.map((h) => h.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('breaks a price tie by higher commission', () => {
    const result = selectBestOffers([
      { supplier: 'A', hotels: delhi(supplierAHotels) },
      { supplier: 'B', hotels: delhi(supplierBHotels) },
    ]);
    const lemon = result.find((h) => h.name === 'Lemon Tree');
    expect(lemon).toEqual({ name: 'Lemon Tree', price: 3100, supplier: 'Supplier B', commissionPct: 11 });
  });

  it('matches names case- and space-insensitively', () => {
    const result = selectBestOffers([
      { supplier: 'A', hotels: [{ hotelId: 'a', name: 'holtin ', price: 100, city: 'x', commissionPct: 1 }] },
      { supplier: 'B', hotels: [{ hotelId: 'b', name: 'Holtin', price: 90, city: 'x', commissionPct: 2 }] },
    ]);
    expect(result).toEqual([{ name: 'Holtin', price: 90, supplier: 'Supplier B', commissionPct: 2 }]);
  });

  it('works when only one supplier responded', () => {
    const result = selectBestOffers([{ supplier: 'A', hotels: delhi(supplierAHotels) }]);
    expect(result).toHaveLength(5);
    expect(result.every((h) => h.supplier === 'Supplier A')).toBe(true);
  });

  it('skips invalid entries and handles empty lists', () => {
    expect(selectBestOffers([{ supplier: 'A', hotels: [] }, { supplier: 'B', hotels: [] }])).toEqual([]);
    const bad = [{ hotelId: 'x', name: '', price: 10, city: 'x', commissionPct: 1 }];
    expect(selectBestOffers([{ supplier: 'A', hotels: bad }])).toEqual([]);
  });
});
