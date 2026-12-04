# EasyQ — Business Requirements (as built)

This document describes the business requirements that the EasyQ API implements today. It is a product description of the running system, written for product, operations, and engineering readers. It does not change any application behavior.

EasyQ is a hospital queue and appointment platform. A patient finds a hospital and doctor, books a visit, receives a queue token, and is told when to leave home so they arrive on time. Hospital staff check the patient in and out with a QR scan. The same visit can later produce consultation documents and a follow-up booking.

Times shown to users are India Standard Time (IST). Money is stored in Indian rupees (INR).

---

## 1. Who the product serves

| Role | What they are responsible for |
|------|--------------------------------|
| Patient | Discovers hospitals, books and manages their own visits, saves addresses, favourites, and documents, and receives visit reminders. |
| Hospital admin | Onboards one hospital, maintains its profile and facilities, adds doctors and nurses, and runs the day’s appointments. |
| Doctor | Signs in, sees their own schedule, writes clinical notes for their patients, and can record that they are running late. |
| Nurse | Signs in, supports the same hospital’s patients, writes notes, and can scan appointment QR codes for that hospital. |
| Super admin | Approves, holds, or rejects hospital admins, and reviews appointments, documents, follow-ups, and arrival lists across hospitals. |

A person can act only on records they are allowed to see. A patient sees their own profile, appointments, and notes. A hospital admin manages their own hospital. A doctor or nurse does not create or delete other doctors or nurses. Only a member of the hospital where the visit was booked can scan that visit’s QR code.

Hospital admins go through a lifecycle the super admin controls: pending, approved, on hold, or rejected. A hospital that is not approved is not treated as a live hospital for patients.

---

## 2. The visit, from booking to follow-up

1. The patient searches for hospitals. Results can be ordered by distance from the patient’s saved address. The patient can open a hospital, see its doctors, and save a hospital or doctor as a favourite.
2. The patient books a visit for today or a future date, with a reason, a doctor, a hospital, and a time that falls inside that doctor’s working hours for that weekday.
3. The system issues a queue place: a slot number, a token number, and a display label such as `S1T003` (slot 1, token 3).
4. The booking is grouped into a wave of five patients (a batch) for that doctor, date, and time window.
5. If the patient’s address and the hospital location are both known, the system calculates a driving time and a “time to leave” moment.
6. Near that moment, the active batch receives a push notification: leave now to reach the hospital on time. The notification can carry navigation from the patient’s address to the hospital.
7. At the hospital, staff scan the patient’s appointment QR. The first scan is check-in. The second scan is check-out. A further scan the same day reports that the visit is already complete.
8. Check-in moves the queue forward so the next batch can be released. If someone in the current batch does not arrive, they are treated as a no-show after the wait limit, and the next batch can be released.
9. Staff can attach consultation documents to the visit. The patient can view those documents later.
10. After the visit is finished (checked out, completed, or finished), an admin, doctor, or nurse can book a follow-up linked to that original visit.

---

## 3. Finding care

**Hospital discovery**

- Patients can list hospitals, open one hospital’s details, and search.
- Nearby results use the hospital’s map coordinates and the patient’s location. Coordinates are stored as longitude first, then latitude.
- Hospital cards can include distance and travel context relative to the patient’s default address.
- Patients can filter and search by hospital information the directory holds (name, services, location, and related doctor information).
- A public autocomplete and suggestion flow exists so a hospital name can be proposed even when it is not yet a fully onboarded EasyQ hospital.

**Hospital profile**

A hospital record holds identity, address and map location, about text, services and facilities, operating information, and review comments. Hospital admins maintain their own hospital’s basic details and facilities.

**Doctors and nurses**

- A hospital admin adds, updates, and removes doctors and nurses for their hospital, including profile photos.
- A doctor has working hours by weekday, made of time windows (start and end). Bookings are accepted only inside those windows.
- A doctor has a daily appointment cap. The cap can be unlimited.
- Doctors and nurses sign up, log in, refresh their session, log out, and read their own profile.

**Favourites, reviews, and help**

- A patient can save and list favourite hospitals.
- A patient can write a review of a doctor and update their own review. Doctor rating summaries are available.
- A patient can comment on a hospital.
- A help center of questions and answers can be created, listed, updated, and removed.

---

## 4. Booking rules

A booking must name the patient, the doctor, the hospital, the date, the time, the reason, the appointment type, the status, and the payment status.

