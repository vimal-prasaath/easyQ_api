// Keep one Firebase Admin SDK instance and one credential-loading path across
// the application. This avoids importing a bundled private service-account key.
import admin from "./firebaseAdmin.js";

export default admin;
