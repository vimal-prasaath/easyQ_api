import { randomUUID } from "node:crypto";
import Announcement from "../model/announcement.js";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";
import { storeAnnouncementAttachment, deleteAnnouncementObject } from "./announcementStorage.js";
import { publishAnnouncementNotification, enqueueAnnouncementPublishedEvent } from "./notificationEventService.js";
import { logError } from "../config/logger.js";

const fail = (type, status, message) => new EasyQError(type, status, true, message);
const byId = (announcementId, hospitalId) => ({ announcementId, hospitalId });
const unsupportedAudience = audiences => audiences.includes("Help Desk");
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function createDraft(actor, input) {
  const announcement = await Announcement.create({
    ...input, hospitalId: actor.hospitalId, status: "Draft",
    createdById: actor.id, createdByRole: "admin", updatedById: actor.id,
  });
  return announcement;
}

export async function listAnnouncements(actor, filters) {
  const query = { hospitalId: actor.hospitalId };
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (filters.audience) query.audiences = filters.audience;
  if (filters.search) {
    const pattern = new RegExp(escapeRegExp(filters.search), "i");
    query.$or = [{ title: pattern }, { message: pattern }];
  }
  if (filters.startDate || filters.endDate) {
    query.createdAt = {};
    if (filters.startDate) query.createdAt.$gte = filters.startDate;
    if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate.getTime() + 24 * 60 * 60 * 1000 - 1);
  }
  const skip = (filters.page - 1) * filters.limit;
  const [items, total] = await Promise.all([
    Announcement.find(query).sort({ createdAt: -1 }).skip(skip).limit(filters.limit).lean(),
    Announcement.countDocuments(query),
  ]);
  return { items, page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) };
}

export async function getAnnouncement(actor, announcementId) {
  const item = await Announcement.findOne(byId(announcementId, actor.hospitalId)).lean();
  if (!item) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Announcement not found.");
  return item;
}

export async function updateDraft(actor, announcementId, input) {
  const item = await Announcement.findOneAndUpdate({
    ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id,
  }, { $set: { ...input, updatedById: actor.id } }, { new: true, runValidators: true });
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Only the creating Admin may edit this hospital's Draft announcement.");
  return item;
}

export async function deleteDraft(actor, announcementId) {
  const item = await Announcement.findOne({ ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id });
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Only the creating Admin may delete a Draft announcement.");
  for (const attachment of item.attachments) await deleteAnnouncementObject(attachment.storageKey);
  await item.deleteOne();
  return { announcementId };
}

export async function publishNow(actor, announcementId, now = new Date()) {
  const current = await Announcement.findOne(byId(announcementId, actor.hospitalId));
  if (!current) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Announcement not found.");
  if (!["Draft", "Scheduled"].includes(current.status)) throw fail("ConflictError", httpStatusCode.CONFLICT, `Cannot publish an announcement in ${current.status} status.`);
  if (unsupportedAudience(current.audiences)) throw fail("ValidationError", httpStatusCode.BAD_REQUEST, "Help Desk publishing is unavailable until a verified Help Desk membership source is configured.");
  const published = await Announcement.findOneAndUpdate({
    ...byId(announcementId, actor.hospitalId), status: current.status,
  }, { $set: { status: "Published", publishedAt: now, scheduledAt: null, updatedById: actor.id, notificationEventPending: true } }, { new: true, runValidators: true });
  if (!published) throw fail("ConflictError", httpStatusCode.CONFLICT, "Announcement status changed; reload and try again.");
  // Publishing remains successful even if notification persistence is temporarily unavailable.
  // The outbox worker is idempotent and processes queued events on the existing schedule.
  try {
    await publishAnnouncementNotification(published);
  } catch (error) {
    logError("Failed to enqueue/process Admin notification for published announcement", {
      announcementId, hospitalId: actor.hospitalId, message: error.message,
    });
  }
  return published;
}

export async function scheduleAnnouncement(actor, announcementId, scheduledAt) {
  const item = await Announcement.findOneAndUpdate({
    ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id,
  }, { $set: { status: "Scheduled", scheduledAt, updatedById: actor.id } }, { new: true, runValidators: true });
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Only the creating Admin may schedule a Draft announcement.");
  if (unsupportedAudience(item.audiences)) {
    await Announcement.updateOne(byId(announcementId, actor.hospitalId), { $set: { status: "Draft", scheduledAt: null } });
    throw fail("ValidationError", httpStatusCode.BAD_REQUEST, "Help Desk scheduling is unavailable until a verified Help Desk membership source is configured.");
  }
  return item;
}

export async function archiveAnnouncement(actor, announcementId, now = new Date()) {
  const item = await Announcement.findOneAndUpdate({
    ...byId(announcementId, actor.hospitalId), status: "Published",
  }, { $set: { status: "Archived", archivedAt: now, updatedById: actor.id } }, { new: true });
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Only Published announcements can be archived.");
  return item;
}

