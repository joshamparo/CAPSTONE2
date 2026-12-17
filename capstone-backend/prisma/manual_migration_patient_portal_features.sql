CREATE TABLE IF NOT EXISTS public.patient_portal_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id text NOT NULL,
  event_type text NOT NULL,
  status text,
  scheduled_date text,
  scheduled_time text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patient_portal_events_entry ON public.patient_portal_events(entry_id, id DESC);
ALTER TABLE public.patient_portal_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_portal_events FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.patient_profile_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id),
  requester_auth_id uuid NOT NULL,
  requester_email text NOT NULL,
  proposed jsonb NOT NULL,
  original jsonb NOT NULL,
  app_original jsonb,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_profile_corrections_one_pending
ON public.patient_profile_corrections(patient_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS patient_profile_corrections_queue ON public.patient_profile_corrections(status, created_at DESC);
ALTER TABLE public.patient_profile_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_profile_corrections FROM anon, authenticated;
