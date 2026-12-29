import Announcement from "../model/announcement.js";
import Appointment from "../model/appointment.js";
import User from "../model/userProfile.js";
import Notification from "../model/notification.js";
import NotificationOutbox from "../model/notificationOutbox.js";
import { NOTIFICATION_RETENTION_DAYS } from "../constants/notificationTypes.js";
import { resolveAnnouncementRecipients, resolveAppointmentBookingRecipients } from "./notificationRecipientService.js";
import { logError, logWarn } from "../config/logger.js";
import { isAppointmentBookingConfirmed } from "../util/appointmentBookingNotification.js";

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
  const appointmentId = appointment?.appointmentId;
  const requestedHospitalId = appointment?.hospitalId;
  if (!appointmentId || !requestedHospitalId) {
    throw new Error("A booked appointment must include appointmentId and hospitalId.");
  }

  // Treat the persisted Appointment as the source of truth. In particular, do not
  // enqueue an event from an API payload while its payment is still pending.
  const persistedAppointment = await Appointment.findOne({
    appointmentId,
    hospitalId: requestedHospitalId,
  }).select(
    "appointmentId doctorId patientId hospitalId doctorName hospitalName appointmentDate appointmentTime tokenDisplay paymentStatus status notificationEventPending",
  ).lean();

  if (!persistedAppointment) {
    throw new Error(`Appointment ${appointmentId} was not found in hospital ${requestedHospitalId}.`);
  }
  if (persistedAppointment.notificationEventPending !== true) {
    throw new Error(`Appointment ${appointmentId} is not marked for durable booking notification enqueue.`);
  }
  if (!isAppointmentBookingConfirmed(persistedAppointment)) {
    const error = new Error(`Appointment ${appointmentId} has not reached the payment-confirmed booking state; notification is deferred.`);
    error.name = "AppointmentNotConfirmedError";
    error.code = "APPOINTMENT_NOT_CONFIRMED";
    throw error;
  }
  if (!persistedAppointment.doctorId) {
    throw new Error(`Confirmed appointment ${appointmentId} has no selected doctor.`);
  }

  const eventKey = `appointment.booked:${appointmentId}`;
  const now = new Date();
  const payload = {
    appointmentId: persistedAppointment.appointmentId,
    doctorId: persistedAppointment.doctorId,
    patientId: persistedAppointment.patientId,
    doctorName: persistedAppointment.doctorName,
    hospitalName: persistedAppointment.hospitalName,
    appointmentDate: persistedAppointment.appointmentDate,
    appointmentTime: persistedAppointment.appointmentTime,
    tokenDisplay: persistedAppointment.tokenDisplay || null,
  };

  const outboxEvent = await NotificationOutbox.findOneAndUpdate(
    { eventKey },
    { $setOnInsert: {
      eventKey,
      eventType: "appointment.booked",
      sourceType: "Appointment",
      sourceId: appointmentId,
      hospitalId: persistedAppointment.hospitalId,
      payload,
      status: "Pending",
      nextAttemptAt: now,
    } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );

  // A previously terminal event can be safely re-queued when payment is now
  // confirmed. A currently Processing or already Processed event is untouched.
  if (["Pending", "Failed"].includes(outboxEvent.status)) {
    const resetTerminalState = outboxEvent.status === "Failed";
    await NotificationOutbox.updateOne(
      { eventKey, status: { $in: ["Pending", "Failed"] }, lockedAt: null },
      { $set: {
        payload,
        hospitalId: persistedAppointment.hospitalId,
        status: "Pending",
        nextAttemptAt: now,
        lockedAt: null,
        ...(resetTerminalState ? { attempts: 0, lastError: null } : {}),
      } },
    );
  }

  // Clear the marker only after the durable event exists. If this update fails,
  // the scheduled worker safely re-enqueues using the same unique event key.
  await Appointment.updateOne(
    { appointmentId, hospitalId: persistedAppointment.hospitalId, notificationEventPending: true },
    { $set: { notificationEventPending: false } },
  );

  return outboxEvent;
}

