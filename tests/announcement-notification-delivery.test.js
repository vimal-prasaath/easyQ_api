import test from "node:test";
import assert from "node:assert/strict";
import Notification from "../src/model/notification.js";
import { createAnnouncementNotification } from "../src/services/notificationEventService.js";

const query = value => ({
  select() { return this; },
  lean: async () => value,
});

const event = {
  eventKey: "announcement.published:AN000125",
  eventType: "announcement.published",
  sourceType: "Announcement",
  sourceId: "AN000125",
  hospitalId: "H0001",
  payload: {
    announcementId: "AN000125",
    title: "Schedule update",
    message: "Please review the new schedule.",
    priority: "High",
    audiences: ["Doctors", "Nurses"],
    publishedAt: new Date("2026-12-20T08:00:00.000Z"),
  },
};

const recipients = [
  { recipientId: "A0001", recipientRole: "admin", hospitalId: "H0001" },
  { recipientId: "D0001", recipientRole: "doctor", hospitalId: "H0001" },
  { recipientId: "N0001", recipientRole: "nurse", hospitalId: "H0001" },
];

test("announcement creates one separate notification per recipient with compatible dedupe keys", async t => {
  const inserted = [];
  t.mock.method(Notification, "findOne", () => query(null));
  t.mock.method(Notification, "create", async document => { inserted.push(document); return document; });

  const result = await createAnnouncementNotification(event, {
    recipientResolver: async () => recipients,
  });

  assert.deepEqual(result, { announcementId: "AN000125", recipientCount: 3, created: 3, existing: 0 });
  assert.equal(inserted.length, 3);
  assert.deepEqual(inserted.map(item => item.dedupeKey).sort(), [
    "announcement.published:AN000125:A0001",
    "announcement.published:AN000125:doctor:D0001",
    "announcement.published:AN000125:nurse:N0001",
  ]);
  for (const item of inserted) {
    assert.equal(item.title, "Schedule update");
    assert.equal(item.message, "Please review the new schedule.");
    assert.equal(item.category, "Announcement");
    assert.equal(item.eventType, "announcement.published");
    assert.equal(item.priority, "High");
    assert.equal(item.sourceType, "Announcement");
    assert.equal(item.sourceId, "AN000125");
    assert.equal(item.action.resourceId, "AN000125");
    assert.equal(item.isRead, false);
    assert.equal(item.readAt, null);
    assert.deepEqual(item.metadata.audiences, ["Doctors", "Nurses"]);
    assert.equal(item.metadata.publishedAt.toISOString(), "2026-12-20T08:00:00.000Z");
    assert.ok(item.expiresAt instanceof Date);
    assert.ok(item.expiresAt > new Date());
    assert.equal(Object.hasOwn(item, "notificationId"), false); // The model save hook allocates it.
  }
});

test("existing recipient records are accepted without consuming a new notification ID", async t => {
  let creates = 0;
  t.mock.method(Notification, "findOne", () => query({ notificationId: "NTF000123" }));
  t.mock.method(Notification, "create", async () => { creates += 1; });

  const result = await createAnnouncementNotification(event, {
    recipientResolver: async () => recipients,
  });
  assert.deepEqual(result, { announcementId: "AN000125", recipientCount: 3, created: 0, existing: 3 });
  assert.equal(creates, 0);
});

test("partial failures remain retryable and successful recipient writes are not duplicated", async t => {
  const existing = new Map();
  const firstAttempted = [];
  let failDoctorOnce = true;
  t.mock.method(Notification, "findOne", filter => query(existing.get(filter.dedupeKey) || null));
  t.mock.method(Notification, "create", async document => {
    firstAttempted.push(document.recipientRole);
    if (document.recipientRole === "doctor" && failDoctorOnce) {
      failDoctorOnce = false;
      throw new Error("temporary write failure");
    }
    existing.set(document.dedupeKey, { notificationId: `NTF-${document.recipientRole}` });
    return document;
  });

  await assert.rejects(
    createAnnouncementNotification(event, { recipientResolver: async () => recipients }),
    error => error.name === "AnnouncementNotificationDeliveryError" && error.failedCount === 1,
  );
  assert.equal(existing.size, 2);

  const retryResult = await createAnnouncementNotification(event, {
    recipientResolver: async () => recipients,
  });
  assert.deepEqual(retryResult, { announcementId: "AN000125", recipientCount: 3, created: 1, existing: 2 });
  assert.deepEqual(firstAttempted.sort(), ["admin", "doctor", "nurse", "doctor"] .sort());
  assert.equal(existing.size, 3);
});

test("duplicate-key races succeed only when the expected dedupe record exists", async t => {
  let lookups = 0;
  t.mock.method(Notification, "findOne", () => {
    lookups += 1;
    return query(lookups === 1 ? null : { notificationId: "NTF000999" });
  });
  t.mock.method(Notification, "create", async () => {
    const error = new Error("duplicate key dedupeKey_1");
    error.code = 11000;
    error.keyPattern = { dedupeKey: 1 };
    throw error;
  });

  const result = await createAnnouncementNotification(event, {
    recipientResolver: async () => [recipients[0]],
  });
  assert.deepEqual(result, { announcementId: "AN000125", recipientCount: 1, created: 0, existing: 1 });
  assert.equal(lookups, 2);
});

test("invalid announcement event payload is rejected", async () => {
  await assert.rejects(createAnnouncementNotification({ ...event, payload: { audiences: [] } }), /no valid audience/);
  await assert.rejects(createAnnouncementNotification({ ...event, eventType: "appointment.booked" }), /Invalid outbox event type/);
});
