import "dotenv/config";
import mongoose from "mongoose";
import { dbConnect } from "../src/config/dbConnect.js";
import Notification, { createNextNotificationId } from "../src/model/notification.js";

/**
 * One-time repair for notification records created by older upsert code that
 * bypassed the Mongoose save hook and therefore have no public notificationId.
 * Safe to rerun: records with an existing ID are never changed.
 */
async function backfillNotificationIds() {
  await dbConnect();

  const cursor = Notification.find({
    $or: [
      { notificationId: { $exists: false } },
      { notificationId: null },
      { notificationId: "" },
    ],
  }).select("_id").lean().cursor();

  let scanned = 0;
  let updated = 0;

  for await (const record of cursor) {
    scanned += 1;
    const notificationId = await createNextNotificationId();
    const result = await Notification.updateOne(
      {
        _id: record._id,
        $or: [
          { notificationId: { $exists: false } },
          { notificationId: null },
          { notificationId: "" },
        ],
      },
      { $set: { notificationId } },
    );
    updated += result.modifiedCount || 0;
  }

  return { scanned, updated };
}

try {
  const result = await backfillNotificationIds();
  console.info("Notification ID backfill completed", result);
} catch (error) {
  console.error("Notification ID backfill failed", error?.message || error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
