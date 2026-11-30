import { createApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { getRedis, closeRedis } from './redis';
import { HotelStore } from './cache/hotelStore';
import { HotelService } from './hotels/hotelService';
import { httpSupplierCheck } from './health/routes';
import { closeTemporal, getTemporalClient, isTemporalHealthy } from './temporal/client';
import type { hotelOffersWorkflow } from './temporal/workflows';

const store = new HotelStore(getRedis(), config.cacheTtlSeconds, config.staleTtlSeconds);

// Starts the Temporal workflow and waits for its result.
const runWorkflow = async (city: string) => {
  const client = await getTemporalClient();
  // Started by name (type-only import) so the API never loads workflow code outside the sandbox.
  return client.workflow.execute<typeof hotelOffersWorkflow>('hotelOffersWorkflow', {
    taskQueue: config.taskQueue,
    workflowId: `hotel-offers-${city}-${Date.now()}`,
    args: [city],
    workflowExecutionTimeout: '30 seconds',
  });
};

const app = createApp({
  hotelService: new HotelService(runWorkflow, store),
  healthChecks: {
    // The API checks its own mock suppliers over HTTP, exactly as it would a real supplier.
    supplier: httpSupplierCheck(`http://localhost:${config.port}`),
    redis: async () => (await getRedis().ping()) === 'PONG',
    temporal: isTemporalHealthy,
  },
});

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, 'API listening');
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'Shutting down API');
  server.close();
  await Promise.all([closeRedis(), closeTemporal()]);
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
