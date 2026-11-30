import Redis from 'ioredis';
import { config } from './config';
import { logger } from './logger';

let client: Redis | undefined;

export function getRedis(): Redis {
  if (!client) {
    client = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, enableReadyCheck: true });
    client.on('error', (err) => logger.error({ err: err.message }, 'Redis error'));
    client.on('ready', () => logger.info({ url: config.redisUrl }, 'Redis connected'));
  }
  return client;
}

export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit().catch(() => undefined);
    client = undefined;
  }
}
