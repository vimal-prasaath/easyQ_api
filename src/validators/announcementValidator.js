import Joi from "joi";
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_PRIORITIES } from "../model/announcement.js";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";

const schema = Joi.object({
  title: Joi.string().trim().min(1).max(200).required(),
  message: Joi.string().trim().min(1).max(20000).required(),
  priority: Joi.string().valid(...ANNOUNCEMENT_PRIORITIES).default("Medium"),
  audiences: Joi.array().items(Joi.string().valid(...ANNOUNCEMENT_AUDIENCES)).min(1).unique().required(),
}).unknown(false);
const updateSchema = Joi.object({
  title: Joi.string().trim().min(1).max(200),
  message: Joi.string().trim().min(1).max(20000),
  priority: Joi.string().valid(...ANNOUNCEMENT_PRIORITIES),
  audiences: Joi.array().items(Joi.string().valid(...ANNOUNCEMENT_AUDIENCES)).min(1).unique(),
}).min(1).unknown(false);

export function validateBody(body, { update = false } = {}) {
  const { error, value } = (update ? updateSchema : schema).validate(body, { abortEarly: false, convert: true });
  if (error) throw new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, error.details.map(item => item.message).join("; "));
  return value;
}
export function validateScheduleAt(value, now = new Date()) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime()) || date <= now) throw new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, "scheduledAt must be a valid future date and time.");
  return date;
}
export function validateAnnouncementId(value) {
  if (!/^AN\d{6}$/.test(value || "")) throw new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, "Invalid announcementId.");
  return value;
}
export function validateListQuery(query) {
  const querySchema = Joi.object({
    status: Joi.string().valid("Draft", "Scheduled", "Published", "Archived"),
    priority: Joi.string().valid(...ANNOUNCEMENT_PRIORITIES),
    audience: Joi.string().valid(...ANNOUNCEMENT_AUDIENCES),
    search: Joi.string().trim().max(200).allow(""),
    startDate: Joi.date().iso(), endDate: Joi.date().iso(),
    page: Joi.number().integer().min(1).default(1), limit: Joi.number().integer().min(1).max(100).default(20),
  }).unknown(false);
  const { error, value } = querySchema.validate(query, { abortEarly: false, convert: true });
  if (error) throw new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, error.details.map(item => item.message).join("; "));
  if (value.startDate && value.endDate && value.startDate > value.endDate) throw new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, "startDate must be earlier than or equal to endDate.");
  return value;
}
