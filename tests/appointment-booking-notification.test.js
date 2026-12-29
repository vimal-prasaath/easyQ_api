import test from "node:test";
import assert from "node:assert/strict";
import Appointment from "../src/model/appointment.js";
import User from "../src/model/userProfile.js";
import Notification from "../src/model/notification.js";
import NotificationOutbox from "../src/model/notificationOutbox.js";
import {
  createAppointmentBookingNotifications,
  enqueueAppointmentBookedEvent,
  processNotificationOutbox,
} from "../src/services/notificationEventService.js";
import { isAppointmentBookingConfirmed } from "../src/util/appointmentBookingNotification.js";

const query = value => ({
  select() { return this; },
  lean: async () => value,
});

const persistedAppointment = {
  appointmentId: "AP12345",
  patientId: "P0001",
  doctorId: "D0002",
  hospitalId: "H0001",
  doctorName: "Dr. Arjun",
  hospitalName: "Salem Medical Centre",
  appointmentDate: new Date("2026-12-30T00:00:00.000Z"),
  appointmentTime: "10:30",
  tokenDisplay: "S1T002",
  paymentStatus: "Success",
  status: "completed",
  notificationEventPending: true,
};

const recipients = [
  { recipientId: "A0001", recipientRole: "admin", hospitalId: "H0001" },
  { recipientId: "D0002", recipientRole: "doctor", hospitalId: "H0001" },
];

const event = {
  _id: "OUTBOX1",
  eventKey: "appointment.booked:AP12345",
  eventType: "appointment.booked",
  sourceType: "Appointment",
  sourceId: "AP12345",
  hospitalId: "H0001",
  payload: { appointmentId: "AP12345", doctorId: "UNTRUSTED_CLIENT_DOCTOR" },
  attempts: 1,
};

function mockPersistedAppointment(t, appointment = persistedAppointment) {
  t.mock.method(Appointment, "findOne", () => query(appointment));
}

function mockNotificationStorage(t, { failDoctorOnce = false } = {}) {
  const documents = new Map();
  const created = [];
  let shouldFailDoctor = failDoctorOnce;

  t.mock.method(Notification, "findOne", filter => query(documents.get(filter.dedupeKey) || null));
  t.mock.method(Notification, "create", async document => {
    if (document.recipientRole === "doctor" && shouldFailDoctor) {
      shouldFailDoctor = false;
      throw new Error("temporary notification write failure");
    }
    const stored = { ...document, notificationId: `NTF${String(created.length + 1).padStart(6, "0")}` };
    documents.set(document.dedupeKey, stored);
    created.push(stored);
    return stored;
  });
  return { documents, created };
}

test("payment confirmation accepts existing Success/Paid variants and rejects provisional values", () => {
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "Success", status: "completed" }), true);
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "success", status: "Completed" }), true);
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "Paid", status: "completed" }), true);
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "Pending", status: "completed" }), false);
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "Failed", status: "completed" }), false);
  assert.equal(isAppointmentBookingConfirmed({ paymentStatus: "Paid", status: "Scheduled" }), false);
  assert.equal(isAppointmentBookingConfirmed(undefined), false);
});

test("booking creates one persistent Admin and one selected Doctor notification", async t => {
  mockPersistedAppointment(t);
  t.mock.method(User, "findOne", () => query({ name: "Rahul Kumar" }));
  const storage = mockNotificationStorage(t);

  const result = await createAppointmentBookingNotifications(event, {
    recipientResolver: async args => {
      assert.deepEqual(args, { hospitalId: "H0001", doctorId: "D0002" });
      return recipients;
    },
  });

  assert.deepEqual(result, { appointmentId: "AP12345", recipientCount: 2, created: 2, existing: 0 });
  assert.equal(storage.created.length, 2);
  const admin = storage.created.find(item => item.recipientRole === "admin");
  const doctor = storage.created.find(item => item.recipientRole === "doctor");

  assert.equal(admin.recipientId, "A0001");
  assert.equal(doctor.recipientId, "D0002");
  for (const item of storage.created) {
    assert.equal(item.hospitalId, "H0001");
    assert.equal(item.title, "New appointment booked");
    assert.equal(item.category, "Appointment");
    assert.equal(item.eventType, "appointment.booked");
    assert.equal(item.priority, "High");
    assert.equal(item.sourceType, "Appointment");
    assert.equal(item.sourceId, "AP12345");
    assert.equal(item.action.resource, "appointment");
    assert.equal(item.action.resourceId, "AP12345");
    assert.equal(item.isRead, false);
    assert.equal(item.readAt, null);
    assert.ok(item.expiresAt instanceof Date);
    assert.ok(item.expiresAt > new Date());
    assert.ok(item.dedupeKey.includes(item.recipientRole));
    assert.equal(item.metadata.appointmentId, "AP12345");
    assert.equal(item.metadata.patientName, "Rahul Kumar");
    assert.equal(item.metadata.tokenDisplay, "S1T002");
  }
  assert.equal(admin.metadata.patientId, undefined);
  assert.equal(doctor.metadata.patientId, "P0001");
  assert.match(admin.message, /Dr\. Arjun/);
  assert.match(doctor.message, /with you/);
});

