# EasyQ Admin appointment notification flow

## Current safe trigger boundary

The API currently has no payment-gateway SDK, webhook route, webhook signature verifier, or provider-specific payment reconciliation implementation. Therefore, the backend cannot independently observe that a User App payment succeeded.

`POST /api/appoitment/process` is the existing Admin-authorized manual payment-confirmation operation. After the authenticated, active, approved Hospital Admin confirms the payment for an appointment belonging to that Admin's hospital, `AppointmentService.processAppointment()` persists the completed/payment-success state and sets `notificationEventPending=true`. It then enqueues the unique `appointment.booked:<appointmentId>` outbox event and attempts to process that specific event immediately. If enqueueing or immediate processing fails, the durable marker/outbox state is recovered by the scheduled notification publisher. Outbox processing creates the Admin and selected Doctor records in the shared `Notification` collection.

Appointment creation deliberately does **not** create Admin/Doctor notifications based only on `paymentStatus` in the booking request. That value is client-controlled and is not proof of payment. The validation-only appointment check endpoint also does not enqueue notifications.

## Remaining integration requirement for automatic User App payment completion

To notify Admin automatically after an online payment, integrate the actual payment provider's server-to-server webhook (or an equivalent trusted backend payment-verification API). That integration must:

1. Verify the provider's webhook signature using the raw request body and a server-side secret.
2. Verify provider payment/order identifiers, appointment mapping, amount, currency, and successful/captured final state.
3. Be idempotent by provider event/payment ID; reject replayed or mismatched events.
4. Update the appointment's payment fields and durable `notificationEventPending` marker only after verification succeeds.
5. Call the existing `enqueueAppointmentBookedEvent()` service boundary; do not duplicate recipient resolution or direct-create notifications in the webhook controller.
6. Return success only after the verified payment state is durably stored. Let the scheduled recovery job retry outbox enqueue/delivery failures.

No payment provider is configured in this repository, so a provider webhook cannot safely be invented or wired here. Until that integration exists, the Admin workflow must call the existing protected `/api/appoitment/process` endpoint after independently verifying payment. That route now attempts immediate delivery of its own outbox event (rather than waiting for the next scheduler tick), with the scheduler retained as recovery. The route is an Admin manual confirmation, not a gateway-verified webhook.

## Notification record behavior

- One Admin record is created for the owning Hospital Admin.
- One Doctor record is created for the selected Doctor.
- Both use the existing `Notification` collection and existing Notification Center APIs.
- Unique role/recipient dedupe keys make retries safe.
- The Admin record does not expose patient ID in metadata; the selected Doctor record may include it.
- Outbox retries recover transient database/delivery failures.

## Additional fixes in this update

- Notification IDs accept `NTF` followed by six or more digits. The existing counter already grows beyond six digits and `padStart(6, "0")` does not truncate larger values.
- Mark-as-read is now an atomic unread-to-read transition. The first request sets `readAt`; subsequent requests return the existing record without changing the original timestamp.

## Deployment and verification

Run `npm ci` and `npm test`. Test the protected Admin manual-confirmation flow in a non-production environment, then verify one Admin and one selected Doctor record in MongoDB and the Admin Notification Center. Do not run the backfill/recovery scripts against production without reviewing their dry-run output and obtaining approval.
