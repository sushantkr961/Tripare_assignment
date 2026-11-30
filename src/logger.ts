import pino from 'pino';
import { config } from './config';

export const logger = pino({
  level: config.logLevel,
  base: { service: 'hotel-offer-orchestrator' },
  timestamp: pino.stdTimeFunctions.isoTime,
});
