import express from "express";
import {
  createAnnouncement, listAnnouncementsController, getAnnouncementController,
  updateAnnouncement, deleteAnnouncement, publishAnnouncement,
  scheduleAnnouncementController, archiveAnnouncementController,
  uploadAnnouncementAttachments, downloadAnnouncementAttachment,
  deleteAnnouncementAttachment, listVisibleAnnouncements,
} from "../../controller/announcement.js";
import {
  authenticateAnnouncementAdmin, authenticateAnnouncementStaff,
  authenticateAnnouncementViewer,
} from "../../middleware/announcementAuthorization.js";
import { announcementUpload } from "../../middleware/announcementUpload.js";
import { validateAnnouncementId } from "../../validators/announcementValidator.js";

const router = express.Router();
const validateId = (req, res, next) => {
  try { validateAnnouncementId(req.params.announcementId); next(); } catch (error) { next(error); }
};

router.get("/visible", authenticateAnnouncementStaff, listVisibleAnnouncements);
router.post("/", authenticateAnnouncementAdmin, createAnnouncement);
router.get("/", authenticateAnnouncementAdmin, listAnnouncementsController);
router.get("/:announcementId/attachments/:attachmentId/download", authenticateAnnouncementViewer, validateId, downloadAnnouncementAttachment);
router.post("/:announcementId/attachments", authenticateAnnouncementAdmin, validateId, announcementUpload, uploadAnnouncementAttachments);
router.delete("/:announcementId/attachments/:attachmentId", authenticateAnnouncementAdmin, validateId, deleteAnnouncementAttachment);
router.post("/:announcementId/publish", authenticateAnnouncementAdmin, validateId, publishAnnouncement);
router.post("/:announcementId/schedule", authenticateAnnouncementAdmin, validateId, scheduleAnnouncementController);
router.post("/:announcementId/archive", authenticateAnnouncementAdmin, validateId, archiveAnnouncementController);
router.get("/:announcementId", authenticateAnnouncementAdmin, validateId, getAnnouncementController);
router.put("/:announcementId", authenticateAnnouncementAdmin, validateId, updateAnnouncement);
router.delete("/:announcementId", authenticateAnnouncementAdmin, validateId, deleteAnnouncement);

export default router;
