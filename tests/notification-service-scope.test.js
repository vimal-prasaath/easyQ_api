import test from "node:test";
import assert from "node:assert/strict";
import Notification from "../src/model/notification.js";
import {
  listNotifications,
  getNotification,
  markNotificationRead,
  deleteNotification,
} from "../src/services/notificationService.js";

const actor = { id: "D0001", role: "doctor", hospitalId: "H0001" };
const now = new Date("2026-12-29T08:00:00.000Z");

function listQuery(value) {
  return {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    lean: async () => value,
  };
}
function singleQuery(value) {
  return { lean: async () => value };
}

test("notification listing always scopes records to the authenticated recipient, role and hospital", async t => {
  let findFilter;
  let countFilter;
  t.mock.method(Notification, "find", filter => { findFilter = filter; return listQuery([]); });
  t.mock.method(Notification, "countDocuments", async filter => { countFilter = filter; return 0; });

  await listNotifications(actor, { page: 1, limit: 20 }, now);
  for (const filter of [findFilter, countFilter]) {
    assert.equal(filter.recipientId, "D0001");
    assert.equal(filter.recipientRole, "doctor");
    assert.equal(filter.hospitalId, "H0001");
    assert.deepEqual(filter.expiresAt, { $gt: now });
    assert.equal(Object.hasOwn(filter, "recipientIdFromRequest"), false);
  }
});

test("a Doctor cannot retrieve another recipient's notification by ID", async t => {
  let filter;
  t.mock.method(Notification, "findOne", query => { filter = query; return singleQuery(null); });
  await assert.rejects(getNotification(actor, "NTF000999", now), /Notification not found/);
  assert.equal(filter.notificationId, "NTF000999");
  assert.equal(filter.recipientId, actor.id);
  assert.equal(filter.recipientRole, actor.role);
  assert.equal(filter.hospitalId, actor.hospitalId);
});

test("mark-read uses recipient scope and only updates unread records", async t => {
  let updateFilter;
  let lookupFilter;
  t.mock.method(Notification, "findOneAndUpdate", (query, update) => {
    updateFilter = query;
    assert.equal(update.$set.isRead, true);
    assert.equal(update.$set.readAt, now);
    return singleQuery(null);
  });
  t.mock.method(Notification, "findOne", query => {
    lookupFilter = query;
    return singleQuery(null);
  });
  await assert.rejects(markNotificationRead(actor, "NTF000999", now), /Notification not found/);
  assert.equal(updateFilter.isRead, false);
  assert.equal(updateFilter.recipientId, actor.id);
  assert.equal(updateFilter.recipientRole, actor.role);
  assert.equal(updateFilter.hospitalId, actor.hospitalId);
  assert.equal(lookupFilter.recipientId, actor.id);
});

test("repeated mark-as-read returns the existing notification without changing readAt", async t => {
  const originalReadAt = new Date("2026-12-28T10:00:00.000Z");
  const existing = { notificationId: "NTF1000000", isRead: true, readAt: originalReadAt };
  let updateCalls = 0;
  t.mock.method(Notification, "findOneAndUpdate", () => {
    updateCalls += 1;
    return singleQuery(null);
  });
  t.mock.method(Notification, "findOne", query => {
    assert.equal(query.notificationId, existing.notificationId);
    return singleQuery(existing);
  });

  const result = await markNotificationRead(actor, existing.notificationId, now);
  assert.equal(updateCalls, 1);
  assert.equal(result.readAt, originalReadAt);
  assert.equal(result.isRead, true);
});

test("delete uses the authenticated recipient scope", async t => {
  let filter;
  t.mock.method(Notification, "deleteOne", async query => {
    filter = query;
    return { deletedCount: 0 };
  });
  await assert.rejects(deleteNotification(actor, "NTF000999", now), /Notification not found/);
  assert.equal(filter.recipientId, actor.id);
  assert.equal(filter.recipientRole, actor.role);
  assert.equal(filter.hospitalId, actor.hospitalId);
});
