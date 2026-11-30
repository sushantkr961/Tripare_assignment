import { Router } from 'express';
import type { SupplierHotel, SupplierId } from '../types';
import { supplierAHotels, supplierBHotels } from './data';

/**
 * Mock supplier APIs, served by the same Express app:
 *   GET /supplierA/hotels?city=delhi
 *   GET /supplierB/hotels?city=delhi
 *
 * To test failure handling, a supplier can be switched off at runtime:
 *   POST /mock/suppliers/B/status   { "up": false }
 * or at startup with SUPPLIER_A_DOWN=true / SUPPLIER_B_DOWN=true.
 * A "down" supplier answers 503, like a real outage.
 */
const status: Record<SupplierId, boolean> = {
  A: process.env.SUPPLIER_A_DOWN !== 'true',
  B: process.env.SUPPLIER_B_DOWN !== 'true',
};

const data: Record<SupplierId, SupplierHotel[]> = { A: supplierAHotels, B: supplierBHotels };

export const isSupplierUp = (id: SupplierId): boolean => status[id];

export function supplierRouter(): Router {
  const router = Router();

  for (const id of ['A', 'B'] as const) {
    router.get(`/supplier${id}/hotels`, (req, res) => {
      if (!status[id]) {
        res.status(503).json({ error: `Supplier ${id} is unavailable` });
        return;
      }
      const city = typeof req.query.city === 'string' ? req.query.city.trim().toLowerCase() : undefined;
      res.json(city ? data[id].filter((h) => h.city === city) : data[id]);
    });
  }

  router.post('/mock/suppliers/:id/status', (req, res) => {
    const id = String(req.params.id).toUpperCase();
    if (id !== 'A' && id !== 'B') {
      res.status(404).json({ error: 'Unknown supplier, use A or B' });
      return;
    }
    if (typeof req.body?.up !== 'boolean') {
      res.status(400).json({ error: 'Body must be { "up": true | false }' });
      return;
    }
    status[id] = req.body.up;
    res.json({ supplier: `Supplier ${id}`, up: status[id] });
  });

  return router;
}
