import { constructResponse } from "../util/responseFormatter.js";
import { httpStatusCode } from "../util/statusCode.js";
import {
  listNotifications,
  getNotification,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
} from "../services/notificationService.js";
import { validateNotificationId, validateNotificationListQuery } from "../validators/notificationValidator.js";

function publicNotification(value) {
  if (!value) return value;
  const clean = typeof value.toObject === "function" ? value.toObject() : { ...value };
  delete clean._id;
  delete clean.__v;
  delete clean.recipientId;
  delete clean.recipientRole;
  delete clean.hospitalId;
  delete clean.dedupeKey;
  return clean;
}

function publicPage(result) {
  return { ...result, items: result.items.map(publicNotification) };
}

export async function listNotificationsController(req, res, next) {
  try {
    const filters = validateNotificationListQuery(req.query);
    const result = await listNotifications(req.notificationActor, filters);
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "Notifications retrieved.", publicPage(result),
    ));
  } catch (error) { return next(error); }
}

export async function getUnreadNotificationCountController(req, res, next) {
  try {
    const count = await getUnreadNotificationCount(req.notificationActor);
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "Unread notification count retrieved.", { count },
    ));
  } catch (error) { return next(error); }
}

export async function getNotificationController(req, res, next) {
  try {
    const item = await getNotification(req.notificationActor, validateNotificationId(req.params.notificationId));
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "Notification retrieved.", publicNotification(item),
    ));
  } catch (error) { return next(error); }
}

export async function markNotificationReadController(req, res, next) {
  try {
    const item = await markNotificationRead(req.notificationActor, validateNotificationId(req.params.notificationId));
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "Notification marked as read.", publicNotification(item),
    ));
  } catch (error) { return next(error); }
}

export async function markAllNotificationsReadController(req, res, next) {
  try {
    const result = await markAllNotificationsRead(req.notificationActor);
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "All notifications marked as read.", result,
    ));
  } catch (error) { return next(error); }
}

export async function deleteNotificationController(req, res, next) {
  try {
    const result = await deleteNotification(req.notificationActor, validateNotificationId(req.params.notificationId));
    return res.status(httpStatusCode.OK).json(constructResponse(
      true, httpStatusCode.OK, "Notification deleted.", result,
    ));
  } catch (error) { return next(error); }
}
