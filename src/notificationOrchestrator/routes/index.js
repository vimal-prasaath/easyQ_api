import express from 'express';
import { etaController } from '../controller/etaController.js';
import { autocompleteController } from '../controller/placesController.js';
import { placeReviewsController } from '../controller/placeReviewsController.js';
import { sendManual2HourReminder, sendLocationBasedNotification, sendAppointmentNavigationNotification, sendDoctorDelayNotification } from '../../controller/notificationOrchestratorController.js';
import { processETABatches, detectNoShows, handleCheckIn, advanceToNextBatch, listPendingTimeToLeave, triggerPendingTimeToLeave } from '../../controller/batchOrchestratorController.js';
import { orchestratorRateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

// Open API: Calculate ETA/distance between origin and destination
router.post('/eta', orchestratorRateLimit, etaController);
router.post('/places/autocomplete', orchestratorRateLimit, autocompleteController);
router.post('/place-reviews', orchestratorRateLimit, placeReviewsController);

// Manual notification testing APIs
router.post('/notifications/2hour-reminder', orchestratorRateLimit, sendManual2HourReminder);
router.post('/notifications/location-based', orchestratorRateLimit, sendLocationBasedNotification);
router.post('/notifications/appointment-navigation', orchestratorRateLimit, sendAppointmentNavigationNotification);
router.post('/notifications/doctor-delay', orchestratorRateLimit, sendDoctorDelayNotification);
router.get('/notifications/time-to-leave/pending', orchestratorRateLimit, listPendingTimeToLeave);
router.post('/notifications/time-to-leave', orchestratorRateLimit, triggerPendingTimeToLeave);

// Batch orchestration APIs
router.post('/batch/process-eta', orchestratorRateLimit, processETABatches);
router.post('/batch/detect-noshow', orchestratorRateLimit, detectNoShows);
router.post('/batch/checkin', orchestratorRateLimit, handleCheckIn);
router.post('/batch/advance', orchestratorRateLimit, advanceToNextBatch);

export default router;


