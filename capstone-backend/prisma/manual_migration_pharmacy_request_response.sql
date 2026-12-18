-- Extend the existing request workflow; preserve all historical requests.
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS requested_by_email text;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS response_note text;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS responded_by text;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS responded_at timestamptz;
CREATE INDEX IF NOT EXISTS requests_requester_email_created_idx ON public.requests(requested_by_email, created_at DESC);

-- Preserve any existing accepted statuses while allowing the pharmacy response.
DO $$
DECLARE existing record;
BEGIN
  FOR existing IN
    SELECT conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid = 'public.requests'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ~* '\mstatus\M'
  LOOP
    IF position('Out of Stock' in existing.definition) = 0 THEN
      EXECUTE format('ALTER TABLE public.requests DROP CONSTRAINT %I', existing.conname);
      EXECUTE format('ALTER TABLE public.requests ADD CONSTRAINT %I CHECK (status IN (''Processing'', ''Out of Stock'') OR %s)%s',
        existing.conname, regexp_replace(substring(existing.definition from 7), '\s+NOT VALID$', '', 'i'),
        CASE WHEN existing.definition ~* '\s+NOT VALID$' THEN ' NOT VALID' ELSE '' END);
    END IF;
  END LOOP;
END $$;
