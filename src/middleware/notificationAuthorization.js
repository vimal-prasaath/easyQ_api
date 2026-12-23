import AdminProfile from "../model/adminProfile.js";
import Hospital from "../model/hospital.js";
import { resolveActiveAdminHospital } from "../util/adminHospitalAssignment.js";
import Doctor from "../model/doctor.js";
import Nurse from "../model/nurse.js";
import { EasyQError } from "../config/error.js";
import { httpStatusCode } from "../util/statusCode.js";
import { compareToken } from "../util/tokenGenerator.js";

const fail = (status, message) => new EasyQError(
  status === httpStatusCode.UNAUTHORIZED ? "UnauthorizedError" : "ForbiddenError",
  status,
  true,
  message,
);

export async function authenticateNotificationRecipient(req, res, next) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw fail(httpStatusCode.UNAUTHORIZED, "Bearer access token is required.");
    }
    const decoded = await compareToken(header.slice(7));
    if (!decoded?.data?.userId || decoded.type === "refresh") {
      throw fail(httpStatusCode.UNAUTHORIZED, "A valid access token is required.");
    }

    if (decoded.data.role === "admin" && decoded.type === "access") {
      const admin = await AdminProfile.findOne({ adminId: decoded.data.userId })
        .select("adminId hospitalId verificationStatus isActive");
      if (!admin?.hospitalId || !admin.isActive || admin.verificationStatus !== "Approved") {
        throw fail(httpStatusCode.FORBIDDEN, "An active, approved hospital Admin profile is required.");
      }
      const hospital = await resolveActiveAdminHospital(admin);
      if (!hospital) throw fail(httpStatusCode.FORBIDDEN, "The Admin does not have an active hospital assignment.");
      req.notificationActor = { id: admin.adminId, role: "admin", hospitalId: hospital.hospitalId };
    } else if (decoded.data.role === "doctor" && decoded.type === "doctor") {
      const doctor = await Doctor.findOne({ doctorId: decoded.data.userId, isPasswordSet: true })
        .select("doctorId hospitalId isPasswordSet");
      if (!doctor?.hospitalId) throw fail(httpStatusCode.FORBIDDEN, "An activated Doctor profile is required.");
      const hospital = await Hospital.findOne({ hospitalId: doctor.hospitalId, isActive: true })
        .select("hospitalId isActive");
      if (!hospital) throw fail(httpStatusCode.FORBIDDEN, "The Doctor's hospital is not active.");
      req.notificationActor = { id: doctor.doctorId, role: "doctor", hospitalId: hospital.hospitalId };
    } else if (decoded.data.role === "nurse" && decoded.type === "nurse") {
      const nurse = await Nurse.findOne({ nurseId: decoded.data.userId, isPasswordSet: true })
        .select("nurseId hospitalId isPasswordSet");
      if (!nurse?.hospitalId) throw fail(httpStatusCode.FORBIDDEN, "An activated Nurse profile is required.");
      const hospital = await Hospital.findOne({ hospitalId: nurse.hospitalId, isActive: true })
        .select("hospitalId isActive");
      if (!hospital) throw fail(httpStatusCode.FORBIDDEN, "The Nurse's hospital is not active.");
      req.notificationActor = { id: nurse.nurseId, role: "nurse", hospitalId: hospital.hospitalId };
    } else {
      throw fail(httpStatusCode.UNAUTHORIZED, "A valid Admin, Doctor, or Nurse access token is required.");
    }
    return next();
  } catch (error) {
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) {
      return next(fail(httpStatusCode.UNAUTHORIZED, "Invalid or expired access token."));
    }
    return next(error);
  }
}

export const authenticateNotificationAdmin = authenticateNotificationRecipient;
