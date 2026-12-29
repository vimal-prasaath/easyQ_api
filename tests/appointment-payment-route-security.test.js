import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("mounted appointment payment processing is protected by Admin authentication and approval", async () => {
  const [routes, verification, controller] = await Promise.all([
    read("src/config/protectedRouterConfig.js"),
    read("src/middleware/adminVerificationCheck.js"),
    read("src/controller/appointment.js"),
  ]);

  assert.match(
    routes,
    /path:\s*'\/appoitment\/process',[\s\S]*?handlers:\s*\[authenticateAdmin,\s*adminVerificationCheck,\s*processAppointment\]/,
  );
  assert.match(verification, /'\/appoitment\/process'/);
  assert.match(controller, /const authenticatedRole = req\.user\?\.data\?\.role/);
  assert.match(controller, /authenticatedRole !== 'admin'/);
  assert.match(controller, /const admin = req\.user\?\.data\?\.userId/);
});

test("payment confirmation service enforces the owning active approved Hospital Admin", async () => {
  const service = await read("src/services/appointmentService.js");
  assert.match(service, /Hospital\.findOne\(\{ hospitalId: appointment\.hospitalId \}\)/);
  assert.match(service, /AdminProfile\.findOne\(\{ adminId: changedByUserId \}\)/);
  assert.match(service, /hospital\.adminId !== changedByUserId/);
  assert.match(service, /adminProfile\.isActive !== true/);
  assert.match(service, /adminProfile\.verificationStatus !== 'Approved'/);
});
