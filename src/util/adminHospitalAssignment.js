import Hospital from "../model/hospital.js";

/**
 * Resolve an Admin's active hospital without confusing the public hospitalId
 * (for example H0001) with MongoDB's internal _id. Older onboarding code stored
 * hospital._id in AdminProfile.hospitalId, while newer records may store the
 * public hospitalId. Both representations are accepted only when the Hospital
 * record is owned by the authenticated Admin.
 */
export function adminHospitalReferenceMatches(adminHospitalId, hospital) {
  if (adminHospitalId === undefined || adminHospitalId === null || !hospital) return false;
  const reference = String(adminHospitalId);
  return reference === String(hospital.hospitalId) || reference === String(hospital._id);
}

export async function resolveActiveAdminHospital(admin) {
  if (!admin?.adminId || !admin?.hospitalId) return null;

  // Ownership is always checked against the Hospital.adminId field. Do not
  // resolve a hospital by an untrusted client-supplied identifier.
  const hospitals = await Hospital.find({ adminId: admin.adminId, isActive: true })
    .select("_id hospitalId adminId isActive");

  return hospitals.find((hospital) => adminHospitalReferenceMatches(admin.hospitalId, hospital)) || null;
}
