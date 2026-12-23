import "../config/firebaseAdmin.js";
import { getStorage } from "firebase-admin/storage";
import { randomUUID } from "node:crypto";
import path from "node:path";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const safeDisplayName = name => path.basename(String(name || "attachment")).replace(/[\r\n\"\\]/g, "_").slice(0, 255);
const bucket = () => {
  if (!process.env.STORAGE_BUCKET_NAME) throw new Error("STORAGE_BUCKET_NAME is required for announcement attachments.");
  return getStorage().bucket(process.env.STORAGE_BUCKET_NAME);
};

export async function storeAnnouncementAttachment({ buffer, originalName, mimeType, hospitalId, announcementId }) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_ATTACHMENT_BYTES) throw new Error("Invalid announcement attachment size.");
  const extension = path.extname(safeDisplayName(originalName)).toLowerCase();
  const key = `announcements/${hospitalId}/${announcementId}/${randomUUID()}${extension}`;
  await bucket().file(key).save(buffer, {
    resumable: false,
    validation: "crc32c",
    metadata: {
      contentType: mimeType,
      contentDisposition: `attachment; filename="${safeDisplayName(originalName)}"`,
      metadata: { purpose: "announcement-attachment", hospitalId, announcementId },
    },
  });
  return key;
}

export async function signedAnnouncementDownload(storageKey, originalName, expiresInSeconds = 300) {
  const [url] = await bucket().file(storageKey).getSignedUrl({
    action: "read",
    expires: Date.now() + expiresInSeconds * 1000,
    responseDisposition: `attachment; filename="${safeDisplayName(originalName)}"`,
  });
  return url;
}

export async function deleteAnnouncementObject(storageKey) {
  await bucket().file(storageKey).delete({ ignoreNotFound: true });
}
