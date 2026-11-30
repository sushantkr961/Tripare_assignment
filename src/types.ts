export type SupplierId = 'A' | 'B';

/** A hotel as returned by a supplier API. */
export interface SupplierHotel {
  hotelId: string;
  name: string;
  price: number;
  city: string;
  commissionPct: number;
}

/** The best offer for one hotel, in the response format the assignment asks for. */
export interface HotelOffer {
  name: string;
  price: number;
  supplier: string; // "Supplier A" | "Supplier B"
  commissionPct: number;
}

/** Result of one supplier call inside the workflow. */
export interface SupplierResult {
  supplier: SupplierId;
  ok: boolean;
  hotels: SupplierHotel[];
  error?: string;
}

export interface WorkflowResult {
  city: string;
  hotels: HotelOffer[];
  failedSuppliers: SupplierId[];
}

export const supplierLabel = (id: SupplierId): string => `Supplier ${id}`;
