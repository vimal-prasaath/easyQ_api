import AdminProfile from "../model/adminProfile.js";
import Hospital from "../model/hospital.js";
import Doctor from "../model/doctor.js";
import { adminHospitalReferenceMatches } from "../util/adminHospitalAssignment.js";

/**
 * Resolve the notification recipient from trusted database relationships.
 * The current Hospital schema contains one owning adminId, so v1 intentionally
 * targets that single approved, active Admin rather than guessing a team list.
 */
export async function resolveHospitalAdminRecipient(hospitalId) {
  const hospital = await Hospital.findOne({ hospitalId, isActive: true })
    .select("hospitalId adminId isActive").lean();
  if (!hospital?.adminId) {
    throw new Error(`No active owning Admin is configured for hospital ${hospitalId}.`);
  }

  const admin = await AdminProfile.findOne({
    adminId: hospital.adminId,
    isActive: true,
    verificationStatus: "Approved",
  }).select("adminId hospitalId").lean();

  if (!admin || !adminHospitalReferenceMatches(admin.hospitalId, hospital)) {
    throw new Error(`The owning Admin for hospital ${hospitalId} is not active and approved.`);
  }

  return { recipientId: admin.adminId, recipientRole: "admin", hospitalId: hospital.hospitalId };
}

/** Resolve both trusted recipients for a booking; never accept recipient IDs from the client. */
export async function resolveAppointmentBookingRecipients({ hospitalId, doctorId }) {
  const [adminRecipient, doctor, hospital] = await Promise.all([
    resolveHospitalAdminRecipient(hospitalId),
    Doctor.findOne({ doctorId, hospitalId, isPasswordSet: true })
      .select("doctorId hospitalId name").lean(),
    Hospital.findOne({ hospitalId, isActive: true }).select("hospitalId name isActive").lean(),
  ]);

  if (!hospital) throw new Error(`Hospital ${hospitalId} is not active or does not exist.`);
  if (!doctor) throw new Error(`Doctor ${doctorId} is not an active, activated doctor of hospital ${hospitalId}.`);

  return [
    adminRecipient,
    { recipientId: doctor.doctorId, recipientRole: "doctor", hospitalId: doctor.hospitalId },
  ];
}