export async function enqueuePendingAppointmentEvents({ batchSize = 100 } = {}) {
  const pending = await Appointment.find({ notificationEventPending: true })
    .sort({ createdAt: 1 })
    .limit(Math.min(Math.max(batchSize, 1), 500))
    .select("appointmentId hospitalId paymentStatus status")
    .lean();

  let enqueued = 0;
  let failed = 0;
  let deferredUnconfirmed = 0;
  for (const appointment of pending) {
    if (!isAppointmentBookingConfirmed(appointment)) {
      // Clear stale markers left by earlier versions that marked every newly
      // created appointment as pending, including unpaid provisional bookings.
      await Appointment.updateOne(
        {
          appointmentId: appointment.appointmentId,
          hospitalId: appointment.hospitalId,
          notificationEventPending: true,
          paymentStatus: appointment.paymentStatus,
        },
        { $set: { notificationEventPending: false } },
      );
      deferredUnconfirmed += 1;
      continue;
    }

    try {
      await enqueueAppointmentBookedEvent(appointment);
      enqueued += 1;
    } catch (error) {
      // Keep the marker set when a confirmed event could not be enqueued.
      failed += 1;
      logWarn("Confirmed appointment event enqueue failed; scheduled recovery will retry", {
        appointmentId: appointment.appointmentId,
        hospitalId: appointment.hospitalId,
        error: error.message,
      });
    }
  }
  return { scanned: pending.length, enqueued, failed, deferredUnconfirmed };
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

export async function createAppointmentBookingNotifications(outboxEvent, {
  recipientResolver = resolveAppointmentBookingRecipients,
} = {}) {
  if (outboxEvent?.eventType !== "appointment.booked") {
    throw new Error("Invalid outbox event type for appointment booking notification delivery.");
  }

  const appointmentId = outboxEvent?.payload?.appointmentId || outboxEvent?.sourceId;
  if (typeof appointmentId !== "string" || !appointmentId.trim()) {
    throw new Error("Appointment booking event is missing a valid appointmentId.");
  }
  if (typeof outboxEvent?.hospitalId !== "string" || !outboxEvent.hospitalId.trim()) {
    throw new Error("Appointment booking event is missing a valid hospitalId.");
  }

  // Always reload the persisted booking. Outbox payload is a durable pointer and
  // diagnostic snapshot, not the authority for payment status or recipient IDs.
  const appointment = await Appointment.findOne({
    appointmentId,
    hospitalId: outboxEvent.hospitalId,
  }).select(
    "appointmentId doctorId patientId hospitalId doctorName hospitalName appointmentDate appointmentTime tokenDisplay paymentStatus status",
  ).lean();
  if (!appointment) {
    throw new Error(`Appointment ${appointmentId} does not exist in hospital ${outboxEvent.hospitalId}.`);
  }
  if (!isAppointmentBookingConfirmed(appointment)) {
    const error = new Error(`Appointment ${appointmentId} is not payment-confirmed; notification delivery is deferred.`);
    error.name = "AppointmentNotConfirmedError";
    error.code = "APPOINTMENT_NOT_CONFIRMED";
    throw error;
  }

  let recipients;
  try {
    recipients = await recipientResolver({
      hospitalId: appointment.hospitalId,
      doctorId: appointment.doctorId,
    });
  } catch (error) {
    error.name = error.name || "AppointmentRecipientResolutionError";
    error.recipientResolution = {
      appointmentId,
      hospitalId: appointment.hospitalId,
      selectedDoctorId: appointment.doctorId,
      cause: error.message,
      recipientErrors: error.recipientErrors || [],
    };
    throw error;
  }

  const adminRecipient = recipients.find(recipient => recipient.recipientRole === "admin");
  const doctorRecipient = recipients.find(recipient => recipient.recipientRole === "doctor");
  const validRecipientSet = recipients.length === 2
    && adminRecipient
    && doctorRecipient
    && adminRecipient.hospitalId === appointment.hospitalId
    && doctorRecipient.hospitalId === appointment.hospitalId
    && doctorRecipient.recipientId === appointment.doctorId;
  if (!validRecipientSet) {
    const error = new Error(`Appointment ${appointmentId} must resolve exactly its owning Admin and selected Doctor.`);
    error.name = "AppointmentRecipientResolutionError";
    error.recipientResolution = {
      appointmentId,
      hospitalId: appointment.hospitalId,
      selectedDoctorId: appointment.doctorId,
      resolvedRecipients: recipients.map(recipient => ({
        recipientRole: recipient.recipientRole,
        recipientId: recipient.recipientId,
        hospitalId: recipient.hospitalId,
      })),
    };
    throw error;
  }

  const patient = appointment.patientId
    ? await User.findOne({ userId: appointment.patientId }).select("name").lean()
    : null;
  const patientName = String(patient?.name || "A patient").slice(0, 120);
  const doctorName = String(appointment.doctorName || "your selected doctor").slice(0, 120);
  const hospitalName = String(appointment.hospitalName || "your hospital").slice(0, 160);
  const dateValue = appointment.appointmentDate ? new Date(appointment.appointmentDate) : null;
  const appointmentDate = dateValue && !Number.isNaN(dateValue.getTime())
    ? dateValue.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })
    : "the scheduled date";
  const appointmentTime = String(appointment.appointmentTime || "the selected time").slice(0, 20);
  const expiresAt = new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const notificationSourceId = appointment.appointmentId;

  let created = 0;
  let existing = 0;
  const failures = [];

  // This event has only two recipients. Sequential persistence is deliberately
  // bounded and ensures every recipient attempt settles before the outbox is retried.
  for (const recipient of recipients) {
    const dedupeKey = `${outboxEvent.eventKey}:${recipient.recipientRole}:${recipient.recipientId}`;
    const message = recipient.recipientRole === "doctor"
      ? `${patientName} booked an appointment with you at ${hospitalName} on ${appointmentDate} at ${appointmentTime}.`
      : `${patientName} booked an appointment with ${doctorName} at ${hospitalName} on ${appointmentDate} at ${appointmentTime}.`;

    try {
      const found = await Notification.findOne({ dedupeKey }).select("notificationId").lean();
      if (found) {
        existing += 1;
        continue;
      }

      const metadata = {
        appointmentId: notificationSourceId,
        patientName,
        doctorId: appointment.doctorId,
        doctorName,
        hospitalId: appointment.hospitalId,
        hospitalName,
        appointmentDate: appointment.appointmentDate || null,
        appointmentTime,
        tokenDisplay: appointment.tokenDisplay || null,
      };
      // Patient ID is only exposed in the selected Doctor's notification metadata,
      // matching the brief's "where authorized" requirement.
      if (recipient.recipientRole === "doctor" && appointment.patientId) {
        metadata.patientId = appointment.patientId;
      }

      await Notification.create({
        ...recipient,
        title: "New appointment booked",
        message,
        category: "Appointment",
        eventType: "appointment.booked",
        priority: "High",
        sourceType: "Appointment",
        sourceId: notificationSourceId,
        action: {
          type: "navigate",
          resource: "appointment",
          resourceId: notificationSourceId,
        },
        isRead: false,
        readAt: null,
        dedupeKey,
        metadata,
        expiresAt,
      });
      created += 1;
    } catch (error) {
      const isDedupeDuplicate = error?.code === 11000 && (
        error?.keyPattern?.dedupeKey === 1
        || Object.prototype.hasOwnProperty.call(error?.keyValue || {}, "dedupeKey")
        || /dedupeKey_1/.test(error?.message || "")
      );
      if (isDedupeDuplicate) {
        try {
          const duplicate = await Notification.findOne({ dedupeKey }).select("notificationId").lean();
          if (duplicate) {
            existing += 1;
            continue;
          }
        } catch (verificationError) {
          failures.push({ recipientRole: recipient.recipientRole, recipientId: recipient.recipientId, error: verificationError });
          continue;
        }
      }
      failures.push({ recipientRole: recipient.recipientRole, recipientId: recipient.recipientId, error });
    }
  }

  if (failures.length) {
    const failedRecipientSummary = failures.map(item =>
      `${item.recipientRole}:${item.recipientId} (${String(item.error?.message || item.error).slice(0, 300)})`,
    ).join("; ");
    const summary = new Error(
      `Appointment ${appointmentId}: notification persistence failed for ${failures.length} recipient(s): ${failedRecipientSummary}`,
    );
    summary.name = "AppointmentNotificationDeliveryError";
    summary.cause = failures[0].error;
    summary.failedRecipients = failures.map(item => ({
      recipientRole: item.recipientRole,
      recipientId: item.recipientId,
      error: String(item.error?.message || item.error).slice(0, 500),
    }));
    throw summary;
  }

  return { appointmentId, recipientCount: recipients.length, created, existing };
}

