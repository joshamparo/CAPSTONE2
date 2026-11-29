# Shared doctor booking API

The new API is disabled unless `SHARED_DOCTOR_BOOKING_ENABLED=true`. When enabled, onsite and video bookings read the existing onsite doctor schedule as their one shared schedule. The API does not create or modify a payment session. QRPh checkout and its webhook remain in the mobile app's Supabase Edge Functions.

## Read availability

All patient endpoints require the existing patient bearer token.

- `GET /api/shared-doctor-booking/config` returns `enabled`, `timezone` (`Asia/Manila`), `minimumLeadTimeMinutes` (`60`), and `reservationHoldMinutes` (`15` by default).
- `GET /api/shared-doctor-booking/doctors/:doctorId/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` returns `{ doctorId, timezone, minimumLeadTimeMinutes, from, to, days: [{ date, isAvailable, availableSlots }] }`.
- `GET /api/shared-doctor-booking/doctors/:doctorId/slots?date=YYYY-MM-DD` returns `{ doctorId, date, timezone, minimumLeadTimeMinutes, slots: [{ date, time, remainingCapacity }] }`.

Only the schedule records with `mode='onsite'` are read as the shared schedule. Date windows, exceptions, days off, direct blocked dates, appointments, approval requests, video holds, and active shared reservations are applied to both consultation types. The server rejects a slot that starts in less than one hour even if a client submits it directly. A slot has single occupancy for the shared policy; the current schedule audit found all active weekly rules set to `max_per_slot=1`.

## Reserve and release

Create a hold before starting QRPh checkout:

```http
POST /api/shared-doctor-booking/reservations
Authorization: Bearer <patient session>
Content-Type: application/json

{
  "doctorId": "<doctor UUID>",
  "date": "YYYY-MM-DD",
  "time": "HH:MM",
  "consultationType": "onsite"
}
```

The type is `onsite` or `video`. A successful response is `201` with `{ reservationRef, doctorId, date, time, consultationType, status: "held", expiresAt, paymentReferenceField: "reservationRef" }`. A conflicting/unavailable slot returns `409`. The reservation reference is a UUID and is the idempotency/correlation key for the payment workflow. The default hold lasts 15 minutes (`SHARED_BOOKING_HOLD_MINUTES` may set 5–30 minutes).

The mobile app must pass the exact UUID returned as `reservationRef` to its existing QRPh Edge Function in a JSON field named `reservationRef` when it starts checkout. The Edge Function must validate that value, save it with the corresponding `appointment_approval_requests.reservation_ref`, and include it as payment metadata so the verified webhook can recover the same value. Keep using the current QRPh checkout, payment methods, and webhook. Do not send QRPh credentials or the shared webhook secret from the mobile client.

After the existing Edge Function verifies a successful QRPh webhook, it must call this backend endpoint server-to-server:

```http
POST /api/shared-doctor-booking/reservations/:reservationRef/payment-confirmed
X-Shared-Booking-Timestamp: <Unix seconds>
X-Shared-Booking-Signature: sha256=<hex HMAC>
Content-Type: application/json

{
  "paymentId": "<QRPh provider payment reference>",
  "paymentEventId": "<webhook event id>",
  "amount": 12345,
  "currency": "PHP",
  "paidAt": "2026-11-29T10:30:00Z"
}
```

The signature is `HMAC-SHA256(SHARED_BOOKING_WEBHOOK_SECRET, timestamp + "." + exactRawRequestBody)`. Use the same secret in the backend and the Edge Function's server-side environment. Timestamps more than five minutes from backend time are rejected. A successful first confirmation returns `200` with `status:"confirmed"`; retries for the same payment are idempotent. This finalizes the backend reservation and keeps its slot occupied. The Edge Function continues its existing work to create/update the booking or approval record, associating it through `reservation_ref`; this endpoint does not create an appointment or change the existing approval workflow. If payment arrives after the reservation expires or is released, the backend records `payment_received_late`, does not reclaim the slot, and returns `202` with `refundReviewRequired:true`. The Edge Function/operations process must review/refund that payment; this API does not initiate QRPh refunds.

The app can query the patient's reservation with `GET /api/shared-doctor-booking/reservations/:reservationRef`. It can release an unpaid hold with `DELETE /api/shared-doctor-booking/reservations/:reservationRef`. Expired holds are released from availability automatically by expiry filtering; their state changes to `expired` when queried or when a late payment confirmation is received.

## Existing backend video booking routes

While the shared feature flag is `false`, the existing `/api/video-consults/slots`, `/holds`, `/checkout`, and `/paymongo/webhook` behavior remains the legacy flow. When the flag is `true`, `/slots` reads the shared doctor schedule, `/holds` creates a `consultationType: "video"` shared reservation before creating the existing video hold, and the hold response also includes `reservationRef`. `/checkout` requires that linked reservation to remain held. The current PayMongo checkout/payment methods are retained for this backend route; the mobile QRPh Edge Function flow is separate and unchanged. A verified payment webhook confirms the linked reservation before it creates the approval request. Failed payments release the reservation; late payments are recorded for review and do not create an approval request.

Approval/finalization routes, automatic finalization of approved video requests, direct onsite appointment creation, and scheduled onsite intake check the shared slot under the same doctor/date/time lock before creating an appointment. When a request is linked to its own reservation, the check excludes that request, hold, and reservation from the conflict count while still rejecting any other booking. Unscheduled walk-in/ER intake remains an unslotted flow.

Before enabling the flag, let any legacy video holds and checkouts created while the flag was off finish or expire. A paid legacy hold without a shared reservation is not converted into an appointment after the flag is enabled; the webhook marks it `UNLINKED_PAYMENT_REVIEW` for manual review. This avoids silently creating a booking outside the shared lock. The migration's video-hold column/index step requires `public.video_booking_holds` to exist; the backend's existing schema bootstrap creates it, so run the bootstrap with the flag off before applying the manual migration in a new development/staging database.

## Rollout and rollback

Apply `prisma/manual_migration_shared_doctor_booking.sql` manually after review; the backend does not run this migration on startup. Keep `SHARED_DOCTOR_BOOKING_ENABLED` unset or `false` until the mobile Edge Function has stored and forwarded `reservationRef`, and all mobile booking paths use these APIs. To roll back, set the flag to `false`; legacy endpoints remain available, and reservation rows remain as audit history. Do not delete the reservation table or rewrite existing bookings during rollback.
