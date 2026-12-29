# Notification API access

All notification endpoints require a valid access token for one of these roles:

- **Admin:** active and approved Admin profile with a valid active hospital assignment.
- **Doctor:** activated Doctor profile (`isPasswordSet: true`) assigned to an active hospital.
- **Nurse:** activated Nurse profile (`isPasswordSet: true`) assigned to an active hospital.

Endpoints covered by the shared route middleware:

- GET `/api/notifications`
- GET `/api/notifications/unread-count`
- GET `/api/notifications/:notificationId`
- PATCH `/api/notifications/:notificationId/read`
- PATCH `/api/notifications/read-all`
- DELETE `/api/notifications/:notificationId`

Every operation remains scoped to the authenticated recipient ID, role and hospital. No cross-user or cross-hospital notification access is granted. Recipient identity is derived from the access token and database profile; request parameters and request bodies cannot select another recipient. Public response records omit `recipientId`, `recipientRole`, `hospitalId`, `dedupeKey`, MongoDB `_id` and `__v`.

## Announcement recipient creation

Announcement audience selection controls delivery, not API authorization:

| Audience | Recipients created in MongoDB |
|---|---|
| `All Staff` | Owning Admin + activated Doctors + activated Nurses in the same hospital |
| `Doctors` | Owning Admin + activated Doctors in the same hospital |
| `Nurses` | Owning Admin + activated Nurses in the same hospital |
| `Doctors` + `Nurses` | Owning Admin + both activated staff groups in the same hospital |
| `Help Desk` | Publishing and scheduling are blocked; no verified Help Desk membership source exists |

The Admin notification is retained for every supported audience. Doctor and Nurse activation is determined only by the existing `isPasswordSet: true` field. Clinical availability, leave and duty status do not prevent announcement delivery. A selected staff group with no eligible members leaves the Admin notification valid. Database errors fail the outbox attempt and remain retryable; they are not converted to empty recipients.

Staff notification dedupe keys are role-qualified (`<eventKey>:doctor:<doctorId>` / `<eventKey>:nurse:<nurseId>`). The legacy Admin key `<eventKey>:<adminId>` remains unchanged. Notification records are only exposed through the authenticated recipient-scoped service queries.

## Separate controls

- **Announcement audience selection** decides which trusted staff records receive a notification when an announcement is published.
- **Notification API authorization** decides which existing notification records the signed-in user may retrieve, read, mark as read or delete.

These controls are intentionally independent. An audience selection never grants access to another user's notification data. Appointment-booking events remain unchanged and target the owning Admin plus the booked Doctor. The module stores in-app records in MongoDB; FCM push is not part of this workflow.
