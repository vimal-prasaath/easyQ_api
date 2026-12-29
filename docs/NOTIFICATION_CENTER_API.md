# Admin, Doctor and Nurse In-App Notification Center API

## Scope and delivery behavior

The Notification Center stores one MongoDB notification document per authenticated recipient. The existing routes support Admin, Doctor and Nurse access tokens. This update enables announcement notifications for the owning Admin and the selected, activated staff at the same hospital. The existing appointment-booking producer remains unchanged and continues to notify the owning Admin and the booked Doctor.

Announcement audience mapping:

| Published audience selection | Notification recipients |
|---|---|
| `All Staff` | Owning Admin + all activated Doctors + all activated Nurses |
| `Doctors` | Owning Admin + all activated Doctors |
| `Nurses` | Owning Admin + all activated Nurses |
| `Doctors` + `Nurses` | Owning Admin + all activated Doctors + all activated Nurses |
| `Help Desk` | Publishing/scheduling remains blocked until a verified Help Desk recipient source exists |

The owning Admin is retained for every supported audience selection. Staff are resolved from the database using the announcement's verified `hospitalId`, and `isPasswordSet: true`. Doctor clinical availability and Nurse duty/employment status are not used as account activation filters. No client-provided recipient IDs, email addresses or phone numbers are used. An empty selected staff group does not prevent the owning Admin notification from being created.

Notifications expire after `IN_APP_NOTIFICATION_RETENTION_DAYS` (15 days by default, minimum 1 day). The MongoDB TTL index removes expired documents asynchronously; API queries exclude expired records immediately.

## Authentication and authorization

Every endpoint requires a valid access JWT for an Admin, Doctor or Nurse:

```http
Authorization: Bearer <admin-doctor-or-nurse-access-token>
```

Refresh tokens and mismatched role/token types are rejected. Admins must be active, approved and linked to an active owned hospital. Doctors and Nurses must have activated profiles assigned to an active hospital. Every operation is scoped to the authenticated recipient ID, role and hospital. The API never accepts recipient identity from query parameters or request bodies.

The public notification response omits MongoDB `_id`, `__v`, `recipientId`, `recipientRole`, `hospitalId` and `dedupeKey`.

## Existing endpoints

