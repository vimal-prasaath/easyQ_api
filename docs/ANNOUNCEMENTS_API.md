# EasyQ Announcement API

Base URL: `/api/announcements`. All timestamps are ISO-8601 UTC values. The backend contract is defined here independently of the unavailable Web Admin source. Every successful response uses `{ success, message, data, timestamp }`; paginated endpoints return `data: { items, page, limit, total, totalPages }`.

## Authentication and access

Send `Authorization: Bearer <access-token>` on every endpoint. Admin management routes require a JWT whose database-backed role is exactly `admin`, an active `AdminProfile`, `verificationStatus: "Approved"`, and an active `Hospital` whose `adminId` and `hospitalId` match that profile. The backend derives all actor and hospital identifiers from database records; client-supplied identity fields are rejected or ignored.

The staff feed requires an authenticated `doctor` or `nurse` token, an existing account with `isPasswordSet: true`, a hospital assignment, and an active hospital. Existing Doctor/Nurse models do not have a separate `isActive` field; account activation is represented by `isPasswordSet` in their existing auth flow. Only records from the authenticated staff member's hospital can be returned. The staff feed does not include Admin accounts.

## Lifecycle and audience rules

- New announcements are always created as `Draft`.
- Only the creating Admin can edit, delete, schedule, or attach/remove files from that Draft.
- Immediate publishing accepts Draft or Scheduled announcements. Scheduled publishing is performed by the worker. Both paths are atomic status transitions.
- Only Published announcements can be archived. Archived records remain in MongoDB and are omitted from the staff feed.
- Admin listing/detail access is hospital-scoped. The staff feed returns only Published records targeted to `All Staff` or the member's verified role.
- Drafts may include `Help Desk`, but publishing or scheduling such a draft returns a validation error until a verified Help Desk membership source is added. No Help Desk recipient model or role is configured in the current repository.

## Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/` | Approved hospital Admin | Create Draft |
| GET | `/` | Approved hospital Admin | List/filter/paginate |
| GET | `/:announcementId` | Approved hospital Admin | Retrieve hospital announcement |
| PUT | `/:announcementId` | Creating Admin | Edit Draft |
| DELETE | `/:announcementId` | Creating Admin | Delete Draft and its stored objects |
| POST | `/:announcementId/publish` | Approved hospital Admin | Publish Draft/Scheduled immediately |
| POST | `/:announcementId/schedule` | Creating Admin | Schedule a future Draft |
| POST | `/:announcementId/archive` | Approved hospital Admin | Archive Published record |
| POST | `/:announcementId/attachments` | Creating Admin | Upload up to 5 Draft attachments |
| GET | `/:announcementId/attachments/:attachmentId/download` | Approved same-hospital Admin or eligible staff recipient | Create 5-minute signed download URL |
| DELETE | `/:announcementId/attachments/:attachmentId` | Creating Admin | Remove Draft attachment |
| GET | `/visible` | Doctor or Nurse | Paginated visible Published feed |

### Create Draft

`POST /` JSON body:

```json
{
  "title": "Clinic hours update",
  "message": "The outpatient desk will open at 9:30 AM on Monday.",
  "priority": "Medium",
  "audiences": ["Doctors", "Nurses"]
}
```

`priority` is `High`, `Medium`, or `Low` and defaults to `Medium`. `audiences` is a non-empty unique array containing one or more of `All Staff`, `Doctors`, `Nurses`, `Help Desk`. `title` is limited to 200 characters; `message` to 20,000. Identity, status, and hospital fields are server-controlled.

Example response:

```json
{
  "success": true,
  "message": "Draft announcement created.",
  "data": {
    "announcementId": "AN000001",
    "title": "Clinic hours update",
    "message": "The outpatient desk will open at 9:30 AM on Monday.",
    "priority": "Medium",
    "audiences": ["Doctors", "Nurses"],
    "hospitalId": "H0001",
    "status": "Draft",
    "scheduledAt": null,
    "publishedAt": null,
    "archivedAt": null,
    "createdById": "A0001",
    "createdByRole": "admin",
    "updatedById": "A0001",
    "attachments": [],
    "createdAt": "2026-12-10T12:00:00.000Z",
    "updatedAt": "2026-12-10T12:00:00.000Z"
  },
  "timestamp": "2026-12-10T12:00:00.000Z"
}
```

### List and details

`GET /?status=Draft&priority=High&audience=Doctors&search=clinic&startDate=2026-12-01&endDate=2026-12-31&page=1&limit=20` supports optional filters. Dates filter `createdAt`; `limit` is 1–100 (default 20). `GET /:announcementId` retrieves any status for an Admin of the owning hospital. IDs use `AN` plus six digits. Responses omit internal storage keys.

### Update, delete, publish, schedule, archive

`PUT /:id` accepts any non-empty subset of the create fields:

