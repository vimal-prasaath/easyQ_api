/**
 * Staff booking notifications are emitted only after the existing backend
 * payment-confirmation flow has completed the appointment. A client-supplied
 * paymentStatus alone is not proof of successful payment.
 */
const CONFIRMED_PAYMENT_STATUSES = new Set(["success", "paid"]);

export function isAppointmentBookingConfirmed(appointment) {
  const paymentStatus = String(appointment?.paymentStatus || "").trim().toLowerCase();
  const appointmentStatus = String(appointment?.status || "").trim().toLowerCase();
  return CONFIRMED_PAYMENT_STATUSES.has(paymentStatus) && appointmentStatus === "completed";
}
