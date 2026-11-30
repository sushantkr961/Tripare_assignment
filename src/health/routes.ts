import { Router } from 'express';
import type { SupplierId } from '../types';

export interface HealthChecks {
  supplier: (id: SupplierId) => Promise<{ up: boolean; latencyMs: number; error?: string }>;
  redis: () => Promise<boolean>;
  temporal: () => Promise<boolean>;
}

/**
 * GET /health
 *   200 "ok"        both suppliers, Redis and Temporal are up
 *   200 "degraded"  one supplier is down (the API still answers with the other one)
 *   503 "down"      both suppliers down, or Redis/Temporal unreachable
 */
export function healthRouter(checks: HealthChecks): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const [a, b, redisUp, temporalUp] = await Promise.all([
      checks.supplier('A'),
      checks.supplier('B'),
      checks.redis().catch(() => false),
      checks.temporal().catch(() => false),
    ]);

    const suppliersUp = [a.up, b.up].filter(Boolean).length;
    const status = !redisUp || !temporalUp || suppliersUp === 0 ? 'down' : suppliersUp === 2 ? 'ok' : 'degraded';

    res.status(status === 'down' ? 503 : 200).json({
      status,
      timestamp: new Date().toISOString(),
      suppliers: {
        supplierA: { status: a.up ? 'up' : 'down', latencyMs: a.latencyMs, ...(a.error && { error: a.error }) },
        supplierB: { status: b.up ? 'up' : 'down', latencyMs: b.latencyMs, ...(b.error && { error: b.error }) },
      },
      dependencies: {
        redis: redisUp ? 'up' : 'down',
        temporal: temporalUp ? 'up' : 'down',
      },
    });
  });

  return router;
}

/** Real supplier check: calls the supplier endpoint with a short timeout. */
export function httpSupplierCheck(baseUrl: string, timeoutMs = 2000): HealthChecks['supplier'] {
  return async (id) => {
    const started = Date.now();
    try {
      const res = await fetch(`${baseUrl}/supplier${id}/hotels?city=delhi`, { signal: AbortSignal.timeout(timeoutMs) });
      return { up: res.ok, latencyMs: Date.now() - started, ...(!res.ok && { error: `HTTP ${res.status}` }) };
    } catch (err) {
      return { up: false, latencyMs: Date.now() - started, error: (err as Error).message };
    }
  };
}
