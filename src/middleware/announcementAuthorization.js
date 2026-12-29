import jwt from "jsonwebtoken";
import AdminProfile from "../model/adminProfile.js";
import Doctor from "../model/doctor.js";
import Nurse from "../model/nurse.js";
import Hospital from "../model/hospital.js";
import { resolveActiveAdminHospital } from "../util/adminHospitalAssignment.js";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";

const fail = (status, message) => new EasyQError(status === 401 ? "UnauthorizedError" : "ForbiddenError", status, true, message);
function decodeAccessToken(req) {
  const cached = req.announcementAuthToken;
  if (cached) return cached;
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw fail(httpStatusCode.UNAUTHORIZED, "Bearer access token is required.");
  const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
  if (!decoded?.data?.userId || !decoded?.data?.role || decoded.type === "refresh") throw fail(httpStatusCode.UNAUTHORIZED, "A valid access token is required.");
  return decoded;
}

export async function authenticateAnnouncementAdmin(req, res, next) {
  try {
    const decoded = decodeAccessToken(req);
    if (decoded.data.role !== "admin") throw fail(httpStatusCode.FORBIDDEN, "Only hospital Admins can manage announcements.");
    const admin = await AdminProfile.findOne({ adminId: decoded.data.userId }).select("adminId hospitalId verificationStatus isActive");
    if (!admin || !admin.hospitalId) throw fail(httpStatusCode.FORBIDDEN, "A hospital Admin profile is required.");
    if (!admin.isActive) throw fail(httpStatusCode.FORBIDDEN, "Inactive Admin accounts cannot manage announcements.");
    if (admin.verificationStatus !== "Approved") throw fail(httpStatusCode.FORBIDDEN, "Admin approval is required to manage announcements.");
    const hospital = await resolveActiveAdminHospital(admin);
    if (!hospital) throw fail(httpStatusCode.FORBIDDEN, "The Admin does not have an active hospital assignment.");
    req.announcementActor = { id: admin.adminId, role: "admin", hospitalId: hospital.hospitalId };
    next();
  } catch (error) {
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) return next(fail(httpStatusCode.UNAUTHORIZED, "Invalid or expired access token."));
    next(error);
  }
}

export async function authenticateAnnouncementStaff(req, res, next) {
  try {
    const decoded = decodeAccessToken(req);
    const { role, userId } = decoded.data;
    if (role !== "doctor" && role !== "nurse") throw fail(httpStatusCode.FORBIDDEN, "Only Doctors and Nurses can view staff announcements.");
    const staff = role === "doctor"
      ? await Doctor.findOne({ doctorId: userId, isPasswordSet: true }).select("doctorId hospitalId isPasswordSet")
      : await Nurse.findOne({ nurseId: userId, isPasswordSet: true }).select("nurseId hospitalId isPasswordSet");
    if (!staff?.hospitalId) throw fail(httpStatusCode.FORBIDDEN, "Active staff membership and hospital assignment are required.");
    const hospital = await Hospital.findOne({ hospitalId: staff.hospitalId, isActive: true }).select("hospitalId isActive");
    if (!hospital) throw fail(httpStatusCode.FORBIDDEN, "Staff member is not assigned to an active hospital.");
    req.announcementActor = { id: userId, role, hospitalId: hospital.hospitalId };
    next();
  } catch (error) {
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) return next(fail(httpStatusCode.UNAUTHORIZED, "Invalid or expired access token."));
    next(error);
  }
}

export async function authenticateAnnouncementViewer(req, res, next) {
  try {
    const decoded = decodeAccessToken(req);
    req.announcementAuthToken = decoded;
    if (decoded.data.role === "admin") return authenticateAnnouncementAdmin(req, res, next);
    if (decoded.data.role === "doctor" || decoded.data.role === "nurse") return authenticateAnnouncementStaff(req, res, next);
    throw fail(httpStatusCode.FORBIDDEN, "Only approved hospital Admins and active Doctors or Nurses may access attachments.");
  } catch (error) {
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) return next(fail(httpStatusCode.UNAUTHORIZED, "Invalid or expired access token."));
    next(error);
  }
}