```json
{ "title": "Updated title", "priority": "High" }
```

`DELETE /:id` has no body and is permitted only for the creator's Draft. `POST /:id/publish` and `POST /:id/archive` have no body. `POST /:id/schedule` takes:

```json
{ "scheduledAt": "2026-12-15T08:00:00.000Z" }
```

`scheduledAt` must be a valid future timestamp. Invalid transitions return a conflict error. Publish and archive timestamps are set by the server.

### Attachments

Use `multipart/form-data` with one or more parts named `attachments`. Maximum is 5 files per announcement, 10 MiB each. Allowed extensions and signatures are PDF, JPG/JPEG, PNG, WEBP, DOC, and DOCX. The file's MIME type, extension, and leading signature must agree. The backend stores objects privately in the configured Firebase Storage bucket under `announcements/<hospitalId>/<announcementId>/...`; it does not use the generic public upload helper. MongoDB stores display name, MIME type, size, attachment ID, and storage key; API responses omit storage keys.

`GET /:id/attachments/:attachmentId/download` returns:

```json
{
  "success": true,
  "message": "Temporary download link created.",
  "data": {
    "downloadUrl": "https://storage.googleapis.com/...signed...",
    "expiresInSeconds": 300,
    "fileName": "clinic-hours.pdf",
    "mimeType": "application/pdf"
  },
  "timestamp": "2026-12-10T12:00:00.000Z"
}
```

A staff download requires the announcement to be Published and targeted to that staff role or `All Staff`. Attachment mutation is Draft-only.

### Staff feed

`GET /visible?page=1&limit=20` derives role and hospital from the access token and database. It never returns Draft, Scheduled, or Archived entries.

## Scheduled publishing deployment

`src/index.js` exports `announcementPublisher`, a Firebase Functions v2 scheduled function running every minute. It atomically changes only due `Scheduled` records (`scheduledAt <= now`) to `Published`, preventing duplicate publication when invocations overlap. It does not run in API requests and does not use the appointment cron. Deploying it requires the Google Cloud Scheduler API and a Firebase/Google Cloud billing-enabled project. If that infrastructure is unavailable, scheduled records remain queued and will not publish automatically.

## Postman smoke sequence

1. Set `baseUrl` and an approved Admin `adminToken` in a Postman environment.
2. `POST {{baseUrl}}/api/announcements` with the Draft example above; save `data.announcementId`.
3. `GET {{baseUrl}}/api/announcements?status=Draft` and `GET {{baseUrl}}/api/announcements/{{announcementId}}`.
4. Upload a valid file with `POST .../{{announcementId}}/attachments` using a multipart `attachments` field.
5. Schedule with a future `scheduledAt`, or publish immediately. Verify a second publish attempt returns a transition conflict.
6. Use a Doctor/Nurse token to request `GET {{baseUrl}}/api/announcements/visible` and a returned attachment's download endpoint.
7. Archive from the Admin token; verify it disappears from `/visible` and remains available in the Admin list with `status=Archived`.
8. Repeat with a second hospital's Admin/staff tokens and verify no cross-hospital records or downloads are returned.

## Environment and local run

The module uses existing `MONGO_URI`, `JWT_SECRET`, `SERVICE_ACCOUNT_PATH`, and `STORAGE_BUCKET_NAME` settings; do not commit their values or service-account files. Run locally with Node.js 22 and `npm install`, then `npm start` (or `npm run dev`). For integration tests, use a non-production MongoDB database and a private Firebase Storage test bucket/service account. No frontend code or contract was available during implementation; this document is the backend contract for later integration.

## Announcement In-App Notification Center integration

Immediate and scheduled publication both enqueue the same idempotent `announcement.published` outbox event. The event creates one MongoDB notification per trusted recipient:

- Every supported audience includes the active, approved owning Admin.
- `All Staff` includes activated Doctors and Nurses from that hospital.
- `Doctors` includes activated Doctors from that hospital.
- `Nurses` includes activated Nurses from that hospital.
- Selecting `Doctors` and `Nurses` includes both groups.

Staff recipients are resolved by the backend from the announcement's verified hospital and `isPasswordSet: true`. Clinical availability and Nurse duty status are not used as activation filters. Help Desk publishing and scheduling remain blocked because there is no verified Help Desk membership source. Recipient IDs supplied by a client are never used.

The Admin's historical dedupe key remains unchanged; Doctor and Nurse keys include their role and ID. Outbox retries skip already-created recipient documents and retry only missing writes. A notification delivery failure does not reverse publication. Existing `/api/notifications` routes and the staff `/visible` feed are unchanged. This workflow creates MongoDB-backed in-app records only; it does not implement FCM push. See [NOTIFICATION_CENTER_API.md](./NOTIFICATION_CENTER_API.md) for the response contract, retry behavior, backfill and deployment instructions.
