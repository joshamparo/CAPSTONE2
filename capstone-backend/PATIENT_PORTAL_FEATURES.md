# Patient portal additions

## Patient screens

- **My Appointments → View details:** current appointment, recorded status/schedule changes, and Print / Save PDF. Data comes from an owner-scoped API after patient OTP verification. The slip is a snapshot, not a receipt or confirmation of a pending request.
- **Contact:** existing hospital phone, email, and map links.
- **My Profile → Profile corrections:** request changes to name, mobile number, date of birth, or gender. One pending request per patient; up to five submissions per day. Patients can cancel pending requests.
- **Admin dashboard → Profile Corrections:** authorized admin/staff review queue with five requests per page and an explicit decision confirmation.

## App integration and safeguards

`patient_portal_events` captures future inserts and status/schedule changes on both `appointments` and `appointment_approval_requests`, including direct mobile database writes. No historical approval times are fabricated. The UI shows the latest 20 recorded changes and the original creation date when available.

Approval updates `patients` and the matching patient-only `accounts` record in one transaction. The mobile profile reads these existing records when reopened. Name, phone, and birthday update the corresponding app fields; gender remains in the patient record. Email, credentials, roles, and medical records cannot be changed through correction requests.

Review locks the request and affected records. An already reviewed/cancelled request or changed profile is rejected with HTTP 409, without overwriting newer values. Reviewer identity and decision time are retained on the correction record. Both new tables deny direct anonymous/authenticated Supabase access; the backend enforces authorization.

The existing verified app session, one-minute patient OTP, secure web session cookie, origin restriction, and ownership checks protect all patient feature endpoints. Staff review uses the existing verified staff session and active-account check.

## Deployment

Before deploying the new routes, apply the two reviewed migrations together:

```sh
node scripts/apply-patient-portal-features.js
```

Run from the backend with the production database environment supplied securely. The script uses the same database URL preference and advisory lock as schema bootstrap, applies both files transactionally, and records their checksums. It does not backfill or modify existing patient profiles.

The trigger migration must be applied explicitly: the general schema bootstrap intentionally skips SQL containing INSERT statements, including trigger function bodies. Do not weaken that global safeguard.

Then deploy the backend and frontend. Keep the two trigger definitions when moving these features to another environment.
