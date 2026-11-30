import { NativeConnection, Worker } from '@temporalio/worker';
import * as activities from './activities';
import { config } from '../config';
import { logger } from '../logger';
import { closeRedis } from '../redis';

async function run(): Promise<void> {
  const connection = await connectWithRetry();

  const worker = await Worker.create({
    connection,
    namespace: config.temporalNamespace,
    taskQueue: config.taskQueue,
    workflowsPath: require.resolve('./workflows'),
    activities,
  });

  logger.info({ taskQueue: config.taskQueue, address: config.temporalAddress }, 'Temporal worker started');

  const shutdown = () => {
    logger.info('Shutting down worker');
    worker.shutdown();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await worker.run();
  await closeRedis();
  await connection.close();
}

// Temporal can take a few seconds to start in Docker Compose, so retry the first connection.
async function connectWithRetry(attempts = 20, delayMs = 3000): Promise<NativeConnection> {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await NativeConnection.connect({ address: config.temporalAddress });
    } catch (err) {
      logger.warn({ attempt: i, err: (err as Error).message }, 'Temporal not ready, retrying');
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error(`Could not connect to Temporal at ${config.temporalAddress}`);
}

run().catch((err) => {
  logger.error({ err }, 'Worker crashed');
  process.exit(1);
});
