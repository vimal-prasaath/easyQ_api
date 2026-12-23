import express from "express";
import {
  listNotificationsController,
  getUnreadNotificationCountController,
  getNotificationController,
  markNotificationReadController,
  markAllNotificationsReadController,
  deleteNotificationController,
} from "../../controller/notification.js";
import { authenticateNotificationRecipient } from "../../middleware/notificationAuthorization.js";

const router = express.Router();
// All notification endpoints require an authenticated Admin, Doctor, or Nurse.
// The middleware resolves the actor and scopes every operation to that recipient.
router.use(authenticateNotificationRecipient);

// Fixed paths must be registered before /:notificationId.
router.get("/unread-count", getUnreadNotificationCountController);
router.patch("/read-all", markAllNotificationsReadController);
router.get("/", listNotificationsController);
router.get("/:notificationId", getNotificationController);
router.patch("/:notificationId/read", markNotificationReadController);
router.delete("/:notificationId", deleteNotificationController);

export default router;