export async function createAnnouncementNotification(outboxEvent, { recipientResolver = resolveAnnouncementRecipients } = {}) {
  const payload = outboxEvent?.payload || {};
  const announcementId = payload.announcementId || outboxEvent?.sourceId;
  if (outboxEvent?.eventType !== "announcement.published") {
    throw new Error("Invalid outbox event type for announcement notification delivery.");
  }
  if (typeof outboxEvent?.hospitalId !== "string" || !outboxEvent.hospitalId.trim()) {
    throw new Error("Announcement outbox event is missing a valid hospitalId.");
  }
  if (typeof announcementId !== "string" || !announcementId.trim()) {
    throw new Error("Announcement outbox event is missing a valid announcementId.");
  }
  if (!Array.isArray(payload.audiences) || payload.audiences.length === 0) {
    throw new Error(`Announcement ${announcementId} has no valid audience list in its outbox payload.`);
  }

  const recipients = await recipientResolver({
    hospitalId: outboxEvent.hospitalId,
    audiences: payload.audiences,
  });
  if (recipients.length === 1) {
    logWarn("Announcement has no activated staff recipients for the selected audience; owning Admin remains notified.", {
      eventKey: outboxEvent.eventKey,
      announcementId,
      hospitalId: outboxEvent.hospitalId,
      audiences: [...new Set(payload.audiences)],
    });
  }
  const expiresAt = new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const title = String(payload.title || "New announcement").slice(0, 200);
  const message = String(payload.message || "A new announcement has been published.").slice(0, 2000);
  const publishedAt = payload.publishedAt || null;
  const sourceId = announcementId;
  const concurrency = Math.min(
    Math.max(Number.parseInt(process.env.ANNOUNCEMENT_NOTIFICATION_CONCURRENCY || "10", 10) || 10, 1),
    25,
  );

  let cursor = 0;
  let created = 0;
  let existing = 0;
  const failures = [];
  async function recipientWorker() {
    while (cursor < recipients.length) {
      const recipient = recipients[cursor++];
      // Preserve the exact pre-existing Admin key for historical compatibility.
      const dedupeKey = recipient.recipientRole === "admin"
        ? `${outboxEvent.eventKey}:${recipient.recipientId}`
        : `${outboxEvent.eventKey}:${recipient.recipientRole}:${recipient.recipientId}`;

      try {
        // Avoid allocating a notification counter value for normal retries.
        const found = await Notification.findOne({ dedupeKey }).select("notificationId").lean();
        if (found) {
          existing += 1;
          continue;
        }

        // Notification.create() runs the model's pre-save hook and generates
        // the API-facing notificationId through createNextNotificationId().
        await Notification.create({
          ...recipient,
          title,
          message,
          category: "Announcement",
          eventType: "announcement.published",
          priority: payload.priority || "Medium",
          sourceType: "Announcement",
          sourceId,
          action: { type: "navigate", resource: "announcement", resourceId: sourceId },
          isRead: false,
          readAt: null,
          dedupeKey,
          metadata: {
            audiences: [...new Set(payload.audiences)],
            publishedAt,
          },
          expiresAt,
        });
        created += 1;
      } catch (error) {
        const isDedupeDuplicate = error?.code === 11000 && (
          error?.keyPattern?.dedupeKey === 1
          || Object.prototype.hasOwnProperty.call(error?.keyValue || {}, "dedupeKey")
          || /dedupeKey_1/.test(error?.message || "")
        );
        if (isDedupeDuplicate) {
          // A concurrent worker may have inserted the expected notification.
          // Only that exact duplicate is success; unrelated unique-key errors fail.
          try {
            const duplicate = await Notification.findOne({ dedupeKey }).select("notificationId").lean();
            if (duplicate) {
              existing += 1;
              continue;
            }
          } catch (verificationError) {
            failures.push(verificationError);
            continue;
          }
        }
        failures.push(error);
      }
    }
  }

  // Bounded workers prevent an announcement with thousands of staff from
  // launching an unbounded Promise.all while still settling every recipient.
  await Promise.all(Array.from({ length: Math.min(concurrency, recipients.length) }, () => recipientWorker()));

  if (failures.length) {
    const summary = new Error(
      `Announcement ${announcementId}: notification persistence failed for ${failures.length} of ${recipients.length} recipients.`,
    );
    summary.name = "AnnouncementNotificationDeliveryError";
    summary.cause = failures[0];
    summary.failedCount = failures.length;
    throw summary;
  }

  return { announcementId, recipientCount: recipients.length, created, existing };
}

