import "dotenv/config";
import mongoose from "mongoose";
import { dbConnect } from "../config/dbConnect.js";
import { logError } from "../config/logger.js";
import Announcement, { ANNOUNCEMENT_AUDIENCES } from "../model/announcement.js";
import NotificationOutbox from "../model/notificationOutbox.js";
import { NOTIFICATION_RETENTION_DAYS } from "../constants/notificationTypes.js";
import { resolveHospitalAdminRecipient } from "../services/notificationRecipientService.js";

const APPLY = process.argv.includes("--apply");
const BATCH_SIZE_ARGUMENT = process.argv.find(value => value.startsWith("--batch-size="));
const BATCH_SIZE = Math.min(
  Math.max(Number.parseInt(BATCH_SIZE_ARGUMENT?.split("=")[1] || "100", 10) || 100, 1),
  500,
);
const STALE_LOCK_MS = 5 * 60 * 1000;

const report = {
  mode: APPLY ? "apply" : "dry-run",
  retentionDays: NOTIFICATION_RETENTION_DAYS,
  batchSize: BATCH_SIZE,
  scanned: 0,
  created: 0,
  wouldCreate: 0,
  existing: 0,
  requeued: 0,
  wouldRequeue: 0,
  skippedActiveLock: 0,
  skippedInvalid: 0,
  failed: 0,
};

function eventPayload(announcement) {
  return {
    announcementId: announcement.announcementId,
    title: announcement.title,
    message: announcement.message,
    priority: announcement.priority || "Medium",
    audiences: announcement.audiences,
    publishedAt: announcement.publishedAt,
  };
}

function validAnnouncement(announcement) {
  return Boolean(
    typeof announcement.announcementId === "string" && announcement.announcementId.trim()
    && typeof announcement.hospitalId === "string" && announcement.hospitalId.trim()
    && Array.isArray(announcement.audiences)
    && announcement.audiences.length > 0
    && announcement.audiences.every(audience => ANNOUNCEMENT_AUDIENCES.includes(audience))
    && !announcement.audiences.includes("Help Desk")
    && announcement.publishedAt instanceof Date
    && !Number.isNaN(announcement.publishedAt.getTime()),
  );
}

async function processAnnouncement(announcement, now) {
  if (!validAnnouncement(announcement)) {
    report.skippedInvalid += 1;
    return;
  }

  // Verify the active Hospital and active/approved owning Admin without
  // resolving the complete staff list during the backfill scan.
  await resolveHospitalAdminRecipient(announcement.hospitalId);

  const eventKey = `announcement.published:${announcement.announcementId}`;
  const existing = await NotificationOutbox.findOne({ eventKey })
    .select("eventKey status lockedAt attempts")
    .lean();
  const payload = eventPayload(announcement);

  if (!existing) {
    if (!APPLY) {
      report.wouldCreate += 1;
      return;
    }
    try {
      await NotificationOutbox.create({
        eventKey,
        eventType: "announcement.published",
        sourceType: "Announcement",
        sourceId: announcement.announcementId,
        hospitalId: announcement.hospitalId,
        payload,
        status: "Pending",
        attempts: 0,
        nextAttemptAt: now,
        lockedAt: null,
        processedAt: null,
        lastError: null,
      });
      report.created += 1;
    } catch (error) {
      if (error?.code === 11000) {
        const raced = await NotificationOutbox.findOne({ eventKey }).select("eventKey").lean();
        if (raced) {
          report.existing += 1;
          return;
        }
      }
      throw error;
    }
    return;
  }

  if (existing.status === "Processing") {
    // A null lock cannot safely be classified as stale, so never overwrite it.
    const stale = existing.lockedAt instanceof Date
      && existing.lockedAt.getTime() <= now.getTime() - STALE_LOCK_MS;
    if (!stale) {
      report.skippedActiveLock += 1;
      return;
    }

    if (!APPLY) {
      report.wouldRequeue += 1;
      return;
    }

    const result = await NotificationOutbox.updateOne({
      eventKey,
      status: "Processing",
      lockedAt: existing.lockedAt,
    }, {
      $set: {
        payload,
        status: "Pending",
        attempts: 0,
        lockedAt: null,
        nextAttemptAt: now,
        processedAt: null,
        lastError: null,
      },
    });
    if (result.modifiedCount === 1) report.requeued += 1;
    else report.skippedActiveLock += 1;
    return;
  }

  if (!["Pending", "Processed", "Failed"].includes(existing.status)) {
    report.skippedInvalid += 1;
    return;
  }

  if (!APPLY) {
    if (["Processed", "Failed"].includes(existing.status)) report.wouldRequeue += 1;
    else report.existing += 1;
    return;
  }

  const update = {
    $set: {
      payload,
      hospitalId: announcement.hospitalId,
      sourceId: announcement.announcementId,
      eventType: "announcement.published",
      sourceType: "Announcement",
    },
  };
  if (["Processed", "Failed"].includes(existing.status)) {
    Object.assign(update.$set, {
      status: "Pending",
      attempts: 0,
      nextAttemptAt: now,
      lockedAt: null,
      processedAt: null,
      lastError: null,
    });
  }

  const result = await NotificationOutbox.updateOne({ eventKey, status: existing.status }, update);
  if (result.modifiedCount === 1) {
    if (["Processed", "Failed"].includes(existing.status)) report.requeued += 1;
    else report.existing += 1;
  } else {
    // Another worker may have claimed or changed the event during this scan.
    report.skippedActiveLock += 1;
  }
}

async function runBackfill() {
  await dbConnect({ syncIndexes: false, autoIndex: false, autoCreate: false });
  const cutoff = new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const cursor = Announcement.find({
    status: "Published",
    publishedAt: { $gte: cutoff },
  })
    .sort({ publishedAt: 1, announcementId: 1 })
    .select("announcementId hospitalId title message priority audiences publishedAt")
    .lean()
    .cursor({ batchSize: BATCH_SIZE });

  const now = new Date();
  for await (const announcement of cursor) {
    report.scanned += 1;
    try {
      await processAnnouncement(announcement, now);
    } catch (error) {
      report.failed += 1;
      logError(error, {
        job: "announcement-notification-backfill",
        announcementId: announcement.announcementId,
        hospitalId: announcement.hospitalId,
        mode: report.mode,
      });
    }
  }

  console.info("Announcement notification backfill report", JSON.stringify({ ...report, cutoff: cutoff.toISOString() }, null, 2));
  if (report.failed > 0) process.exitCode = 1;
}

try {
  if (!APPLY) {
    console.info("DRY RUN: no database records will be changed. Pass --apply only after reviewing this report.");
  } else {
    console.warn("APPLY MODE: this will create or requeue eligible outbox events. Existing notifications are not deleted.");
  }
  await runBackfill();
} catch (error) {
  console.error("Announcement notification backfill failed", error?.message || error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
