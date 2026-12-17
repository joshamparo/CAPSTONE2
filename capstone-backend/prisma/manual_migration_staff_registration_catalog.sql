CREATE TABLE IF NOT EXISTS public.staff_registration_roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
 access_template text NOT NULL CHECK (access_template IN ('doctor','nurse','pharmacist','staff','cashier','doctor_secretary','medtech','radiographer','ecg_operator','physical_therapist')),
 created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_registration_roles_name ON public.staff_registration_roles(lower(name));
CREATE TABLE IF NOT EXISTS public.staff_registration_specializations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role_key text NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
 access_template text NOT NULL CHECK (access_template IN ('doctor','nurse','pharmacist','staff','cashier','doctor_secretary','medtech','radiographer','ecg_operator','physical_therapist')),
 routing_department text,
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_registration_specializations_name ON public.staff_registration_specializations(role_key,lower(name));
CREATE TABLE IF NOT EXISTS public.staff_registration_assignments (
 account_kind text NOT NULL CHECK (account_kind IN ('staff','nurses','doctors','accounts')),
 account_id text NOT NULL, role_key text NOT NULL, role_name text NOT NULL,
 specialization text NOT NULL, access_template text NOT NULL,
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_kind,account_id)
);
ALTER TABLE public.staff_registration_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_registration_specializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_registration_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_registration_roles,public.staff_registration_specializations,public.staff_registration_assignments FROM PUBLIC,anon,authenticated;
