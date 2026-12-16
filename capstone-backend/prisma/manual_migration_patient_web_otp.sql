CREATE TABLE IF NOT EXISTS public.patient_web_otp (
  auth_user_id uuid PRIMARY KEY,
  challenge_id uuid NOT NULL UNIQUE,
  patient_id uuid NOT NULL,
  auth_session_id uuid NOT NULL,
  email text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  resend_after timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  sends integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  consumed_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.patient_web_sessions (
  token_hash text PRIMARY KEY,
  patient_id uuid NOT NULL,
  auth_user_id uuid NOT NULL,
  auth_session_id uuid NOT NULL,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patient_web_sessions_expiry ON public.patient_web_sessions (expires_at);
ALTER TABLE public.patient_web_otp ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_web_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_web_otp, public.patient_web_sessions FROM anon, authenticated;
