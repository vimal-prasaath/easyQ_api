/**
 * Staff booking notifications are emitted as soon as the appointment is booked.
 * They do not depend on payment. A cancelled appointment never notifies staff.
 */
const CANCELLED_STATUSES = new Set(["cancelled", "canceled"]);

export function isAppointmentBookingConfirmed(appointment) {
  const appointmentStatus = String(appointment?.status || "").trim().toLowerCase();
  return Boolean(appointmentStatus) && !CANCELLED_STATUSES.has(appointmentStatus);
}