export async function processNotificationOutbox({ batchSize = 100, now = new Date(), eventKey } = {}) {
  // Recover jobs whose worker died after claiming them. Events that already
  // reached the attempt ceiling become visibly Failed rather than getting stuck
  // forever in Pending with attempts >= MAX_ATTEMPTS.
  const staleLockCutoff = new Date(now.getTime() - STALE_LOCK_MS);
  await NotificationOutbox.updateMany({
    status: "Processing",
    lockedAt: { $lt: staleLockCutoff },
    attempts: { $gte: MAX_ATTEMPTS },
  }, { $set: { status: "Failed", lockedAt: null, nextAttemptAt: now } });
  await NotificationOutbox.updateMany({
    status: "Processing",
    lockedAt: { $lt: staleLockCutoff },
    attempts: { $lt: MAX_ATTEMPTS },
  }, { $set: { status: "Pending", lockedAt: null, nextAttemptAt: now } });

  const candidateFilter = {
    status: "Pending",
    attempts: { $lt: MAX_ATTEMPTS },
    nextAttemptAt: { $lte: now },
    ...(eventKey ? { eventKey } : {}),
  };
  const candidates = await NotificationOutbox.find(candidateFilter)
    .sort({ createdAt: 1 })
    .limit(Math.min(Math.max(batchSize, 1), 500))
    .select("_id")
    .lean();

  let processed = 0;
  let failed = 0;
  let claimedCount = 0;
  let deferred = 0;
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
        const notConfirmedYet = error?.code === "APPOINTMENT_NOT_CONFIRMED";
        const terminal = !notConfirmedYet && claimed.attempts >= MAX_ATTEMPTS;
        const delayMs = notConfirmedYet
          ? 5 * 60 * 1000
          : Math.min(60_000 * (2 ** Math.min(claimed.attempts, 6)), 60 * 60 * 1000);
        await NotificationOutbox.updateOne({ _id: claimed._id, status: "Processing" }, {
          $set: {
            status: terminal ? "Failed" : "Pending",
            lockedAt: null,
            nextAttemptAt: new Date(now.getTime() + delayMs),
            lastError: String(error?.message || error).slice(0, 2000),
          },
          ...(notConfirmedYet ? { $inc: { attempts: -1 } } : {}),
        });
        if (terminal) {
          logError(error, {
            eventKey: claimed.eventKey,
            appointmentId: claimed.eventType === "appointment.booked" ? claimed.sourceId : undefined,
            announcementId: claimed.eventType === "announcement.published" ? claimed.sourceId : undefined,
            hospitalId: claimed.hospitalId,
            attemptCount: claimed.attempts,
            processingTimestamp: new Date().toISOString(),
            errorSummary: error?.cause?.message || error?.message || String(error),
            failedRecipients: error?.failedRecipients,
            recipientResolution: error?.recipientResolution,
            recipientErrors: error?.recipientErrors,
            terminal: true,
          });
        } else if (notConfirmedYet) {
          deferred += 1;
          logWarn("Appointment booking notification deferred until payment is confirmed", {
            eventKey: claimed.eventKey,
            appointmentId: claimed.sourceId,
            hospitalId: claimed.hospitalId,
            nextAttemptAt: new Date(now.getTime() + delayMs).toISOString(),
          });
        } else {
          logWarn("Notification outbox event will be retried", {
            eventKey: claimed.eventKey,
            eventType: claimed.eventType,
            sourceId: claimed.sourceId,
            hospitalId: claimed.hospitalId,
            attemptCount: claimed.attempts,
            error: String(error?.message || error).slice(0, 500),
            failedRecipients: error?.failedRecipients,
            recipientResolution: error?.recipientResolution,
            recipientErrors: error?.recipientErrors,
          });
        }
        if (!notConfirmedYet) failed += 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker()));
  return { scanned: candidates.length, claimed: claimedCount, processed, failed, deferred, concurrency };
}

export async function publishAnnouncementNotification(announcement) {
  await enqueueAnnouncementPublishedEvent(announcement);
  return processNotificationOutbox({ batchSize: 20 });
}
