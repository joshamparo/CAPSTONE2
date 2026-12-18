CREATE TABLE IF NOT EXISTS public.reception_booking_limits (
  actor_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0)
);
ALTER TABLE public.reception_booking_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reception_booking_limits FROM PUBLIC, anon, authenticated;
