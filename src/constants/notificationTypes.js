export const NOTIFICATION_CATEGORIES = [
  "Announcement",
  "Appointment",
  "Doctor",
  "Nurse",
  "Patient",
  "Hospital",
  "System",
];

export const NOTIFICATION_PRIORITIES = ["High", "Medium", "Low"];

// Only announcement.published is produced in v1. The remaining categories are
// reserved for future trusted backend event producers.
export const NOTIFICATION_EVENT_TYPES = [
  "announcement.published",
  "appointment.booked",
  "appointment.cancelled",
  "appointment.rescheduled",
  "appointment.reminder",
  "doctor.created",
  "doctor.updated",
  "nurse.created",
  "nurse.updated",
  "patient.activity",
  "hospital.updated",
  "system.alert",
];

export const NOTIFICATION_RETENTION_DAYS = Math.max(
  1,
  Number.parseInt(process.env.IN_APP_NOTIFICATION_RETENTION_DAYS || "15", 10) || 15,
);
