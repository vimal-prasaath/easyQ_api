# Notification API access

All notification endpoints require a valid access token for one of these roles:
- Admin: active and approved Admin profile with a valid active hospital assignment.
- Doctor: activated Doctor profile assigned to an active hospital.
- Nurse: activated Nurse profile assigned to an active hospital.

Endpoints covered by the shared route middleware:
- GET `/api/notifications`
- GET `/api/notifications/unread-count`
- GET `/api/notifications/:notificationId`
- PATCH `/api/notifications/:notificationId/read`
- PATCH `/api/notifications/read-all`
- DELETE `/api/notifications/:notificationId`

Every operation remains scoped to the authenticated recipient ID, role, and hospital. No cross-user notification access is granted. The notification schema supports all three recipient roles. Current event producers deliver appointment-booking notifications to the owning Admin and booked Doctor; Nurse-targeted event delivery is not enabled yet.
