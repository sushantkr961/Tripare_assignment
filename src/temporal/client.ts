import { Client, Connection } from '@temporalio/client';
import { config } from '../config';
import { logger } from '../logger';

let connection: Connection | undefined;
let client: Client | undefined;

export async function getTemporalClient(): Promise<Client> {
  if (!client) {
    connection = await Connection.connect({ address: config.temporalAddress });
    client = new Client({ connection, namespace: config.temporalNamespace });
    logger.info({ address: config.temporalAddress }, 'Temporal client connected');
  }
  return client;
}

/** Lightweight check used by /health. */
export async function isTemporalHealthy(): Promise<boolean> {
  try {
    const c = await getTemporalClient();
    await c.workflowService.getSystemInfo({});
    return true;
  } catch {
    // Drop the cached client so the next request reconnects.
    client = undefined;
    connection = undefined;
    return false;
  }
}

export async function closeTemporal(): Promise<void> {
  await connection?.close().catch(() => undefined);
  client = undefined;
  connection = undefined;
}
