import Announcement from "../model/announcement.js";
import Appointment from "../model/appointment.js";
import User from "../model/userProfile.js";
import Notification, { createNextNotificationId } from "../model/notification.js";
import NotificationOutbox from "../model/notificationOutbox.js";
import { NOTIFICATION_RETENTION_DAYS } from "../constants/notificationTypes.js";
import { resolveHospitalAdminRecipient, resolveAppointmentBookingRecipients } from "./notificationRecipientService.js";

const MAX_ATTEMPTS = 8;
const STALE_LOCK_MS = 5 * 60 * 1000;

export async function enqueueAnnouncementPublishedEvent(announcement) {
  const announcementId = announcement.announcementId;
  if (!announcementId || !announcement.hospitalId) {
    throw new Error("A published announcement must have announcementId and hospitalId.");
  }
  const eventKey = `announcement.published:${announcementId}`;
  const outboxEvent = await NotificationOutbox.findOneAndUpdate(
    { eventKey },
    {
      $setOnInsert: {
        eventKey,
        eventType: "announcement.published",
        sourceType: "Announcement",
        sourceId: announcementId,
        hospitalId: announcement.hospitalId,
        payload: {
          announcementId,
          title: announcement.title,
          message: announcement.message,
          priority: announcement.priority || "Medium",
          audiences: announcement.audiences || [],
          publishedAt: announcement.publishedAt || new Date(),
        },
        status: "Pending",
        nextAttemptAt: new Date(),
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  // Clear the durable retry marker only after the unique outbox event exists.
  await Announcement.updateOne({
    announcementId,
    hospitalId: announcement.hospitalId,
    status: "Published",
    notificationEventPending: true,
  }, { $set: { notificationEventPending: false } });
  return outboxEvent;
}


export async function enqueueAppointmentBookedEvent(appointment) {
  const appointmentId = appointment.appointmentId;
  if (!appointmentId || !appointment.hospitalId || !appointment.doctorId) {
    throw new Error("A booked appointment must include appointmentId, hospitalId, and doctorId.");
  }
  const eventKey = `appointment.booked:${appointmentId}`;
  const outboxEvent = await NotificationOutbox.findOneAndUpdate(
    { eventKey },
    { $setOnInsert: {
      eventKey, eventType: "appointment.booked", sourceType: "Appointment", sourceId: appointmentId,
      hospitalId: appointment.hospitalId,
      payload: {
        appointmentId, doctorId: appointment.doctorId, patientId: appointment.patientId,
        doctorName: appointment.doctorName, hospitalName: appointment.hospitalName,
        appointmentDate: appointment.appointmentDate, appointmentTime: appointment.appointmentTime,
        tokenDisplay: appointment.tokenDisplay || null,
      },
      status: "Pending", nextAttemptAt: new Date(),
    } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  await Appointment.updateOne({ appointmentId, hospitalId: appointment.hospitalId, notificationEventPending: true },
    { $set: { notificationEventPending: false } });
  return outboxEvent;
}

export async function enqueuePendingAppointmentEvents({ batchSize = 100 } = {}) {
  const pending = await Appointment.find({ notificationEventPending: true })
    .sort({ createdAt: 1 }).limit(Math.min(Math.max(batchSize, 1), 500))
    .select("appointmentId hospitalId doctorId patientId doctorName hospitalName appointmentDate appointmentTime tokenDisplay").lean();
  let enqueued = 0;
  let failed = 0;
  for (const appointment of pending) {
    try { await enqueueAppointmentBookedEvent(appointment); enqueued += 1; }
    catch { failed += 1; } // Keep the marker set; a later worker tick retries it.
  }
  return { scanned: pending.length, enqueued, failed };
}

export async function enqueuePendingAnnouncementEvents({ batchSize = 100 } = {}) {
  const pending = await Announcement.find({
    status: "Published",
    notificationEventPending: true,
  }).sort({ publishedAt: 1 }).limit(Math.min(Math.max(batchSize, 1), 500))
    .select("announcementId hospitalId title message priority audiences publishedAt").lean();
  let enqueued = 0;
  let failed = 0;
  for (const announcement of pending) {
    try {
      await enqueueAnnouncementPublishedEvent(announcement);
      enqueued += 1;
    } catch {
      // Leave notificationEventPending=true; the next existing schedule tick retries it.
      failed += 1;
    }
  }
  return { scanned: pending.length, enqueued, failed };
}

async function createAppointmentBookingNotifications(outboxEvent) {
  const payload = outboxEvent.payload || {};
  const recipients = await resolveAppointmentBookingRecipients({ hospitalId: outboxEvent.hospitalId, doctorId: payload.doctorId });
  const patient = payload.patientId ? await User.findOne({ userId: payload.patientId }).select("name").lean() : null;
  const patientName = patient?.name || "A patient";
  const appointmentDate = payload.appointmentDate ? new Date(payload.appointmentDate).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "";
  const expiresAt = new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);

  // One notification per trusted recipient. Unique dedupe keys make retries safe.
  await Promise.all(recipients.map(async recipient => {
    const dedupeKey = `${outboxEvent.eventKey}:${recipient.recipientRole}:${recipient.recipientId}`;
    const message = recipient.recipientRole === "doctor"
      ? `${patientName} booked an appointment with you at ${payload.hospitalName || "your hospital"} on ${appointmentDate} at ${payload.appointmentTime || "the selected time"}.`
      : `${patientName} booked an appointment with ${payload.doctorName || "a doctor"} at ${payload.hospitalName || "your hospital"} on ${appointmentDate} at ${payload.appointmentTime || "the selected time"}.`;
    try {
      // Avoid consuming a counter value for the normal outbox retry path.
      if (await Notification.exists({ dedupeKey })) return;

      // updateOne upserts do not execute the document save hook, so allocate the
      // API-facing ID explicitly for this insert path.
      const notificationId = await createNextNotificationId();
      await Notification.updateOne({ dedupeKey }, { $setOnInsert: {
        ...recipient,
        notificationId,
        title: "New appointment booked", message, category: "Appointment",
        eventType: "appointment.booked", priority: "High", sourceType: "Appointment",
        sourceId: payload.appointmentId || outboxEvent.sourceId,
        action: { type: "navigate", resource: "appointment", resourceId: payload.appointmentId || outboxEvent.sourceId },
        isRead: false, dedupeKey,
        metadata: { appointmentId: payload.appointmentId || outboxEvent.sourceId, doctorId: payload.doctorId,
          doctorName: payload.doctorName || "", patientId: payload.patientId, patientName,
          hospitalId: outboxEvent.hospitalId, hospitalName: payload.hospitalName || "",
          appointmentDate: payload.appointmentDate || null, appointmentTime: payload.appointmentTime || "",
          tokenDisplay: payload.tokenDisplay || null },
        expiresAt,
      } }, { upsert: true, setDefaultsOnInsert: true });
    } catch (error) {
      const duplicateDedupeKey = error?.code === 11000 && (
        error?.keyPattern?.dedupeKey === 1
        || Object.prototype.hasOwnProperty.call(error?.keyValue || {}, "dedupeKey")
        || /dedupeKey_1/.test(error?.message || "")
      );
      if (duplicateDedupeKey && await Notification.exists({ dedupeKey })) return;
      throw error;
    }
  }));
}

async function createAnnouncementNotification(outboxEvent) {
  const payload = outboxEvent.payload || {};
  const recipient = await resolveHospitalAdminRecipient(outboxEvent.hospitalId);
  const dedupeKey = `${outboxEvent.eventKey}:${recipient.recipientId}`;

  const existing = await Notification.findOne({ dedupeKey }).lean();
  if (existing) return existing;

  const expiresAt = new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  try {
    return await Notification.create({
      ...recipient,
      title: String(payload.title || "New announcement").slice(0, 200),
      message: String(payload.message || "A new announcement has been published.").slice(0, 2000),
      category: "Announcement",
      eventType: "announcement.published",
      priority: payload.priority || "Medium",
      sourceType: "Announcement",
      sourceId: payload.announcementId || outboxEvent.sourceId,
      action: { type: "navigate", resource: "announcement", resourceId: payload.announcementId || outboxEvent.sourceId },
      isRead: false,
      dedupeKey,
      metadata: {
        audiences: Array.isArray(payload.audiences) ? payload.audiences : [],
        publishedAt: payload.publishedAt || null,
      },
      expiresAt,
    });
  } catch (error) {
    // Another worker may have inserted the same notification after our lookup.
    if (error?.code === 11000) {
      const duplicate = await Notification.findOne({ dedupeKey }).lean();
      if (duplicate) return duplicate;
    }
    throw error;
  }
}

export async function processNotificationOutbox({ batchSize = 100, now = new Date() } = {}) {
  // Recover jobs whose worker died after claiming them.
  await NotificationOutbox.updateMany({
    status: "Processing",
    lockedAt: { $lt: new Date(now.getTime() - STALE_LOCK_MS) },
  }, { $set: { status: "Pending", lockedAt: null, nextAttemptAt: now } });

  const candidates = await NotificationOutbox.find({
    status: "Pending",
    attempts: { $lt: MAX_ATTEMPTS },
    nextAttemptAt: { $lte: now },
  }).sort({ createdAt: 1 }).limit(Math.min(Math.max(batchSize, 1), 500)).select("_id").lean();

  let processed = 0;
  let failed = 0;
  let claimedCount = 0;
  const concurrency = Math.min(Math.max(Number.parseInt(process.env.NOTIFICATION_WORKER_CONCURRENCY || "10", 10) || 10, 1), 25);
  let cursor = 0;
  async function worker() {
    while (cursor < candidates.length) {
      const candidate = candidates[cursor++];
      const claimed = await NotificationOutbox.findOneAndUpdate({
        _id: candidate._id, status: "Pending", attempts: { $lt: MAX_ATTEMPTS }, nextAttemptAt: { $lte: now },
      }, { $set: { status: "Processing", lockedAt: now, lastError: null }, $inc: { attempts: 1 } }, { new: true });
      if (!claimed) continue;
      claimedCount += 1;
      try {
        if (claimed.eventType === "announcement.published") await createAnnouncementNotification(claimed);
        else if (claimed.eventType === "appointment.booked") await createAppointmentBookingNotifications(claimed);
        else throw new Error(`No handler is registered for event type ${claimed.eventType}.`);
        await NotificationOutbox.updateOne({ _id: claimed._id, status: "Processing" }, {
          $set: { status: "Processed", processedAt: new Date(), lockedAt: null, lastError: null },
        });
        processed += 1;
      } catch (error) {
        const terminal = claimed.attempts >= MAX_ATTEMPTS;
        const delayMs = Math.min(60_000 * (2 ** Math.min(claimed.attempts, 6)), 60 * 60 * 1000);
        await NotificationOutbox.updateOne({ _id: claimed._id, status: "Processing" }, {
          $set: { status: terminal ? "Failed" : "Pending", lockedAt: null,
            nextAttemptAt: new Date(now.getTime() + delayMs), lastError: String(error?.message || error).slice(0, 2000) },
        });
        failed += 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker()));
  return { scanned: candidates.length, claimed: claimedCount, processed, failed, concurrency };
}

export async function publishAnnouncementNotification(announcement) {
  await enqueueAnnouncementPublishedEvent(announcement);
  return processNotificationOutbox({ batchSize: 20 });
}
