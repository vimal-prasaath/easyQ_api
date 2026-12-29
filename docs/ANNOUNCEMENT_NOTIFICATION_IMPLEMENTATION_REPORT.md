# Announcement notification delivery implementation report

## Result

The announcement event handler now preserves the owning Admin notification and creates separate MongoDB `Notification` documents for the activated Doctors and/or Nurses selected by the persisted audience. Immediate and scheduled publication continue to use the existing `announcement.published` outbox event and `announcementPublisher` schedule. No new collection, route, framework, ORM or FCM workflow was introduced.

## Root cause

`src/services/notificationEventService.js`, function `createAnnouncementNotification(outboxEvent)`, previously called `resolveHospitalAdminRecipient(outboxEvent.hospitalId)` and created one notification for that Admin only. The outbox payload already contained the audience selection, but it was not used to resolve Doctors or Nurses.

## Files changed

| File | Change | Reason |
|---|---|---|
| `src/services/notificationRecipientService.js` | Added `resolveAnnouncementRecipients({ hospitalId, audiences })`. | Resolve the owning Admin and selected staff from trusted same-hospital database records. |
| `src/services/notificationEventService.js` | Expanded announcement notification creation to one record per recipient, preserving Admin dedupe compatibility and adding role-qualified staff keys. | Deliver to the audience and make partial retries idempotent. |
| `src/services/announcementService.js` | Updated misleading Admin-only failure log messages. | Reflect multi-recipient processing accurately. |
| `src/middleware/announcementAuthorization.js` | Added the missing `Hospital` model import. | Existing staff feed/attachment authorization queried `Hospital` without importing it. |
| `src/model/announcement.js` | Corrected the retry-marker comment. | The marker now represents the general announcement notification outbox event. |
| `src/scripts/backfill-announcement-notifications.js` | Added guarded dry-run-first historical backfill. | Requeue eligible historical outbox events without deleting notifications or touching active locks. |
| `package.json` | Added backfill and explicit API-plus-publisher deployment scripts; expanded test command. | Make operational steps repeatable while preserving existing deploy scripts. |
| `tests/notification-recipient.test.js` | Added audience, hospital, activation-query, empty-membership and Help Desk tests. | Cover trusted recipient resolution. |
| `tests/announcement-notification-delivery.test.js` | Added document shape, dedupe compatibility, existing record, partial failure/retry and duplicate-key tests. | Cover per-recipient notification creation. |
| `tests/notification-service-scope.test.js` | Added recipient-scoped list/detail/read/delete tests. | Verify that service operations remain scoped to the authenticated identity and hospital. |
| `docs/NOTIFICATION_CENTER_API.md` | Updated delivery, API, retry, backfill and deployment documentation. | Remove outdated Admin-only claims. |
| `docs/NOTIFICATION_API_ACCESS.md` | Updated role and recipient-resolution documentation. | Clarify that audience selection and API authorization are separate controls. |
| `docs/ANNOUNCEMENTS_API.md` | Updated announcement notification integration details. | Document immediate and scheduled multi-recipient delivery. |
| `.gitignore`, `.env.example` | Added environment-secret ignore rules and a blank configuration template. | Prevent environment values from being committed or redistributed. |

## Audience-to-recipient behavior

- `All Staff`: owning Admin + activated same-hospital Doctors + activated same-hospital Nurses.
- `Doctors`: owning Admin + activated same-hospital Doctors.
- `Nurses`: owning Admin + activated same-hospital Nurses.
- `Doctors` + `Nurses`: owning Admin + both selected staff groups.
- `Help Desk`: remains blocked because no verified Help Desk recipient source exists.

Doctor and Nurse queries use `hospitalId` plus `isPasswordSet: true`; clinical availability and duty status are not used. Database lookup failures remain failures so the outbox can retry. No eligible staff does not suppress the owning Admin notification.

## Notification and retry behavior

The Admin's existing key remains `<eventKey>:<adminId>`. Doctor/Nurse keys are `<eventKey>:<role>:<staffId>`. Each new record uses `Notification.create()` so the existing pre-save notification ID generator runs. New records explicitly set `isRead: false`, `readAt: null`, announcement source/action fields, audiences/publication metadata and the configured retention expiry.

Recipient writes use bounded concurrency (`ANNOUNCEMENT_NOTIFICATION_CONCURRENCY`, default 10, maximum 25). All selected recipients are attempted. Any unresolved persistence failure throws a delivery error to the outbox processor; successful records remain protected by unique dedupe keys and are skipped on retry. Duplicate-key errors count as success only when the expected dedupe record is found. Terminal outbox failures retain status/error state and are logged with event/hospital/attempt context.

No changes were made to appointment notification creation, notification model fields/indexes, notification authorization rules, notification API routes, FCM, or the Flutter project.

## Existing API contracts preserved

- Admin announcement routes remain mounted at `/api/announcements`.
- Doctor/Nurse announcement feed remains `GET /api/announcements/visible`.
- Notification routes remain `GET /api/notifications`, `GET /api/notifications/unread-count`, `GET /api/notifications/:notificationId`, `PATCH /api/notifications/:notificationId/read`, `PATCH /api/notifications/read-all`, and `DELETE /api/notifications/:notificationId`.
- Public notification response fields and the common response envelope are unchanged.
- Notification reads and mutations remain scoped to authenticated recipient ID, role, hospital and unexpired records.

## Backfill and deployment

Dry run (default):

```bash
npm run notifications:backfill-announcements
```

Apply after reviewing the report and confirming the target database:

```bash
npm run notifications:backfill-announcements -- --apply
```

Production API and scheduled publisher deployment:

```bash
npm run deploy:production
```

Publisher only:

```bash
npm run deploy:publisher
```

The existing `npm run deploy` (api2) and `npm run deploy:qa` (api3) scripts are retained. No backfill was run and no Firebase deployment was attempted. The code's configured Firebase project and production database must be checked before deployment. The existing `dbConnect()` helper selects `easyQ_test`; confirm the actual environment and helper configuration before any operational execution.

## Verification performed

| Check | Result | Detail |
|---|---|---|
| `node --check` across `src`, `tests`, and `scripts` | Passed | All JavaScript files parsed successfully under Node.js 22.16.0. |
| `npm test` | Blocked | Dependencies are not installed in the uploaded archive. `npm ci` could not complete because access to `registry.npmjs.org` failed with `EAI_AGAIN`; the test runner consequently reports missing `mongoose` and `joi`. |
| MongoDB integration tests | Not run | No database was connected; no production or test records were read or changed. |
| HTTP/Postman smoke tests | Not run | No running API instance or test credentials were available. |
| Firebase deployment / Scheduler verification | Not run | No deployment was performed. The source export and command were inspected only. |

The added tests are authored but must be executed after `npm ci` succeeds in an environment with registry access and a dedicated non-production MongoDB test database. Do not treat syntax checks as runtime or integration-test success.

## Packaging and credential safety

The original archive included real `.env` / `.env.development` values and a `.git` directory containing tracked environment files. To avoid redistributing those credentials and their repository history, the updated delivery archive excludes `.env`, `.env.development`, `.git`, `node_modules` and generated logs. A blank `.env.example` is included. Recreate local environment files from the template and rotate credentials that were present in the original archive before production use.