| Rule | What the product enforces |
|------|---------------------------|
| No past dates | The appointment date must be today or later. Dates are accepted as `MM/DD/YYYY`. Times are `HH:MM` on a 24-hour clock. |
| Inside the doctor’s day | The time must fall inside one of that weekday’s working windows. If the doctor has no hours that day, the booking is refused. |
| One queue place | Each booking receives the next token in that window for that doctor and date. |
| Window capacity | A standard window is treated as two hours. A shorter or longer window scales the doctor’s daily cap. Example: a two-hour window with a cap of 20 allows 20 tokens; a one-hour window allows 10. An unlimited doctor is not capped this way. |
| Full window | Once the window’s token limit is reached, further bookings into that window are refused. |
| Daily cap check | A separate safety check refuses a new booking when that doctor’s count for the calendar day has already reached `maxAppointment`. |
| Reason length | The reason cannot exceed 500 characters. |
| Payment | Amount cannot be negative. Currency defaults to INR. A transaction id, when present, must be unique. |
| Change and cancel | The visit can be updated or cancelled. A cancellation can store a reason (up to 500 characters). A reschedule can store the original appointment, date, and time. |
| Who may book or view | Patients book and manage their own visits. Hospital staff can book and manage visits for their hospital. Lists exist by patient, by doctor, and by hospital. |

The token label is `S{slot}T{token}`, with the token padded to three digits. Slot 1, token 3 is `S1T003`. Slot 2, token 12 is `S2T012`.

The patient’s address used for travel time can be stored on the booking: a label, coordinates, and the full address text.

---

## 5. Queue batches and “time to leave”

Patients in the same doctor window are released in groups, not all at once.

| Constant | Business meaning |
|----------|------------------|
| 5 patients | Size of one batch. Token 1–5 are batch 1, token 6–10 are batch 2, and so on. |
| 5 extra minutes | Buffer added on top of driving time so the patient is asked to leave slightly early. |
| 10 minutes | How long the clinic waits after the suggested arrival time before a notified patient who has not arrived is a no-show. |

**When to leave**

Leave time is:

`appointment start − driving time − 5 minutes`

Suggested arrival is 5 minutes before the appointment start. Driving time comes from the patient’s origin and the hospital’s coordinates, using a driving route. If either location is missing, the leave reminder is not calculated and is not sent.

**Who is notified**

- Only today’s scheduled visits that are still waiting (`pending`) are candidates.
- Only the active batch for that doctor, date, and window is notified. The active batch is the earliest batch that still has someone `pending` or already `sent` (told to leave, not yet arrived or marked no-show).
- The reminder is not sent before the leave time, and it is not sent after the appointment window has already started.
- A background job checks about once a minute. A separate job checks for no-shows about every 5 minutes.
- The push title used for this reminder is “Time to Leave!”.

**How a batch moves forward**

- A patient who is checked in is marked arrived. That check-in can release the next batch.
- If a patient was told to leave and still has not arrived 10 minutes after the suggested arrival time, they are marked `no-show`, and the next batch can be released.
- Batch states are: `pending` (not yet told to leave), `sent` (told to leave), `arrived`, and `no_show`.

A separate reminder can be sent about two hours before the visit: the appointment is coming up, and a later message will say when to leave. Sending that reminder marks the visit so it is not sent again.

---

## 6. Arrival, QR, and the front desk

Each booked visit can carry a QR code. Scanning is how the clinic records arrival and departure.

| Scan | Result |
|------|--------|
| First scan | Check-in. The visit stores who scanned it and the check-in time. Status becomes “Checked-in”. The queue batch is notified of the arrival. |
| Second scan | Check-out. Status becomes “Checked-out” and a check-out time is stored. |
| Another scan the same day after check-out | No further change. The response says the visit is already complete for today. |

Scanning is allowed only when:

- The visit has a booked queue token.
- The visit is tied to a real hospital.
- The person scanning belongs to that same hospital (hospital admin, doctor, or nurse of the booked hospital).

Staff lists support the front desk day: who is checked in, who is checked out, and who has not arrived. A hospital-day appointment summary is available to an approved hospital admin.

---

## 7. Doctor running late

Staff can record that a doctor is occupied from a chosen start time, for a stated number of minutes (from 1 to 480), with a reason (up to 500 characters) and the id of the person who recorded it.

Effects:

- Every appointment in windows that start at or after that time is treated as affected.
- Those patients can receive a push that the doctor is delayed, including the minutes and the reason.
- Apps can ask for an adjusted clock time that adds the active delay on top of the booked time.
- Delays can be listed, cleared, and reset. Expired delays are cleaned up.
- A hospital can ask which of its doctors currently have a delay.

