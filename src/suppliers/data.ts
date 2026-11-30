import type { SupplierHotel } from '../types';

/**
 * Static mock data. Several hotel names appear in BOTH suppliers with different
 * prices so the "pick the cheaper offer" logic is meaningful:
 *
 *   delhi:  Holtin, Radison, Taj Palace, Lemon Tree are in both
 *           ITC Maurya only in A, The Oberoi + Ibis only in B
 *   mumbai: Trident + Novotel in both, Sea Princess only in A, JW Marriott only in B
 *   any other city (e.g. goa) returns an empty list
 */
export const supplierAHotels: SupplierHotel[] = [
  { hotelId: 'a1', name: 'Holtin', price: 6000, city: 'delhi', commissionPct: 10 },
  { hotelId: 'a2', name: 'Radison', price: 5900, city: 'delhi', commissionPct: 13 },
  { hotelId: 'a3', name: 'Taj Palace', price: 9800, city: 'delhi', commissionPct: 15 },
  { hotelId: 'a4', name: 'Lemon Tree', price: 3100, city: 'delhi', commissionPct: 8 },
  { hotelId: 'a5', name: 'ITC Maurya', price: 11200, city: 'delhi', commissionPct: 12 },
  { hotelId: 'a6', name: 'Trident', price: 8700, city: 'mumbai', commissionPct: 11 },
  { hotelId: 'a7', name: 'Novotel', price: 7400, city: 'mumbai', commissionPct: 9 },
  { hotelId: 'a8', name: 'Sea Princess', price: 6300, city: 'mumbai', commissionPct: 14 },
];

export const supplierBHotels: SupplierHotel[] = [
  { hotelId: 'b1', name: 'Holtin', price: 5340, city: 'delhi', commissionPct: 20 },
  { hotelId: 'b2', name: 'Radison', price: 6150, city: 'delhi', commissionPct: 18 },
  { hotelId: 'b3', name: 'Taj Palace', price: 9450, city: 'delhi', commissionPct: 16 },
  { hotelId: 'b4', name: 'Lemon Tree', price: 3100, city: 'delhi', commissionPct: 11 },
  { hotelId: 'b5', name: 'The Oberoi', price: 12800, city: 'delhi', commissionPct: 17 },
  { hotelId: 'b6', name: 'Ibis', price: 2900, city: 'delhi', commissionPct: 10 },
  { hotelId: 'b7', name: 'Trident', price: 8200, city: 'mumbai', commissionPct: 12 },
  { hotelId: 'b8', name: 'Novotel', price: 7900, city: 'mumbai', commissionPct: 10 },
  { hotelId: 'b9', name: 'JW Marriott', price: 13500, city: 'mumbai', commissionPct: 15 },
];
