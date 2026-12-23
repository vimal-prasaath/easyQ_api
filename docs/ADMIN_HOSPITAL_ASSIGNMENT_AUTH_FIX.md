# Admin Hospital Assignment Authorization Fix

## Root cause

The Admin onboarding flow in `src/services/adminService.js` stores `hospital._id` in `AdminProfile.hospitalId`. The Admin profile schema declares this field as a string, while the Hospital document also has a separate public identifier such as `H0001` in `Hospital.hospitalId`.

Announcement and notification authorization previously queried `Hospital.hospitalId` using `AdminProfile.hospitalId`. For existing onboarding records that contain the MongoDB `_id`, this lookup cannot find the hospital and incorrectly returns `403 The Admin does not have an active hospital assignment.`

## Fix

- Added `src/util/adminHospitalAssignment.js` to resolve an active hospital using the authenticated Admin's `adminId` ownership relation.
- Accepts either supported stored representation in `AdminProfile.hospitalId`: the Hospital public `hospitalId` or the Hospital MongoDB `_id`.
- Still requires `Hospital.adminId === AdminProfile.adminId` and `Hospital.isActive === true`.
- Announcement Admin authorization and Notification Center Admin authorization now use this shared resolver.
- Appointment notification recipient resolution now validates the same two supported reference representations, preventing the appointment notification outbox from rejecting the owning Admin due to the same identifier mismatch.

## Security preserved

This does not bypass Admin approval, Admin active-account checks, hospital active status, or hospital ownership. It does not trust a hospital identifier supplied by the client. An Admin can only resolve an active Hospital record whose `adminId` matches the authenticated Admin.

## Compatibility

No database migration is required for existing records. The resolver supports both legacy MongoDB `_id` references and public hospital IDs. The existing Admin onboarding storage behavior is intentionally unchanged because other Admin service methods use `AdminProfile.hospitalId` with `Hospital.findById()`.

## Verification

Added unit tests for public ID matching, legacy MongoDB `_id` matching, mismatched hospital rejection, and missing-reference rejection in `tests/admin-hospital-assignment.test.js`.
