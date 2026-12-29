import mongoose from "mongoose";
import Counter from "./counter.js";

const { Schema, model } = mongoose;

export const ANNOUNCEMENT_PRIORITIES = ["High", "Medium", "Low"];
export const ANNOUNCEMENT_AUDIENCES = ["All Staff", "Doctors", "Nurses", "Help Desk"];
export const ANNOUNCEMENT_STATUSES = ["Draft", "Scheduled", "Published", "Archived"];

const attachmentSchema = new Schema({
  attachmentId: { type: String, required: true },
  originalName: { type: String, required: true, maxlength: 255 },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 1, max: 10 * 1024 * 1024 },
  storageKey: { type: String, required: true },
  uploadedAt: { type: Date, default: Date.now, required: true },
}, { _id: false });

const announcementSchema = new Schema({
  announcementId: { type: String, unique: true, index: true },
  title: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
  message: { type: String, required: true, trim: true, minlength: 1, maxlength: 20000 },
  priority: { type: String, enum: ANNOUNCEMENT_PRIORITIES, required: true, default: "Medium" },
  audiences: { type: [{ type: String, enum: ANNOUNCEMENT_AUDIENCES }], required: true, validate: { validator: values => Array.isArray(values) && values.length > 0, message: "Select at least one audience." } },
  hospitalId: { type: String, required: true, index: true },
  attachments: { type: [attachmentSchema], default: [] },
  status: { type: String, enum: ANNOUNCEMENT_STATUSES, required: true, default: "Draft" },
  scheduledAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  archivedAt: { type: Date, default: null },
  // Internal retry flag for durable creation of the announcement notification outbox event.
  notificationEventPending: { type: Boolean, default: false, index: true },
  createdById: { type: String, required: true, index: true },
  createdByRole: { type: String, enum: ["admin"], required: true },
  updatedById: { type: String, required: true },
}, { timestamps: true });

announcementSchema.pre("save", async function generateAnnouncementId() {
  if (this.announcementId) return;
  const counter = await Counter.findOneAndUpdate(
    { _id: "announcementId" },
    { $inc: { sequence_value: 1 } },
    { new: true, upsert: true }
  );
  this.announcementId = `AN${String(counter.sequence_value).padStart(6, "0")}`;
});

announcementSchema.index({ hospitalId: 1, status: 1 });
announcementSchema.index({ hospitalId: 1, status: 1, publishedAt: -1 });
announcementSchema.index({ hospitalId: 1, status: 1, scheduledAt: 1 });
announcementSchema.index({ createdById: 1, createdAt: -1 });

const Announcement = model("Announcement", announcementSchema);
export default Announcement;
