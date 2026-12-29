import test from "node:test";
import assert from "node:assert/strict";
import { validateNotificationId, validateNotificationListQuery } from "../src/validators/notificationValidator.js";
import Notification from "../src/model/notification.js";

test("notification identifiers require the generated NTF format", () => {
  assert.equal(validateNotificationId("NTF000123"), "NTF000123");
  assert.equal(validateNotificationId("NTF1000000"), "NTF1000000");
  assert.equal(validateNotificationId("NTF123456789"), "NTF123456789");
  assert.throws(() => validateNotificationId("NTF123"));
  assert.throws(() => validateNotificationId("AN000123"));
});

test("notification listing defaults pagination and accepts supported filters", () => {
  const result = validateNotificationListQuery({ category: "Announcement", isRead: "false", limit: "25" });
  assert.equal(result.page, 1);
  assert.equal(result.limit, 25);
  assert.equal(result.isRead, false);
});

test("notification listing rejects unknown filters and invalid date ranges", () => {
  assert.throws(() => validateNotificationListQuery({ recipientId: "A0001" }));
  assert.throws(() => validateNotificationListQuery({ limit: "500" }));
  assert.throws(() => validateNotificationListQuery({ startDate: "2026-12-20", endDate: "2026-12-01" }));
});


test("appointment booking notification event type is supported by the outbox schema constants", async () => {
  const { NOTIFICATION_EVENT_TYPES } = await import("../src/constants/notificationTypes.js");
  assert.ok(NOTIFICATION_EVENT_TYPES.includes("appointment.booked"));
});


test("notification schema accepts Admin, Doctor, and Nurse recipients", () => {
  const roleValues = Notification.schema.path("recipientRole").enumValues;
  assert.deepEqual(roleValues, ["admin", "doctor", "nurse"]);
});

test("notification IDs are required and remain unique", () => {
  const idPath = Notification.schema.path("notificationId");
  assert.equal(idPath.isRequired, true);
  assert.equal(idPath.options.unique, true);
});
