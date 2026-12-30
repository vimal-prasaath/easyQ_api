import AdminProfile from "../model/adminProfile.js";
import Hospital from "../model/hospital.js";
import Doctor from "../model/doctor.js";
import Nurse from "../model/nurse.js";
import { ANNOUNCEMENT_AUDIENCES } from "../model/announcement.js";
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
export async function resolveAppointmentBookingRecipients({ hospitalId, doctorId } = {}) {
  if (typeof hospitalId !== "string" || !hospitalId.trim()) {
    throw new Error("A valid hospitalId is required to resolve appointment booking recipients.");
  }
  if (typeof doctorId !== "string" || !doctorId.trim()) {
    throw new Error("A valid doctorId is required to resolve appointment booking recipients.");
  }

  // Resolve both required recipients independently so a failure contains useful
  // role-specific diagnostics instead of hiding which relationship is invalid.
  const [adminResult, doctorResult, hospitalResult] = await Promise.allSettled([
    resolveHospitalAdminRecipient(hospitalId),
    // A doctor who has not set a password yet must not block the Admin's notification.
    Doctor.findOne({ doctorId, hospitalId })
      .select("doctorId hospitalId name").lean(),
    Hospital.findOne({ hospitalId, isActive: true }).select("hospitalId name isActive").lean(),
  ]);

  const recipientErrors = [];
  if (adminResult.status === "rejected") {
    recipientErrors.push({ role: "admin", recipientId: null, reason: adminResult.reason?.message || String(adminResult.reason) });
  }
  if (doctorResult.status === "rejected") {
    recipientErrors.push({ role: "doctor", recipientId: doctorId, reason: doctorResult.reason?.message || String(doctorResult.reason) });
  } else if (!doctorResult.value) {
    recipientErrors.push({ role: "doctor", recipientId: doctorId, reason: `Doctor ${doctorId} does not belong to hospital ${hospitalId}.` });
  }
  if (hospitalResult.status === "rejected") {
    recipientErrors.push({ role: "hospital", recipientId: null, reason: hospitalResult.reason?.message || String(hospitalResult.reason) });
  } else if (!hospitalResult.value) {
    recipientErrors.push({ role: "hospital", recipientId: null, reason: `Hospital ${hospitalId} is inactive or does not exist.` });
  }

  if (recipientErrors.length) {
    const error = new Error(`Unable to resolve all required appointment notification recipients for hospital ${hospitalId}.`);
    error.name = "AppointmentRecipientResolutionError";
    error.recipientErrors = recipientErrors;
    throw error;
  }

  const adminRecipient = adminResult.value;
  const doctor = doctorResult.value;
  const hospital = hospitalResult.value;
  if (doctor.hospitalId !== hospital.hospitalId) {
    const error = new Error(`Selected Doctor ${doctorId} does not belong to the confirmed hospital ${hospitalId}.`);
    error.name = "AppointmentRecipientResolutionError";
    error.recipientErrors = [{ role: "doctor", recipientId: doctorId, reason: error.message }];
    throw error;
  }

  return [
    adminRecipient,
    { recipientId: doctor.doctorId, recipientRole: "doctor", hospitalId: doctor.hospitalId },
  ];
}


/**
 * Resolve the owning Admin and the activated staff selected by a published
 * announcement. All identities and hospital relationships come from MongoDB;
 * client-provided recipient identifiers are never accepted here.
 */
export async function resolveAnnouncementRecipients({ hospitalId, audiences } = {}) {
  if (typeof hospitalId !== "string" || !hospitalId.trim()) {
    throw new Error("A valid hospitalId is required to resolve announcement recipients.");
  }
  if (!Array.isArray(audiences) || audiences.length === 0) {
    throw new Error("A published announcement must contain at least one audience.");
  }

  const normalizedAudiences = [...new Set(audiences)];
  const invalidAudiences = normalizedAudiences.filter(value => !ANNOUNCEMENT_AUDIENCES.includes(value));
  if (invalidAudiences.length) {
    throw new Error(`Unsupported announcement audience value(s): ${invalidAudiences.join(", ")}.`);
  }
  if (normalizedAudiences.includes("Help Desk")) {
    throw new Error("Help Desk announcement delivery is unavailable until a verified Help Desk recipient source exists.");
  }

  // This helper validates the active Hospital and its approved owning Admin.
  // Using its verified hospital ID keeps every subsequent query in that scope.
  const adminRecipient = await resolveHospitalAdminRecipient(hospitalId);
  const verifiedHospitalId = adminRecipient.hospitalId;
  const wantsAllStaff = normalizedAudiences.includes("All Staff");
  const includeDoctors = wantsAllStaff || normalizedAudiences.includes("Doctors");
  const includeNurses = wantsAllStaff || normalizedAudiences.includes("Nurses");

  const [doctors, nurses] = await Promise.all([
    includeDoctors
      ? Doctor.find({ hospitalId: verifiedHospitalId, isPasswordSet: true })
          .select("doctorId hospitalId").lean()
      : Promise.resolve([]),
    includeNurses
      ? Nurse.find({ hospitalId: verifiedHospitalId, isPasswordSet: true })
          .select("nurseId hospitalId").lean()
      : Promise.resolve([]),
  ]);

  const recipients = [adminRecipient];
  const seen = new Set([`admin:${adminRecipient.recipientId}`]);
  const append = (records, idField, role) => {
    for (const record of records) {
      const recipientId = record?.[idField];
      // Ignore malformed legacy rows rather than generating an invalid record.
      if (typeof recipientId !== "string" || !recipientId.trim()) continue;
      // The database query is hospital-scoped; retain a defensive equality check.
      if (record.hospitalId !== verifiedHospitalId) continue;
      const key = `${role}:${recipientId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recipients.push({ recipientId, recipientRole: role, hospitalId: verifiedHospitalId });
    }
  };

  append(doctors, "doctorId", "doctor");
  append(nurses, "nurseId", "nurse");
  return recipients;
}
