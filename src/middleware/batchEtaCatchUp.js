import { BatchOrchestrator } from '../services/batchOrchestrator.js';
import { logError } from '../config/logger.js';

/** Serverless instances may miss node-cron ticks — run ETA at most once per minute on traffic */
let lastEtaRunMs = 0;
const MIN_INTERVAL_MS = 60 * 1000;

export function batchEtaCatchUpMiddleware(req, res, next) {
    const now = Date.now();
    if (now - lastEtaRunMs >= MIN_INTERVAL_MS) {
        lastEtaRunMs = now;
        BatchOrchestrator.processETABasedNotifications().catch((err) => {
            logError(err instanceof Error ? err : new Error(String(err)), {
                middleware: 'batchEtaCatchUp',
            });
        });
    }
    next();
}
