import { constructResponse } from "../util/responseFormatter.js";
import { httpStatusCode } from "../util/statusCode.js";
import {
  createDraft, listAnnouncements, getAnnouncement, updateDraft, deleteDraft,
  publishNow, scheduleAnnouncement, archiveAnnouncement, addAttachments,
  removeAttachment, createAttachmentDownload, visibleAnnouncements,
} from "../services/announcementService.js";
import {
  validateAnnouncementId, validateBody, validateListQuery, validateScheduleAt,
} from "../validators/announcementValidator.js";

function publicAnnouncement(value) {
  if (!value) return value;
  const clean = typeof value.toObject === "function" ? value.toObject() : { ...value };
  delete clean._id;
  delete clean.__v;
  delete clean.notificationEventPending;
  if (Array.isArray(clean.attachments)) clean.attachments = clean.attachments.map(({ storageKey, ...metadata }) => metadata);
  return clean;
}
function pageData(result) {
  return { ...result, items: result.items.map(publicAnnouncement) };
}

export async function createAnnouncement(req, res, next) {
  try {
    const data = await createDraft(req.announcementActor, validateBody(req.body));
    res.status(httpStatusCode.CREATED).json(constructResponse(true, httpStatusCode.CREATED, "Draft announcement created.", publicAnnouncement(data)));
  } catch (error) { next(error); }
}
export async function listAnnouncementsController(req, res, next) {
  try {
    const filters = validateListQuery(req.query);
    const result = await listAnnouncements(req.announcementActor, filters);
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Announcements retrieved.", pageData(result)));
  } catch (error) { next(error); }
}
export async function getAnnouncementController(req, res, next) {
  try {
    const item = await getAnnouncement(req.announcementActor, validateAnnouncementId(req.params.announcementId));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Announcement retrieved.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function updateAnnouncement(req, res, next) {
  try {
    const item = await updateDraft(req.announcementActor, validateAnnouncementId(req.params.announcementId), validateBody(req.body, { update: true }));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Draft announcement updated.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function deleteAnnouncement(req, res, next) {
  try {
    const result = await deleteDraft(req.announcementActor, validateAnnouncementId(req.params.announcementId));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Draft announcement deleted.", result));
  } catch (error) { next(error); }
}
export async function publishAnnouncement(req, res, next) {
  try {
    const item = await publishNow(req.announcementActor, validateAnnouncementId(req.params.announcementId));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Announcement published.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function scheduleAnnouncementController(req, res, next) {
  try {
    if (Object.keys(req.body || {}).some(key => key !== "scheduledAt")) throw Object.assign(new Error("Only scheduledAt is accepted."), { name: "ValidationError", statusCode: httpStatusCode.BAD_REQUEST, isOperational: true });
    const scheduledAt = validateScheduleAt(req.body?.scheduledAt);
    const item = await scheduleAnnouncement(req.announcementActor, validateAnnouncementId(req.params.announcementId), scheduledAt);
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Announcement scheduled.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function archiveAnnouncementController(req, res, next) {
  try {
    const item = await archiveAnnouncement(req.announcementActor, validateAnnouncementId(req.params.announcementId));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Announcement archived.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function uploadAnnouncementAttachments(req, res, next) {
  try {
    const item = await addAttachments(req.announcementActor, validateAnnouncementId(req.params.announcementId), req.files || []);
    res.status(httpStatusCode.CREATED).json(constructResponse(true, httpStatusCode.CREATED, "Announcement attachments uploaded.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function downloadAnnouncementAttachment(req, res, next) {
  try {
    const result = await createAttachmentDownload(req.announcementActor, validateAnnouncementId(req.params.announcementId), req.params.attachmentId);
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Temporary download link created.", result));
  } catch (error) { next(error); }
}
export async function deleteAnnouncementAttachment(req, res, next) {
  try {
    const item = await removeAttachment(req.announcementActor, validateAnnouncementId(req.params.announcementId), req.params.attachmentId);
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Draft attachment deleted.", publicAnnouncement(item)));
  } catch (error) { next(error); }
}
export async function listVisibleAnnouncements(req, res, next) {
  try {
    const { page = "1", limit = "20" } = req.query;
    if (!/^\d+$/.test(String(page)) || !/^\d+$/.test(String(limit)) || Number(page) < 1 || Number(limit) < 1 || Number(limit) > 100) throw Object.assign(new Error("page must be >= 1 and limit must be between 1 and 100."), { name: "ValidationError", statusCode: httpStatusCode.BAD_REQUEST, isOperational: true });
    const result = await visibleAnnouncements(req.announcementActor, Number(page), Number(limit));
    res.status(httpStatusCode.OK).json(constructResponse(true, httpStatusCode.OK, "Visible announcements retrieved.", pageData(result)));
  } catch (error) { next(error); }
}
