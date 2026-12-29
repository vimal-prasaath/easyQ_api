import Notification from "../model/notification.js";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";

const fail = (name, status, message) => new EasyQError(name, status, true, message);

function recipientScope(actor, now = new Date()) {
  return {
    recipientId: actor.id,
    recipientRole: actor.role,
    hospitalId: actor.hospitalId,
    expiresAt: { $gt: now },
  };
}

export async function listNotifications(actor, filters, now = new Date()) {
  const query = recipientScope(actor, now);
  if (filters.category) query.category = filters.category;
  if (filters.priority) query.priority = filters.priority;
  if (typeof filters.isRead === "boolean") query.isRead = filters.isRead;
  if (filters.startDate || filters.endDate) {
    query.createdAt = {};
    if (filters.startDate) query.createdAt.$gte = filters.startDate;
    if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate.getTime() + 24 * 60 * 60 * 1000 - 1);
  }

  const skip = (filters.page - 1) * filters.limit;
  const [items, total] = await Promise.all([
    Notification.find(query).sort({ createdAt: -1 }).skip(skip).limit(filters.limit).lean(),
    Notification.countDocuments(query),
  ]);
  return { items, page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) };
}

export async function getNotification(actor, notificationId, now = new Date()) {
  const item = await Notification.findOne({ ...recipientScope(actor, now), notificationId }).lean();
  if (!item) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Notification not found.");
  return item;
}

export async function getUnreadNotificationCount(actor, now = new Date()) {
  return Notification.countDocuments({ ...recipientScope(actor, now), isRead: false });
}

export async function markNotificationRead(actor, notificationId, now = new Date()) {
  const scope = { ...recipientScope(actor, now), notificationId };

  // Atomically record only the first successful read transition.
  const updated = await Notification.findOneAndUpdate(
    { ...scope, isRead: false },
    { $set: { isRead: true, readAt: now } },
    { new: true },
  ).lean();
  if (updated) return updated;

  // If already read, return the existing record without changing readAt.
  const existing = await Notification.findOne(scope).lean();
  if (existing) return existing;
  throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Notification not found.");
}

export async function markAllNotificationsRead(actor, now = new Date()) {
  const result = await Notification.updateMany({ ...recipientScope(actor, now), isRead: false }, {
    $set: { isRead: true, readAt: now },
  });
  return { modifiedCount: result.modifiedCount || 0 };
}

export async function deleteNotification(actor, notificationId, now = new Date()) {
  const result = await Notification.deleteOne({ ...recipientScope(actor, now), notificationId });
  if (!result.deletedCount) throw fail("NotFoundError", httpStatusCode.NOT_FOUND, "Notification not found.");
  return { notificationId, deleted: true };
}
