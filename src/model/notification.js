import mongoose from "mongoose";
import Counter from "./counter.js";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES, NOTIFICATION_EVENT_TYPES } from "../constants/notificationTypes.js";

const { Schema, model } = mongoose;

const actionSchema = new Schema({
  type: { type: String, enum: ["navigate"], default: "navigate" },
  resource: { type: String, trim: true, maxlength: 80 },
  resourceId: { type: String, trim: true, maxlength: 120 },
}, { _id: false });

const notificationSchema = new Schema({
  notificationId: { type: String, required: true, unique: true, index: true },
  recipientId: { type: String, required: true, index: true },
  recipientRole: { type: String, enum: ["admin", "doctor", "nurse"], required: true, default: "admin" },
  hospitalId: { type: String, required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  category: { type: String, enum: NOTIFICATION_CATEGORIES, required: true },
  eventType: { type: String, enum: NOTIFICATION_EVENT_TYPES, required: true },
  priority: { type: String, enum: NOTIFICATION_PRIORITIES, default: "Medium" },
  sourceType: { type: String, required: true, trim: true, maxlength: 80 },
  sourceId: { type: String, required: true, trim: true, maxlength: 120 },
  action: { type: actionSchema, default: null },
  isRead: { type: Boolean, default: false, index: true },
  readAt: { type: Date, default: null },
  dedupeKey: { type: String, required: true, unique: true },
  metadata: { type: Schema.Types.Mixed, default: {} },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

/** Allocate the public notification identifier for both document saves and upserts. */
export async function createNextNotificationId() {
  const counter = await Counter.findOneAndUpdate(
    { _id: "notificationId" },
    { $inc: { sequence_value: 1 } },
    { new: true, upsert: true },
  );

  if (!counter || !Number.isSafeInteger(counter.sequence_value) || counter.sequence_value < 1) {
    throw new Error("Unable to allocate a notification identifier.");
  }

  return `NTF${String(counter.sequence_value).padStart(6, "0")}`;
}

notificationSchema.pre("validate", async function generateNotificationId() {
  if (!this.notificationId) {
    this.notificationId = await createNextNotificationId();
  }
});

notificationSchema.index({ recipientId: 1, recipientRole: 1, hospitalId: 1, createdAt: -1 });
notificationSchema.index({ recipientId: 1, recipientRole: 1, hospitalId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Notification = model("Notification", notificationSchema);
export default Notification;
