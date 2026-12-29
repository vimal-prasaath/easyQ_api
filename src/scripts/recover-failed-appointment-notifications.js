import "dotenv/config";
import mongoose from "mongoose";
import { dbConnect } from "../config/dbConnect.js";
import Appointment from "../model/appointment.js";
import Notification from "../model/notification.js";
import NotificationOutbox from "../model/notificationOutbox.js";
import { resolveAppointmentBookingRecipients } from "../services/notificationRecipientService.js";
import { isAppointmentBookingConfirmed } from "../util/appointmentBookingNotification.js";

const APPLY = process.argv.includes("--apply");
const LIMIT_ARGUMENT = process.argv.find(value => value.startsWith("--limit="));
const LIMIT = Math.min(Math.max(Number.parseInt(LIMIT_ARGUMENT?.split("=")[1] || "100", 10) || 100, 1), 500);
const now = new Date();

const report = {
  mode: APPLY ? "apply" : "dry-run",
  limit: LIMIT,
  scanned: 0,
  wouldRequeue: 0,
  requeued: 0,
  wouldMarkProcessed: 0,
  markedProcessed: 0,
  skippedActiveLock: 0,
  skippedMissingAppointment: 0,
  skippedUnconfirmedPayment: 0,
  skippedInvalidRecipients: 0,
  failed: 0,
  items: [],
};

function snapshot(appointment) {
  return {
    appointmentId: appointment.appointmentId,
    doctorId: appointment.doctorId,
    patientId: appointment.patientId,
    hospitalId: appointment.hospitalId,
    doctorName: appointment.doctorName,
    hospitalName: appointment.hospitalName,
    appointmentDate: appointment.appointmentDate,
    appointmentTime: appointment.appointmentTime,
    tokenDisplay: appointment.tokenDisplay || null,
  };
}

async function processFailedEvent(event) {
  report.scanned += 1;
  if (event.status !== "Failed" || event.lockedAt) {
    report.skippedActiveLock += 1;
    report.items.push({ eventKey: event.eventKey, action: "skip", reason: "not failed or lock is still present" });
    return;
  }

  const appointment = await Appointment.findOne({
    appointmentId: event.sourceId,
    hospitalId: event.hospitalId,
  }).select(
    "appointmentId doctorId patientId hospitalId doctorName hospitalName appointmentDate appointmentTime tokenDisplay paymentStatus status",
  ).lean();

  if (!appointment) {
    report.skippedMissingAppointment += 1;
    report.items.push({ eventKey: event.eventKey, action: "skip", reason: "appointment not found in event hospital" });
    return;
  }
  if (!isAppointmentBookingConfirmed(appointment)) {
    report.skippedUnconfirmedPayment += 1;
    report.items.push({ eventKey: event.eventKey, action: "skip", reason: "payment is not confirmed" });
    return;
  }

  let recipients;
  try {
    recipients = await resolveAppointmentBookingRecipients({
      hospitalId: appointment.hospitalId,
      doctorId: appointment.doctorId,
    });
  } catch (error) {
    report.skippedInvalidRecipients += 1;
    report.items.push({ eventKey: event.eventKey, action: "skip", reason: error.message, recipientErrors: error.recipientErrors || [] });
    return;
  }

  const missing = [];
  for (const recipient of recipients) {
    const dedupeKey = `${event.eventKey}:${recipient.recipientRole}:${recipient.recipientId}`;
    const existing = await Notification.findOne({ dedupeKey }).select("notificationId").lean();
    if (!existing) missing.push({ recipientRole: recipient.recipientRole, recipientId: recipient.recipientId, dedupeKey });
  }

  if (!missing.length) {
    if (!APPLY) report.wouldMarkProcessed += 1;
    else {
      const result = await NotificationOutbox.updateOne(
        { _id: event._id, status: "Failed", lockedAt: null },
        { $set: { status: "Processed", processedAt: now, lockedAt: null, nextAttemptAt: now, lastError: null } },
      );
      if (result.modifiedCount) report.markedProcessed += 1;
      else report.skippedActiveLock += 1;
    }
    report.items.push({ eventKey: event.eventKey, action: APPLY ? "marked-processed" : "would-mark-processed", appointmentId: appointment.appointmentId, missingRecipients: [] });
    return;
  }

  const item = {
    eventKey: event.eventKey,
    appointmentId: appointment.appointmentId,
    action: APPLY ? "requeued" : "would-requeue",
    missingRecipients: missing.map(({ recipientRole, recipientId }) => ({ recipientRole, recipientId })),
  };
  if (!APPLY) report.wouldRequeue += 1;
  else {
    const result = await NotificationOutbox.updateOne(
      { _id: event._id, status: "Failed", lockedAt: null },
      { $set: {
        status: "Pending",
        attempts: 0,
        nextAttemptAt: now,
        lockedAt: null,
        processedAt: null,
        lastError: null,
        payload: snapshot(appointment),
      } },
    );
    if (result.modifiedCount) report.requeued += 1;
    else {
      report.skippedActiveLock += 1;
      item.action = "skip";
      item.reason = "event changed while recovery was running";
    }
  }
  report.items.push(item);
}

try {
  // Read-only dry run must not run automatic index creation or sync operations.
  await dbConnect({ syncIndexes: false, autoIndex: false, autoCreate: false });
  const events = await NotificationOutbox.find({ eventType: "appointment.booked", status: "Failed" })
    .sort({ updatedAt: 1 })
    .limit(LIMIT)
    .lean();

  for (const event of events) {
    try {
      await processFailedEvent(event);
    } catch (error) {
      report.failed += 1;
      report.items.push({ eventKey: event.eventKey, action: "failed", reason: String(error?.message || error).slice(0, 500) });
    }
  }
  console.info("Appointment notification recovery report", JSON.stringify(report, null, 2));
} catch (error) {
  console.error("Appointment notification recovery could not complete", error?.message || error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
