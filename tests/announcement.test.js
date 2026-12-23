import test from "node:test";
import assert from "node:assert/strict";
import { validateBody, validateScheduleAt, validateAnnouncementId, validateListQuery } from "../src/validators/announcementValidator.js";

test("announcement create contract applies priority default", () => {
  const result = validateBody({ title: "  Notice  ", message: "  Updated hours  ", audiences: ["Doctors"] });
  assert.equal(result.title, "Notice");
  assert.equal(result.message, "Updated hours");
  assert.equal(result.priority, "Medium");
});

test("announcement create contract rejects client-owned identity and hospital fields", () => {
  assert.throws(() => validateBody({ title: "Notice", message: "Message", priority: "High", audiences: ["Nurses"], hospitalId: "H9999" }));
});

test("announcement priorities and audiences are validated", () => {
  assert.throws(() => validateBody({ title: "Notice", message: "Message", priority: "Urgent", audiences: ["Patients"] }));
});

test("schedule date accepts a future instant and rejects invalid or past values", () => {
  const now = new Date("2026-12-10T00:00:00.000Z");
  assert.equal(validateScheduleAt("2026-12-11T00:00:00.000Z", now).toISOString(), "2026-12-11T00:00:00.000Z");
  assert.throws(() => validateScheduleAt("not-a-date", now));
  assert.throws(() => validateScheduleAt("2026-12-09T00:00:00.000Z", now));
});

test("announcement IDs require the generated identifier format", () => {
  assert.equal(validateAnnouncementId("AN000123"), "AN000123");
  assert.throws(() => validateAnnouncementId("AN123"));
});

test("list query defaults pagination and rejects invalid ranges", () => {
  assert.equal(validateListQuery({}).page, 1);
  assert.throws(() => validateListQuery({ page: "0" }));
  assert.throws(() => validateListQuery({ startDate: "2026-12-20", endDate: "2026-12-01" }));
});
