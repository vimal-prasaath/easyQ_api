import test from "node:test";
import assert from "node:assert/strict";
import { adminHospitalReferenceMatches } from "../src/util/adminHospitalAssignment.js";

test("Admin hospital assignment accepts the public hospitalId", () => {
  assert.equal(adminHospitalReferenceMatches("H0001", { _id: "507f1f77bcf86cd799439011", hospitalId: "H0001" }), true);
});

test("Admin hospital assignment accepts the legacy MongoDB _id reference", () => {
  assert.equal(adminHospitalReferenceMatches("507f1f77bcf86cd799439011", { _id: "507f1f77bcf86cd799439011", hospitalId: "H0001" }), true);
});

test("Admin hospital assignment rejects a reference to another hospital", () => {
  assert.equal(adminHospitalReferenceMatches("H0002", { _id: "507f1f77bcf86cd799439011", hospitalId: "H0001" }), false);
});

test("Admin hospital assignment rejects missing references", () => {
  assert.equal(adminHospitalReferenceMatches(null, { _id: "507f1f77bcf86cd799439011", hospitalId: "H0001" }), false);
  assert.equal(adminHospitalReferenceMatches("H0001", null), false);
});
