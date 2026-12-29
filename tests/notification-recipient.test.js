import test from "node:test";
import assert from "node:assert/strict";
import Hospital from "../src/model/hospital.js";
import AdminProfile from "../src/model/adminProfile.js";
import Doctor from "../src/model/doctor.js";
import Nurse from "../src/model/nurse.js";
import { resolveAnnouncementRecipients } from "../src/services/notificationRecipientService.js";

const query = value => ({
  select() { return this; },
  lean: async () => value,
});

function installBaseMocks(t, { hospital = { hospitalId: "H0001", adminId: "A0001", isActive: true }, admin = { adminId: "A0001", hospitalId: "H0001" } } = {}) {
  t.mock.method(Hospital, "findOne", () => query(hospital));
  t.mock.method(AdminProfile, "findOne", () => query(admin));
}

const adminRecipient = { recipientId: "A0001", recipientRole: "admin", hospitalId: "H0001" };

test("Doctors audience includes the owning Admin and activated Doctors only", async t => {
  installBaseMocks(t);
  let doctorFilter;
  let nurseCalls = 0;
  t.mock.method(Doctor, "find", filter => {
    doctorFilter = filter;
    return query([
      { doctorId: "D0001", hospitalId: "H0001", status: "Unavailable" },
      { doctorId: "D0002", hospitalId: "H9999" }, // Defensive cross-hospital fixture.
      { doctorId: "D0001", hospitalId: "H0001" }, // Duplicate identity.
    ]);
  });
  t.mock.method(Nurse, "find", () => { nurseCalls += 1; return query([]); });

  const recipients = await resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Doctors"] });
  assert.deepEqual(recipients, [adminRecipient, { recipientId: "D0001", recipientRole: "doctor", hospitalId: "H0001" }]);
  assert.deepEqual(doctorFilter, { hospitalId: "H0001", isPasswordSet: true });
  assert.equal(nurseCalls, 0);
});

test("Nurses audience includes the owning Admin and activated Nurses only", async t => {
  installBaseMocks(t);
  let nurseFilter;
  let doctorCalls = 0;
  t.mock.method(Doctor, "find", () => { doctorCalls += 1; return query([]); });
  t.mock.method(Nurse, "find", filter => {
    nurseFilter = filter;
    return query([{ nurseId: "N0001", hospitalId: "H0001", status: "Off Duty" }]);
  });

  const recipients = await resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Nurses"] });
  assert.deepEqual(recipients, [adminRecipient, { recipientId: "N0001", recipientRole: "nurse", hospitalId: "H0001" }]);
  assert.deepEqual(nurseFilter, { hospitalId: "H0001", isPasswordSet: true });
  assert.equal(doctorCalls, 0);
});

test("All Staff resolves both roles and deduplicates staff identities", async t => {
  installBaseMocks(t);
  t.mock.method(Doctor, "find", () => query([
    { doctorId: "D0001", hospitalId: "H0001" },
    { doctorId: "D0001", hospitalId: "H0001" },
  ]));
  t.mock.method(Nurse, "find", () => query([
    { nurseId: "N0001", hospitalId: "H0001" },
    { nurseId: "N0001", hospitalId: "H0001" },
  ]));

  const recipients = await resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["All Staff", "Doctors", "Nurses"] });
  assert.deepEqual(recipients, [
    adminRecipient,
    { recipientId: "D0001", recipientRole: "doctor", hospitalId: "H0001" },
    { recipientId: "N0001", recipientRole: "nurse", hospitalId: "H0001" },
  ]);
});

test("Doctors + Nurses resolves both explicitly selected groups", async t => {
  installBaseMocks(t);
  t.mock.method(Doctor, "find", () => query([{ doctorId: "D0001", hospitalId: "H0001" }]));
  t.mock.method(Nurse, "find", () => query([{ nurseId: "N0001", hospitalId: "H0001" }]));
  const recipients = await resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Doctors", "Nurses"] });
  assert.deepEqual(recipients.map(recipient => recipient.recipientRole), ["admin", "doctor", "nurse"]);
});

test("an inactive or missing hospital is rejected before staff lookup", async t => {
  installBaseMocks(t, { hospital: null });
  let doctorCalls = 0;
  t.mock.method(Doctor, "find", () => { doctorCalls += 1; return query([]); });
  t.mock.method(Nurse, "find", () => query([]));
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Doctors"] }), /No active owning Admin/);
  assert.equal(doctorCalls, 0);
});

test("unapproved or incorrectly linked owning Admin is rejected", async t => {
  installBaseMocks(t, { admin: { adminId: "A0001", hospitalId: "H9999" } });
  t.mock.method(Doctor, "find", () => query([]));
  t.mock.method(Nurse, "find", () => query([]));
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Doctors"] }), /not active and approved/);
});

test("empty eligible staff membership preserves the owning Admin notification", async t => {
  installBaseMocks(t);
  t.mock.method(Doctor, "find", () => query([]));
  t.mock.method(Nurse, "find", () => query([]));
  const recipients = await resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["All Staff"] });
  assert.deepEqual(recipients, [adminRecipient]);
});

test("Help Desk and malformed audience values are rejected", async t => {
  installBaseMocks(t);
  t.mock.method(Doctor, "find", () => query([]));
  t.mock.method(Nurse, "find", () => query([]));
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Help Desk"] }), /Help Desk/);
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Patients"] }), /Unsupported announcement audience/);
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: [] }), /at least one audience/);
});

test("database lookup failures remain errors instead of becoming empty recipients", async t => {
  t.mock.method(Hospital, "findOne", () => ({ select() { return this; }, lean: async () => { throw new Error("database unavailable"); } }));
  await assert.rejects(resolveAnnouncementRecipients({ hospitalId: "H0001", audiences: ["Doctors"] }), /database unavailable/);
});

test("appointment recipients are exactly the owning Admin and selected activated Doctor", async t => {
  const hospital = { hospitalId: "H0001", adminId: "A0001", isActive: true };
  t.mock.method(Hospital, "findOne", () => query(hospital));
  t.mock.method(AdminProfile, "findOne", () => query({ adminId: "A0001", hospitalId: "H0001" }));
  let doctorFilter;
  t.mock.method(Doctor, "findOne", filter => {
    doctorFilter = filter;
    return query({ doctorId: "D0002", hospitalId: "H0001", name: "Dr. Arjun", status: "Unavailable" });
  });

  const { resolveAppointmentBookingRecipients } = await import("../src/services/notificationRecipientService.js");
  const recipients = await resolveAppointmentBookingRecipients({ hospitalId: "H0001", doctorId: "D0002" });
  assert.deepEqual(recipients, [
    { recipientId: "A0001", recipientRole: "admin", hospitalId: "H0001" },
    { recipientId: "D0002", recipientRole: "doctor", hospitalId: "H0001" },
  ]);
  assert.deepEqual(doctorFilter, { doctorId: "D0002", hospitalId: "H0001", isPasswordSet: true });
});

test("appointment recipient resolution reports both recipient relationship failures", async t => {
  t.mock.method(Hospital, "findOne", () => query(null));
  t.mock.method(AdminProfile, "findOne", () => query(null));
  t.mock.method(Doctor, "findOne", () => query(null));
  const { resolveAppointmentBookingRecipients } = await import("../src/services/notificationRecipientService.js");
  await assert.rejects(
    resolveAppointmentBookingRecipients({ hospitalId: "H0001", doctorId: "D9999" }),
    error => error.name === "AppointmentRecipientResolutionError"
      && error.recipientErrors.some(item => item.role === "admin")
      && error.recipientErrors.some(item => item.role === "doctor"),
  );
});
