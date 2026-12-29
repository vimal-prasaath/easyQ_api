import Joi from "joi";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES } from "../constants/notificationTypes.js";

const badRequest = (message) => new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, message);

export function validateNotificationId(value) {
  if (!/^NTF\d{6,}$/.test(value || "")) throw badRequest("Invalid notificationId.");
  return value;
}

export function validateNotificationListQuery(query) {
  const schema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    category: Joi.string().valid(...NOTIFICATION_CATEGORIES),
    priority: Joi.string().valid(...NOTIFICATION_PRIORITIES),
    isRead: Joi.boolean(),
    startDate: Joi.date().iso(),
    endDate: Joi.date().iso(),
  }).unknown(false);
  const { error, value } = schema.validate(query, { abortEarly: false, convert: true });
  if (error) throw badRequest(error.details.map(item => item.message).join("; "));
  if (value.startDate && value.endDate && value.startDate > value.endDate) {
    throw badRequest("startDate must be earlier than or equal to endDate.");
  }
  return value;
}