The booked time stored on the appointment is not rewritten. The delay is a notice and a calculated shift that apps can display.

---

## 8. After the visit

**Clinical notes**

Doctors and nurses can create and update notes for patients linked to them. A patient can read their own notes. Notes are not something the patient writes.

**Consultation documents**

Documents can be uploaded against a visit and later read or removed. The patient can also retrieve their own document list. Files are stored so the patient can open prescriptions and reports after the visit.

**Follow-up**

A follow-up is a new appointment linked to a parent visit. It can be created only after the parent visit’s check-in status is completed, checked out, or finished. The creator must be an admin, a doctor, or a nurse, and must give a follow-up reason. The new visit keeps a link to the parent appointment. Follow-ups can be listed by patient, doctor, hospital, or creator. The patient’s address from the original visit can be copied so travel reminders still work.

**Identity documents for hospital onboarding**

A hospital owner’s proof can be Aadhaar, PAN, driving licence, or voter ID, with a proof number. Hospital images and owner documents can be uploaded as part of onboarding.

---

## 9. Patient account

- Sign-up and login, including a patient profile the person can read, update, and delete for themselves.
- Saved addresses: add, list, update, and delete. One address can be the default. The default address is what distance sorting and leave-time calculations use when the booking itself has no origin.
- Favourites, reviews, help-center questions, and uploaded files, as described above.
- Logout ends the session. Refresh tokens keep a signed-in session alive for staff and patient auth flows that use them.

---

## 10. Notifications

Notifications are mobile push messages (Firebase), sent to devices the user has registered.

| Message | When it is sent |
|---------|-----------------|
| Booking confirmation | After a visit is booked. |
| Two-hour reminder | About two hours before the visit, once. |
| Time to leave | When the active batch reaches its leave time, with driving time and a 5-minute buffer. Can include navigation from the patient to the hospital. |
| Doctor delay | When a delay is recorded, to patients in the affected windows, with minutes and reason. |
| Super-admin broadcast | A super admin can send a message to patients and can list notifications that were sent. |

There is no automatic SMS, email, or WhatsApp fallback if the push cannot be delivered. If the phone has no registered push token, that reminder is skipped.

---

## 11. Payments

The visit stores whether payment is pending or completed, the amount, the currency (INR by default), the method, and a transaction id. Completing the payment step can mark the payment completed and can trigger the booking confirmation message. This API records the payment result; it does not itself run a card or UPI charge.

---

## 12. What this product does not do

These items are outside the behavior described above. They are listed so the delivered requirements are not confused with later clinic ideas.

- No separate walk-in ticket that jumps the booked queue.
- No offer of a cancelled slot to the nearest waiting patients.
- No automatic rule for arriving too early, or for moving a late patient down the queue after a grace period beyond the 10-minute no-show.
- No emergency button that reorders the queue, and no separate emergency-room workflow.
- No automatic shift of every stored appointment time when one visit runs long or the doctor is late. Delay is notified and can be calculated for display.
- No protected calendar blocks (for example “surgery, do not book”) inside a doctor’s open hours.
- No follow-up prompt that asks the patient to tap Yes or No and then books itself.
- No built-in average follow-up statistics for doctors.
- No booking on behalf of another person as its own product flow.
- No SMS or email when push delivery fails.
- Leave reminders are per batch window. People in the same window share that window’s start time; the system does not give token 1 and token 8 different appointment clocks inside one window.

---

## 13. Where the rules live

For readers who need to trace a rule back to the implementation:

| Business area | Code |
|---------------|------|
| Booking, daily cap, payment | `src/services/appointmentService.js` |
| Queue token | `src/services/tokenAssignmentService.js` |
| Batch size, buffer, no-show wait | `src/constants/batchNotification.js` |
| Leave time and driving ETA | `src/util/departurePlan.js`, `src/services/batchOrchestrator.js` |
| Minute and 5-minute jobs | `src/config/batchScheduler.js` |
| QR check-in and check-out | `src/controller/qrgeneratorControllr.js` |
| Doctor delay | `src/services/doctorDelayService.js` |
| Follow-up | `src/services/followUpAppointmentService.js` |
| Push messages | `src/services/notificationOrchestrator.js` |
| Hospital approval | `src/services/superAdminService.js` |
| Who may do what | `src/policies/` |
