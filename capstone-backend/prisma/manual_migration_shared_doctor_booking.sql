-- Additive shared onsite/video reservation ledger.
-- Apply manually only after reviewing the deployment plan. This file is not run
-- by the backend at startup and does not rewrite existing booking records.

CREATE TABLE IF NOT EXISTS public.shared_doctor_slot_reservations (
  reservation_ref UUID PRIMARY KEY,
  doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  slot_date DATE NOT NULL,
  slot_time TIME NOT NULL,
  consultation_mode TEXT NOT NULL CHECK (consultation_mode IN ('onsite', 'video')),
  patient_id UUID,
  status TEXT NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED', 'PAYMENT_RECEIVED_LATE')),
  expires_at TIMESTAMPTZ,
  payment_id TEXT,
  payment_event_id TEXT,
  payment_amount INTEGER,
  payment_currency TEXT,
  paid_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS shared_doctor_slot_reservations_active_slot_uidx
  ON public.shared_doctor_slot_reservations (doctor_id, slot_date, slot_time)
  WHERE status IN ('HELD', 'CONFIRMED');

CREATE INDEX IF NOT EXISTS shared_doctor_slot_reservations_expiry_idx
  ON public.shared_doctor_slot_reservations (expires_at)
  WHERE status = 'HELD';

CREATE INDEX IF NOT EXISTS shared_doctor_slot_reservations_patient_idx
  ON public.shared_doctor_slot_reservations (patient_id, created_at DESC);

-- Links the legacy backend video hold to its shared reservation. This allows
-- its existing checkout/webhook flow to finalize or release the same slot.
-- Run after the backend's existing video schema bootstrap has created this table.
ALTER TABLE IF EXISTS public.video_booking_holds
  ADD COLUMN IF NOT EXISTS shared_reservation_ref UUID
  REFERENCES public.shared_doctor_slot_reservations(reservation_ref) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS video_booking_holds_shared_reservation_ref_uidx
  ON public.video_booking_holds (shared_reservation_ref)
  WHERE shared_reservation_ref IS NOT NULL;

-- Lets the existing QRPh Edge Function associate its approval request with the
-- reservation reference without changing existing records.
ALTER TABLE IF EXISTS public.appointment_approval_requests
  ADD COLUMN IF NOT EXISTS reservation_ref UUID;

CREATE INDEX IF NOT EXISTS appointment_approval_requests_reservation_ref_idx
  ON public.appointment_approval_requests (reservation_ref)
  WHERE reservation_ref IS NOT NULL;