Base path: `/api/notifications`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/notifications` | Retrieve notifications for the authenticated recipient |
| GET | `/api/notifications/unread-count` | Retrieve the authenticated recipient's unread count |
| GET | `/api/notifications/:notificationId` | Retrieve one recipient-owned notification |
| PATCH | `/api/notifications/:notificationId/read` | Mark one recipient-owned notification as read |
| PATCH | `/api/notifications/read-all` | Mark all current notifications as read for the authenticated recipient |
| DELETE | `/api/notifications/:notificationId` | Delete one recipient-owned notification |

### List and response envelope

```http
GET /api/notifications?page=1&limit=20&category=Announcement&isRead=false&priority=High
```

Supported filters: `page` (minimum 1), `limit` (1–100), `category`, `priority`, `isRead`, `startDate` and `endDate`.

The common response envelope remains:

```json
{
  "success": true,
  "message": "Notifications retrieved.",
  "data": {
    "items": [
      {
        "notificationId": "NTF000125",
        "title": "Schedule update",
        "message": "Please review the new schedule.",
        "category": "Announcement",
        "eventType": "announcement.published",
        "priority": "High",
        "sourceType": "Announcement",
        "sourceId": "AN000125",
        "action": {
          "type": "navigate",
          "resource": "announcement",
          "resourceId": "AN000125"
        },
        "isRead": false,
        "readAt": null,
        "metadata": {
          "audiences": ["Doctors", "Nurses"],
          "publishedAt": "2026-12-20T08:00:00.000Z"
        },
        "createdAt": "2026-12-20T08:00:01.000Z",
        "expiresAt": "2027-01-04T08:00:01.000Z"
      }
    ],
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  },
  "timestamp": "2026-12-20T08:00:01.000Z"
}
```

The exact IDs and timestamps above are illustrative. Internal recipient and dedupe fields are not returned by the API.

### Unread count, detail, read and delete

- `GET /api/notifications/unread-count` returns `{ "data": { "count": 3 } }` for the authenticated Admin, Doctor or Nurse.
- `GET /api/notifications/NTF000125` returns only a notification owned by the authenticated recipient; another user's record is treated as not found.
- `PATCH /api/notifications/NTF000125/read` sets `isRead: true` and records `readAt`.
- `PATCH /api/notifications/read-all` marks all current unread notifications for that authenticated recipient as read.
- `DELETE /api/notifications/NTF000125` deletes only the authenticated recipient's matching record.

## Announcement event flow

Both immediate publishing (`publishNow`) and scheduled publishing (`publishDueAnnouncements`) use the same durable event processor:

1. The announcement transitions atomically to `Published`, receives `publishedAt`, clears `scheduledAt` and sets `notificationEventPending: true`.
2. The backend upserts `announcement.published:<announcementId>` in `NotificationOutbox` with the persisted audience, title, message, priority and publication timestamp.
3. The processor validates the event and resolves the active Hospital and its active, approved owning Admin.
4. The selected Doctor and/or Nurse documents are queried by the verified `hospitalId` and `isPasswordSet: true`. Clinical/duty status is intentionally ignored.
5. One `Notification` document is created per resolved recipient. Each is unread, uses category `Announcement`, event type `announcement.published`, the persisted announcement ID as `sourceId`, and the existing navigation action.
6. The outbox event is marked `Processed` only when every recipient was created or already had the expected deduplicated notification.

The existing Admin dedupe key is preserved exactly as `<eventKey>:<adminId>`. Staff use `<eventKey>:<role>:<staffId>`, for example `announcement.published:AN000125:doctor:D0001`. The unique MongoDB `dedupeKey` index is the concurrency-safe duplicate guard. Normal retries check for an existing record before allocating a new `notificationId`; `Notification.create()` invokes the existing model save hook for new records.

## Outbox reliability

The existing outbox statuses, unique event key, atomic worker claim, stale-lock recovery, attempt counter, exponential retry, maximum eight attempts and bounded worker concurrency remain in place. Announcement recipient writes also use bounded concurrency (`ANNOUNCEMENT_NOTIFICATION_CONCURRENCY`, default 10, maximum 25).

If some recipient writes succeed and others fail, the event remains retryable. The next attempt skips the successful recipients using their unique dedupe keys and retries the missing writes. Duplicate-key error `11000` counts as success only when the expected `dedupeKey` document can be found; unrelated unique-key failures remain failures. Terminal failures are retained as `Failed` outbox records and logged with event key, announcement ID, hospital ID, attempt count and processing timestamp. Database query failures are not treated as empty staff lists.

A notification persistence failure does not roll back an already published announcement. The existing scheduler retries pending outbox work. `notificationEventPending` is cleared only after the outbox event has been persisted.

## Historical announcement notification repair

Outbox events already marked `Processed` are not automatically re-run by a code change. The backfill utility scans only currently `Published` announcements inside the configured retention window, validates the active owning Admin and audience, creates a missing event, refreshes its payload, and safely requeues `Processed`, terminal `Failed` or stale `Processing` events. It never deletes notification records. An active or unclassifiable processing lock is skipped.

Dry run (default; no database mutations):

```bash
npm run notifications:backfill-announcements
```

Optional batch size (maximum 500):

```bash
node src/scripts/backfill-announcement-notifications.js --batch-size=100
```

Apply only after reviewing the dry-run report and confirming the target non-production database:

```bash
npm run notifications:backfill-announcements -- --apply
```

The database helper selects `MONGODB_DB_NAME` (or `MONGO_DB_NAME`) and defaults to the legacy `easyQ_test` name. Verify `MONGO_URI` and `MONGODB_DB_NAME` before running. Never run the apply command against production without an approved maintenance window and explicit change approval. The script is idempotent; rollback is to pause the scheduler/worker and inspect the reported outbox events. Do not delete notification history as a rollback step.

## Scheduled publishing and deployment

`src/index.js` exports `announcementPublisher`, a Firebase Functions v2 scheduled function running every minute. It publishes due announcements, recovers published-announcement events whose durable marker remains set, and processes pending notification events. The function's presence in source code is not proof it is deployed or running.

Production API plus scheduler deployment command:

```bash
npm run deploy:production
```

This explicitly deploys `api2` and `announcementPublisher`. Existing `npm run deploy` (api2 only) and `npm run deploy:qa` (api3 only) are retained. Scheduler-only deployment:

```bash
npm run deploy:publisher
```

Before deployment, verify the Firebase project selected by `.firebaserc`/`firebase use`, production `MONGO_URI`, Cloud Scheduler API, billing and service-account permissions. After deployment, inspect Cloud Functions logs for a successful `announcementPublisher` invocation and the structured summary containing `notificationEvents`, `notifications`, and event processing counts. Also verify the corresponding MongoDB notification documents; a successful announcement HTTP response by itself does not prove delivery.

## Appointment booking notifications

A confirmed appointment booking creates one `appointment.booked:<appointmentId>` outbox event. The event processor reloads the persisted Appointment and resolves exactly two trusted recipients: the active, approved owning Hospital Admin and the activated Doctor selected on that Appointment. It never broadcasts appointment events to all Doctors in a hospital. Both notification documents are stored separately in the existing MongoDB `Notification` collection and use role-qualified dedupe keys:

- `appointment.booked:<appointmentId>:admin:<adminId>`
- `appointment.booked:<appointmentId>:doctor:<doctorId>`

Both records use category `Appointment`, event type `appointment.booked`, priority `High`, `sourceType: Appointment`, the appointment ID as `sourceId`, an appointment navigation action, unread state and the configured retention expiry. The selected Doctor's metadata includes the patient ID; the Admin notification does not expose that field. The persisted notification records survive logout and login until they expire or are explicitly deleted.

### Payment confirmation boundary and authorization

`POST /api/appoitment` creates the appointment. Appointment creation always saves `notificationEventPending: false`; a status supplied by the patient is not treated as proof of payment. The existing `POST /api/appoitment/process` operation is now protected by the existing Admin JWT middleware and the Admin verification check. It requires an Admin access token plus `x-user-id` matching the Admin ID in that token. The service then verifies that this Admin is the owner assigned to the appointment's hospital and that the Admin profile remains active and approved before applying the existing `paymentStatus: success` processing transition. Only after that persisted transition does it set the durable marker and enqueue the event. The validation-only `POST /api/appoitment/check` does not create an Appointment and never creates a notification. Patient FCM calls in the existing booking path are preserved and remain separate from MongoDB notification history.

**Payment-provider limitation:** this repository does not contain a verified payment-gateway webhook/signature-validation flow for this operation. The protected endpoint is an Admin-authorized payment confirmation operation, not proof that a third-party gateway independently confirmed payment. If a gateway is expected to confirm payments automatically, implement and verify that provider's signed server-to-server webhook before claiming gateway-verified payment. Do not expose this operation to anonymous callers.

The existing scheduled `announcementPublisher` recovers confirmed appointments whose `notificationEventPending` marker is still set, processes their outbox events and retries partial notification persistence. An event is marked `Processed` only after both required recipients have an expected notification record. Partial success is preserved; retry skips records already present and creates only missing recipients. A not-yet-confirmed legacy outbox event is deferred without consuming its retry budget. Terminal Failed appointment events can be reviewed with the dry-run recovery script before applying a requeue.

The follow-up booking flow remains a separate `Appointment.create()` pathway with its own patient FCM notifications. It currently creates follow-up appointments with `paymentStatus: Pending`; therefore it does not independently notify Admin/Doctor at creation. If that follow-up later passes through the existing payment-success processing endpoint, the same `appointment.booked` event flow applies. No separate follow-up Admin/Doctor notification event has been introduced without a confirmed product rule.

This notification module persists MongoDB-backed in-app notifications; it does not add Admin/Doctor FCM push, email, SMS, WhatsApp or WebSocket delivery. OS-level background/terminated-state staff push remains a separate future integration. Help Desk announcement notifications remain unsupported until a verified Help Desk membership source exists.