test("provisional payment does not create appointment notifications", async t => {
  mockPersistedAppointment(t, { ...persistedAppointment, paymentStatus: "Pending" });
  let resolverCalls = 0;
  await assert.rejects(
    createAppointmentBookingNotifications(event, { recipientResolver: async () => { resolverCalls += 1; return recipients; } }),
    error => error.code === "APPOINTMENT_NOT_CONFIRMED",
  );
  assert.equal(resolverCalls, 0);
});

test("partial recipient write failure is retryable without duplicating the successful Admin record", async t => {
  mockPersistedAppointment(t);
  t.mock.method(User, "findOne", () => query({ name: "Rahul Kumar" }));
  const storage = mockNotificationStorage(t, { failDoctorOnce: true });

  await assert.rejects(
    createAppointmentBookingNotifications(event, { recipientResolver: async () => recipients }),
    error => error.name === "AppointmentNotificationDeliveryError"
      && error.failedRecipients.length === 1
      && error.failedRecipients[0].recipientRole === "doctor",
  );
  assert.equal(storage.documents.size, 1);
  assert.ok(storage.documents.has("appointment.booked:AP12345:admin:A0001"));

  const retry = await createAppointmentBookingNotifications(event, { recipientResolver: async () => recipients });
  assert.deepEqual(retry, { appointmentId: "AP12345", recipientCount: 2, created: 1, existing: 1 });
  assert.equal(storage.documents.size, 2);
  assert.equal(storage.created.filter(item => item.recipientRole === "admin").length, 1);
});

test("enqueue uses the persisted appointment values and refuses pending payment", async t => {
  let outboxInsert;
  let appointmentRecord = { ...persistedAppointment, doctorId: "D0002", notificationEventPending: true };
  t.mock.method(Appointment, "findOne", () => query(appointmentRecord));
  t.mock.method(NotificationOutbox, "findOneAndUpdate", async (filter, update) => {
    outboxInsert = { filter, update };
    return { ...event, status: "Pending" };
  });
  t.mock.method(NotificationOutbox, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(Appointment, "updateOne", async () => ({ modifiedCount: 1 }));

  await enqueueAppointmentBookedEvent({ appointmentId: "AP12345", hospitalId: "H0001", doctorId: "D9999" });
  assert.equal(outboxInsert.filter.eventKey, "appointment.booked:AP12345");
  assert.equal(outboxInsert.update.$setOnInsert.payload.doctorId, "D0002");

  appointmentRecord = { ...appointmentRecord, paymentStatus: "Pending", status: "Scheduled" };
  await assert.rejects(
    enqueueAppointmentBookedEvent({ appointmentId: "AP12345", hospitalId: "H0001" }),
    error => error.code === "APPOINTMENT_NOT_CONFIRMED",
  );
});

test("outbox retries a partial appointment delivery without recreating the Admin notification", async t => {
  mockPersistedAppointment(t);
  t.mock.method(User, "findOne", () => query({ name: "Rahul Kumar" }));
  const storage = mockNotificationStorage(t, { failDoctorOnce: true });

  let updateAttempts = 0;
  t.mock.method(NotificationOutbox, "updateMany", async () => ({ modifiedCount: 0 }));
  t.mock.method(NotificationOutbox, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => [{ _id: "OUTBOX1" }],
  }));
  t.mock.method(NotificationOutbox, "findOneAndUpdate", async () => ({ ...event, status: "Processing", attempts: 1 }));
  t.mock.method(NotificationOutbox, "updateOne", async (filter, update) => {
    updateAttempts += 1;
    return { modifiedCount: 1, filter, update };
  });

  // Use the default resolver by replacing its underlying trusted model reads.
  const Hospital = (await import("../src/model/hospital.js")).default;
  const AdminProfile = (await import("../src/model/adminProfile.js")).default;
  const Doctor = (await import("../src/model/doctor.js")).default;
  t.mock.method(Hospital, "findOne", () => query({ hospitalId: "H0001", adminId: "A0001", isActive: true }));
  t.mock.method(AdminProfile, "findOne", () => query({ adminId: "A0001", hospitalId: "H0001" }));
  t.mock.method(Doctor, "findOne", () => query({ doctorId: "D0002", hospitalId: "H0001", isPasswordSet: true }));

  const first = await processNotificationOutbox({ batchSize: 1 });
  assert.equal(first.failed, 1);
  assert.equal(first.processed, 0);
  assert.equal(storage.documents.size, 1);

  const second = await processNotificationOutbox({ batchSize: 1 });
  assert.equal(second.failed, 0);
  assert.equal(second.processed, 1);
  assert.equal(storage.documents.size, 2);
  assert.equal(storage.created.filter(item => item.recipientRole === "admin").length, 1);
  assert.equal(updateAttempts, 2);
});

test("immediate outbox processing can be scoped to one confirmed appointment event", async t => {
  let candidateFilter;
  t.mock.method(NotificationOutbox, "updateMany", async () => ({ modifiedCount: 0 }));
  t.mock.method(NotificationOutbox, "find", filter => {
    candidateFilter = filter;
    return {
      sort() { return this; },
      limit() { return this; },
      select() { return this; },
      lean: async () => [],
    };
  });

  const result = await processNotificationOutbox({ batchSize: 1, eventKey: "appointment.booked:AP12345" });
  assert.equal(candidateFilter.eventKey, "appointment.booked:AP12345");
  assert.equal(result.scanned, 0);
  assert.equal(result.processed, 0);
});
