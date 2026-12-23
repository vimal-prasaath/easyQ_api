import "./server.js";
import { api } from "./server.js";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { handleAnnouncementSchedule } from "./services/announcementScheduler.js";

export const api2 = api;
export const api3 = api;

// Requires the Cloud Scheduler API and Firebase/Google Cloud billing for deployment.
export const announcementPublisher = onSchedule({
  schedule: "every 1 minutes",
  timeZone: "Etc/UTC",
  timeoutSeconds: 120,
  memory: "256MiB",
  maxInstances: 1,
}, handleAnnouncementSchedule);
