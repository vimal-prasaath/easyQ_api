# Admin In-App Notification Center API

## Scope and behavior

The Notification Center stores in-app notifications in MongoDB for the authenticated recipient. All six notification endpoints support Admin, Doctor, and Nurse access tokens. Version 1 activates two trusted event producers: `announcement.published` (delivered to the active owning Admin) and `appointment.booked` (delivered to the active owning Admin and the booked Doctor). The Nurse role is supported by the notification data model and API authorization; this version does not yet create Nurse-targeted events.

The current `Hospital` schema contains one owning `adminId`. Announcement notifications therefore target that active, approved owning Admin only. Appointment-booking notifications target the active owning Admin and the booked Doctor. The API never accepts a recipient ID or hospital ID from the client. Nurse-targeted event delivery, FCM, push, email, SMS, and WebSockets are not activated by this module.

Notifications expire after 15 days by default. Override this with `IN_APP_NOTIFICATION_RETENTION_DAYS` (minimum 1 day). A MongoDB TTL index removes expired documents asynchronously; API queries also exclude expired records immediately.

## Authentication

Every endpoint requires an access JWT for an Admin, Doctor, or Nurse:

```http
Authorization: Bearer <admin-doctor-or-nurse-access-token>
```

Refresh tokens and mismatched role/token types are rejected. Admins must be active, approved, and linked to an active owned hospital. Doctors and Nurses must have activated profiles assigned to an active hospital. Every query is restricted to the authenticated recipient ID, role, and hospital.

## Endpoints

