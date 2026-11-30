import express, { type NextFunction, type Request, type Response } from 'express';
import pinoHttp from 'pino-http';
import { WorkflowFailedError } from '@temporalio/client';
import { logger } from './logger';
import { isAllSuppliersDown } from './errors';
import { supplierRouter } from './suppliers/routes';
import { hotelRouter, ValidationError } from './hotels/routes';
import { healthRouter, type HealthChecks } from './health/routes';
import type { HotelService } from './hotels/hotelService';

export interface AppDeps {
  hotelService: HotelService;
  healthChecks: HealthChecks;
}

export function createApp({ hotelService, healthChecks }: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));

  app.use(supplierRouter());
  app.use(hotelRouter(hotelService));
  app.use(healthRouter(healthChecks));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Central error handler: Express 5 forwards errors from async handlers here.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (isAllSuppliersDown(err)) {
      req.log?.error('All suppliers down and no last good list in Redis');
      res.status(503).json({ error: 'All suppliers are currently unavailable. Please try again shortly.' });
      return;
    }
    if (err instanceof WorkflowFailedError) {
      req.log?.error({ err: err.cause?.message ?? err.message }, 'Workflow failed');
      res.status(502).json({ error: 'Could not fetch hotel offers. Please try again.' });
      return;
    }
    req.log?.error({ err }, 'Unhandled error');
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
