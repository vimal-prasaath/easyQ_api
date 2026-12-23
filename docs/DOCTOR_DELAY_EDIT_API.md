# Doctor Delay / Availability Edit API

## Purpose

Adds record-level editing for the existing Doctor Delay / Availability feature. Existing add, get, and delete endpoints remain unchanged. This is a backend contract for both Flutter Admin and Web Admin.

## Update endpoint

```http
PUT /api/doctor/delay/{doctorId}/{delayId}
Content-Type: application/json
```

`delayId` is the MongoDB subdocument ID exposed as `delayId` by both GET endpoints. The update is scoped to the supplied `doctorId`; an ID belonging to another doctor cannot be edited through this route. Only active delay records can be edited.

### Request body

```json
{
  "date": "2026-12-18",
  "startTime": "10:30",
  "durationMinutes": 30,
  "reason": "Operation"
}
```

All four fields are required. `date` must be a real `YYYY-MM-DD` date; `startTime` must be 24-hour `HH:MM`; `durationMinutes` must be an integer from 1 to 480; `reason` must contain 1 to 500 non-whitespace characters. `createdBy`, `createdAt`, and `isActive` are not client-editable and are preserved.

### Success response

```json
{
  "status": "success",
  "message": "Delay updated successfully",
  "data": {
    "delay": {
      "delayId": "SUBDOCUMENT_ID",
      "date": "2026-12-18T00:00:00.000Z",
      "startTime": "10:30",
      "durationMinutes": 30,
      "reason": "Operation",
      "isActive": true,
      "createdBy": "ADMIN_ID"
    },
    "affectedAppointments": 3,
    "message": "Delay updated successfully. 3 appointments may be affected."
  }
}
```

### Error responses

- `400`: missing or invalid fields.
- `404`: doctor not found, delay ID not found, or delay is inactive.
- `409`: another active delay already exists for the same doctor, date, and start time.

## Existing GET endpoints now expose the record ID

Both of these return `delayId` for every active delay, so the client can render Edit for the exact record:

```http
GET /api/doctor/delay/{doctorId}?date=2026-12-18
GET /api/doctor/delays/hospital/{hospitalId}?date=2026-12-18
```

The hospital-level response also includes each delay's `date`, in addition to `delayId`, start time, duration, reason, active state, and creation metadata.

## Existing operations preserved

- `POST /api/doctor/delay` — add delay.
- `DELETE /api/doctor/delay/{doctorId}?date=YYYY-MM-DD` — existing date-scoped/all-delay clear behavior is unchanged.
- `GET /api/doctor/delays/hospital/{hospitalId}?date=YYYY-MM-DD` — existing hospital listing is unchanged except for the additional `delayId` and `date` fields.

## Client integration sequence

1. Load hospital availability with the existing GET endpoint.
2. Use each delay's `delayId` and parent `doctorId` for its Edit action.
3. Submit the four-field PUT body to the endpoint above.
4. On success, reload the existing hospital GET endpoint.
5. Keep the existing DELETE confirmation and delete request unchanged.

## Security / deployment note

This route uses the same `orchestratorRateLimit` middleware as the existing delay endpoints. The existing delay route group does not currently attach a dedicated Admin authorization middleware; this update does not silently change that existing authentication model. Apply the project's intended Admin authorization consistently to the entire delay route group before production if it is not enforced upstream.