Base path: `/api/notifications`

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/notifications` | List notifications with pagination and filters |
| GET | `/api/notifications/unread-count` | Get unread count for the signed-in Admin, Doctor, or Nurse |
| GET | `/api/notifications/:notificationId` | Get one notification belonging to the signed-in recipient |
| PATCH | `/api/notifications/:notificationId/read` | Mark one notification belonging to the signed-in recipient as read |
| PATCH | `/api/notifications/read-all` | Mark all current notifications for the signed-in recipient as read |
| DELETE | `/api/notifications/:notificationId` | Delete one notification belonging to the signed-in recipient |

### List notifications

```http
GET /api/notifications?page=1&limit=20&category=Announcement&isRead=false&priority=High&startDate=2026-12-01&endDate=2026-12-16
```

Supported query parameters:

- `page`: integer, minimum 1; default 1.
- `limit`: integer 1–100; default 20.
- `category`: `Announcement`, `Appointment`, `Doctor`, `Nurse`, `Patient`, `Hospital`, or `System`. `Announcement` and `Appointment` are produced by the current event handlers.
- `priority`: `High`, `Medium`, or `Low`.
- `isRead`: `true` or `false`.
- `startDate`, `endDate`: ISO date values. The end date is inclusive for the selected calendar day.

Example success response:

```json
{
  "success": true,
  "message": "Notifications retrieved.",
  "data": {
    "items": [
      {
        "notificationId": "NTF000001",
        "title": "Clinic timing update",
        "message": "The clinic will open at 9 AM from Monday.",
        "category": "Announcement",
        "eventType": "announcement.published",
        "priority": "Medium",
        "sourceType": "Announcement",
        "sourceId": "AN000001",
        "action": {
          "type": "navigate",
          "resource": "announcement",
          "resourceId": "AN000001"
        },
        "isRead": false,
        "readAt": null,
        "createdAt": "2026-12-16T12:00:00.000Z",
        "expiresAt": "2026-12-31T12:00:00.000Z"
      }
    ],
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  },
  "timestamp": "2026-12-16T12:00:00.000Z"
}
```

### Unread count

```http
GET /api/notifications/unread-count
```

Returns `{ "data": { "count": 3 } }` for the authenticated Admin, Doctor, or Nurse's unread, non-expired notifications.

### Get a notification

```http
GET /api/notifications/NTF000001
```

A notification belonging to another recipient or hospital is treated as not found.

### Mark one as read

```http
PATCH /api/notifications/NTF000001/read
```

The backend sets `isRead` to `true` and records `readAt`.

### Mark all as read

```http
PATCH /api/notifications/read-all
```

Returns the number of records modified for the authenticated Admin only.

### Delete one

```http
DELETE /api/notifications/NTF000001
```

Deletion is scoped to the authenticated recipient, role, and hospital.

## Announcement event flow

1. Admin publishes a Draft or Scheduled announcement using the existing announcement API, or the existing scheduled publisher publishes a due announcement.
2. After the status transition succeeds, the backend sets an internal retry marker and upserts an outbox event with key `announcement.published:<announcementId>`.
3. The outbox processor resolves the owning Admin using `Hospital.adminId` and validates the corresponding `AdminProfile` is active and Approved.
4. The processor creates one notification per resolved Admin, with a unique deduplication key. Reprocessing the same event does not create another notification.
5. The existing Firebase `announcementPublisher` schedule retries any published announcement whose outbox event could not be created, then processes pending outbox events every minute. Immediate publishes also attempt processing during the publish request.

A notification delivery failure does not reverse an already completed announcement publication. The outbox retries with exponential backoff (up to eight attempts); a terminal failure is retained in the outbox for diagnosis.

## Frontend integration notes

- Use `GET /api/notifications` to populate Notification Center.
- Use `GET /api/notifications/unread-count` for the header bell badge.
- Use `PATCH /:notificationId/read` when a notification is opened or explicitly marked read.
- Use `PATCH /read-all` for the Mark all as read action.
- Use `DELETE /:notificationId` for a delete action.
- Polling can be implemented in the frontend (for example, every 30 seconds while active). The backend module does not introduce WebSockets or push delivery.

## Data and indexes

`notifications` stores one document per recipient. It has indexes for recipient/hospital timeline queries, unread timeline queries, unique `dedupeKey`, and TTL expiry. `notificationoutboxes` stores event delivery state and a unique `eventKey` to make publication event creation idempotent.

The existing `notificationHistory`, `notificationDispatch`, `fcmToken`, and `notificationOrchestrator` infrastructure remains separate and unchanged.


## Appointment booking notifications (Admin + booked Doctor)

When a patient successfully books an appointment, the backend creates one durable `appointment.booked` outbox event. The event resolves recipients from trusted database relationships and creates exactly two in-app notifications: the active owning Admin of the selected hospital and the activated Doctor whose `doctorId` and `hospitalId` match the appointment. Client-supplied recipient IDs are never used.

The notifications use category `Appointment`, event type `appointment.booked`, priority `High`, and navigate to the appointment using `sourceId`/`action.resourceId`. Metadata includes appointment, patient, doctor, hospital, date/time, and token display fields. Admin, Doctor, and Nurse access tokens can call the same notification list, unread-count, detail, mark-read, read-all, and delete endpoints. Current appointment-booking events create records only for the Admin and booked Doctor; Nurse-targeted event delivery is not enabled yet. All database reads and writes are scoped to the authenticated recipient ID, role, and hospital.

### Reliability and load handling

- The appointment is saved with `notificationEventPending=true`; the marker is cleared only after its unique outbox event is persisted. If enqueueing fails, the existing one-minute Firebase scheduler retries the appointment scan.
- Outbox event key: `appointment.booked:<appointmentId>`. Notification dedupe keys include event, recipient role, and recipient ID, so retries and overlapping workers do not create duplicates.
- Workers atomically claim jobs, recover stale locks, retry transient failures with exponential backoff, and stop after the configured maximum attempts.
- `NOTIFICATION_WORKER_CONCURRENCY` controls bounded worker concurrency (default 10, maximum 25). Batch sizes are capped to prevent unbounded memory/DB work.
- Notification creation is asynchronous and does not make a successfully saved appointment fail. With the existing one-minute schedule, delivery is eventual (normally on the next scheduler tick), not a synchronous push guarantee.
- This is in-app persistence only; FCM/push delivery is unchanged and remains a separate concern.

### Event flow

`Appointment.create()` -> durable pending marker -> `NotificationOutbox` -> scheduled worker -> trusted Admin + booked Doctor resolution -> idempotent per-recipient notification writes -> mark outbox event processed.


### Existing notification ID repair

Appointment notification upserts allocate `notificationId` explicitly because Mongoose document `save` hooks do not run for `updateOne` upserts. Older records created by the prior upsert path may be missing this API identifier. After deploying the fix, run `npm run notifications:backfill-ids` once to assign IDs to those existing records. The command is safe to rerun and does not replace IDs already present.
