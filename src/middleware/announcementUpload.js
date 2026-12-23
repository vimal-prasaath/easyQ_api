import multer from "multer";
import path from "node:path";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
const formats = {
  ".pdf": { mime: "application/pdf", test: b => b.subarray(0, 5).toString() === "%PDF-" },
  ".jpg": { mime: "image/jpeg", test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  ".jpeg": { mime: "image/jpeg", test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  ".png": { mime: "image/png", test: b => b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) },
  ".webp": { mime: "image/webp", test: b => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
  ".doc": { mime: "application/msword", test: b => b.subarray(0, 8).equals(Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])) },
  ".docx": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", test: b => b[0] === 0x50 && b[1] === 0x4b && [0x03,0x05,0x07].includes(b[2]) },
};

const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: MAX_FILES, fields: 0, parts: MAX_FILES },
});

export function announcementUpload(req, res, next) {
  if (!req.is("multipart/form-data")) return next(new EasyQError("ValidationError", httpStatusCode.BAD_REQUEST, true, "Content-Type must be multipart/form-data."));
  uploader.array("attachments", MAX_FILES)(req, res, error => {
    if (error) {
      const status = error.code === "LIMIT_FILE_SIZE" || error.code === "LIMIT_FILE_COUNT" ? 413 : httpStatusCode.BAD_REQUEST;
      return next(new EasyQError("FileUploadError", status, true, error.code === "LIMIT_FILE_SIZE" ? "Attachments must be 10 MB or smaller." : error.code === "LIMIT_FILE_COUNT" ? `A maximum of ${MAX_FILES} attachments is allowed per upload.` : error.message));
    }
    for (const file of req.files || []) {
      const ext = path.extname(file.originalname).toLowerCase();
      const format = formats[ext];
      if (!format || file.mimetype !== format.mime || !format.test(file.buffer)) {
        return next(new EasyQError("ValidationError", 415, true, `Attachment ${file.originalname} has an unsupported extension, MIME type, or file signature.`));
      }
    }
    next();
  });
}

export const ANNOUNCEMENT_MAX_FILES = MAX_FILES;
