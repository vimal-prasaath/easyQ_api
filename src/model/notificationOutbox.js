import mongoose from "mongoose";
import { NOTIFICATION_EVENT_TYPES } from "../constants/notificationTypes.js";

const { Schema, model } = mongoose;

const notificationOutboxSchema = new Schema({
  eventKey: { type: String, required: true, unique: true },
  eventType: { type: String, enum: NOTIFICATION_EVENT_TYPES, required: true },
  sourceType: { type: String, required: true },
  sourceId: { type: String, required: true },
  hospitalId: { type: String, required: true },
  payload: { type: Schema.Types.Mixed, required: true, default: {} },
  status: { type: String, enum: ["Pending", "Processing", "Processed", "Failed"], default: "Pending", index: true },
  attempts: { type: Number, default: 0, min: 0 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lockedAt: { type: Date, default: null },
  processedAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 2000 },
}, { timestamps: true });

notificationOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });

const NotificationOutbox = model("NotificationOutbox", notificationOutboxSchema);
export default NotificationOutbox;
