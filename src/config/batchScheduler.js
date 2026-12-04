import cron from 'node-cron';
import { BatchOrchestrator } from '../services/batchOrchestrator.js';
import { logInfo, logError } from './logger.js';

// ETA-based batch notification scheduler
// Runs every minute — tighter window so "Time to Leave" is not delayed on cold instances
cron.schedule('* * * * *', async () => {
    try {
        logInfo('Starting ETA-based batch processing');
        const result = await BatchOrchestrator.processETABasedNotifications();
        logInfo('ETA-based batch processing completed', {
            notificationsTriggered: result.notificationsTriggered,
            skippedNoFcmTokens: result.skippedNoFcmTokens ?? 0,
        });
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        logError(err, {
            job: 'BatchScheduler',
            step: 'cron.ETA',
            note: 'See BatchOrchestrator logs for the same run unless failure is outside orchestrator.',
        });
    }
});

// No-show detection scheduler
// Runs every 5 minutes to check for no-shows and advance batches
cron.schedule('*/5 * * * *', async () => {
    try {
        logInfo('Starting no-show detection');
        const result = await BatchOrchestrator.handleNoShows();
        logInfo('No-show detection completed', {
            noShowsDetected: result.noShowsDetected
        });
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        logError(err, {
            job: 'BatchScheduler',
            step: 'cron.noShow',
        });
    }
});

logInfo('Batch orchestration schedulers started', {
    etaProcessingInterval: 'Every 1 minute',
    noShowDetectionInterval: 'Every 5 minutes'
});
