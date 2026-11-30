const toInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const config = {
  port: toInt(process.env.PORT, 3000),
  logLevel: process.env.LOG_LEVEL ?? 'info',

  // Base URL the Temporal worker uses to reach the mock supplier endpoints.
  // In Docker Compose this is the API container (http://api:3000).
  supplierBaseUrl: process.env.SUPPLIER_BASE_URL ?? 'http://localhost:3000',
  supplierTimeoutMs: toInt(process.env.SUPPLIER_TIMEOUT_MS, 3000),

  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  cacheTtlSeconds: toInt(process.env.CACHE_TTL_SECONDS, 300),
  // How long the "last good" copy is kept as a fallback for when all suppliers are down.
  staleTtlSeconds: toInt(process.env.STALE_TTL_SECONDS, 86400),

  temporalAddress: process.env.TEMPORAL_ADDRESS ?? 'localhost:7233',
  temporalNamespace: process.env.TEMPORAL_NAMESPACE ?? 'default',
  taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? 'hotel-offers',
};