export async function addAttachments(actor, announcementId, files) {
  if (!files.length) throw fail("ValidationError", httpStatusCode.BAD_REQUEST, "At least one attachment is required.");
  const item = await Announcement.findOne({ ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id }).lean();
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Attachments can only be added to your Draft announcements.");
  const currentCount = item.attachments?.length || 0;
  if (currentCount + files.length > 5) throw fail("ValidationError", httpStatusCode.BAD_REQUEST, "A maximum of 5 attachments is allowed per announcement.");
  const uploadedKeys = [];
  try {
    const attachments = [];
    for (const file of files) {
      const storageKey = await storeAnnouncementAttachment({ buffer: file.buffer, originalName: file.originalname, mimeType: file.mimetype, hospitalId: actor.hospitalId, announcementId });
      uploadedKeys.push(storageKey);
      attachments.push({ attachmentId: randomUUID(), originalName: file.originalname, mimeType: file.mimetype, size: file.size, storageKey, uploadedAt: new Date() });
    }
    const result = await Announcement.findOneAndUpdate({
      ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id,
      $expr: { $lte: [{ $size: { $ifNull: ["$attachments", []] } }, 5 - attachments.length] },
    }, { $push: { attachments: { $each: attachments } }, $set: { updatedById: actor.id } }, { new: true, runValidators: true });
    if (!result) throw fail("ConflictError", httpStatusCode.CONFLICT, "Announcement changed during upload; retry against the current Draft.");
    return result;
  } catch (error) {
    await Promise.allSettled(uploadedKeys.map(deleteAnnouncementObject));
    throw error;
  }
}

export async function removeAttachment(actor, announcementId, attachmentId) {
  const item = await Announcement.findOne({ ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id });
  if (!item) throw fail("ConflictError", httpStatusCode.CONFLICT, "Attachments can only be removed from your Draft announcements.");
  const attachment = item.attachments.find(file => file.attachmentId === attachmentId);
  if (!attachment) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Attachment not found.");
  await deleteAnnouncementObject(attachment.storageKey);
  const result = await Announcement.findOneAndUpdate({
    ...byId(announcementId, actor.hospitalId), status: "Draft", createdById: actor.id,
    "attachments.attachmentId": attachmentId,
  }, { $pull: { attachments: { attachmentId } }, $set: { updatedById: actor.id } }, { new: true });
  if (!result) throw fail("ConflictError", httpStatusCode.CONFLICT, "Announcement changed while removing the attachment.");
  return result;
}

export async function publishDueAnnouncements(now = new Date(), batchSize = 100) {
  const due = await Announcement.find({ status: "Scheduled", scheduledAt: { $lte: now }, audiences: { $nin: ["Help Desk"] } })
    .sort({ scheduledAt: 1 }).limit(batchSize).select("announcementId hospitalId scheduledAt title message priority audiences").lean();
  let publishedCount = 0;
  for (const item of due) {
    const result = await Announcement.updateOne({
      announcementId: item.announcementId, hospitalId: item.hospitalId,
      status: "Scheduled", scheduledAt: { $lte: now },
    }, { $set: { status: "Published", publishedAt: now, scheduledAt: null, notificationEventPending: true } });
    if (result.modifiedCount === 1) {
      publishedCount += 1;
      try {
        await enqueueAnnouncementPublishedEvent({ ...item, publishedAt: now });
      } catch (error) {
        logError("Failed to enqueue Admin notification for scheduled announcement", {
          announcementId: item.announcementId, hospitalId: item.hospitalId, message: error.message,
        });
      }
    }
  }
  return { scanned: due.length, published: publishedCount };
}

export async function visibleAnnouncements(actor, page, limit) {
  const audience = actor.role === "doctor" ? "Doctors" : "Nurses";
  const query = { hospitalId: actor.hospitalId, status: "Published", audiences: { $in: ["All Staff", audience] } };
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    Announcement.find(query).sort({ publishedAt: -1 }).skip(skip).limit(limit).lean(),
    Announcement.countDocuments(query),
  ]);
  return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
}

import { signedAnnouncementDownload } from "./announcementStorage.js";

export async function createAttachmentDownload(actor, announcementId, attachmentId) {
  const item = await Announcement.findOne(byId(announcementId, actor.hospitalId)).lean();
  if (!item) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Announcement not found.");
  if (actor.role !== "admin") {
    const requiredAudience = actor.role === "doctor" ? "Doctors" : "Nurses";
    if (item.status !== "Published" || !item.audiences.some(value => value === "All Staff" || value === requiredAudience)) {
      throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Announcement attachment not found.");
    }
  }
  const attachment = item.attachments.find(file => file.attachmentId === attachmentId);
  if (!attachment) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Announcement attachment not found.");
  const expiresInSeconds = 300;
  const downloadUrl = await signedAnnouncementDownload(attachment.storageKey, attachment.originalName, expiresInSeconds);
  return { downloadUrl, expiresInSeconds, fileName: attachment.originalName, mimeType: attachment.mimeType };
}
