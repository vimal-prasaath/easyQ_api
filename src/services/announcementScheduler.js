import { dbConnect } from "../config/dbConnect.js";
import { publishDueAnnouncements } from "./announcementService.js";
import { processNotificationOutbox, enqueuePendingAnnouncementEvents, enqueuePendingAppointmentEvents } from "./notificationEventService.js";
import { logError, logInfo } from "../config/logger.js";

export async function runAnnouncementSchedule() {
  await dbConnect();
  const result = await publishDueAnnouncements(new Date(), 100);
  const enqueuedResult = await enqueuePendingAnnouncementEvents({ batchSize: 100 });
  const appointmentEvents = await enqueuePendingAppointmentEvents({ batchSize: 200 });
  const notificationResult = await processNotificationOutbox({ batchSize: 200 });
  const combined = { ...result, notificationEvents: enqueuedResult, appointmentEvents, notifications: notificationResult };
  logInfo("Scheduled publishing and notification outbox processing completed", combined);
  return combined;
}

export async function handleAnnouncementSchedule() {
  try {
    return await runAnnouncementSchedule();
  } catch (error) {
    logError("Scheduled publishing and notification outbox processing failed", { name: error.name, message: error.message });
    throw error;
  }
}
