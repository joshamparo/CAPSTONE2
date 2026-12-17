# Staff registration catalog

Admin → Register Staff now loads roles and specializations from `/api/staff-registration-options`. Existing dropdown options remain built in; additions are stored in the shared database.

- **Add role:** name plus an explicit existing staff access template. No patient or administrator access templates are offered. A new role starts without specializations; add one before registering a staff member.
- **Add specialization:** scoped to the selected role. Custom roles inherit their fixed template. The existing Office Staff and Clinical Staff groups retain specialization-based access selection, so additions to those two groups require an explicit compatible template.
- **Nursing:** added specializations must choose an existing nursing department. The operational nurse fields retain that department so the existing department restrictions and queue continue to work. The custom specialization is retained as registration metadata.
- **Doctor Secretary:** registration still requires a valid linked doctor.
- **Medical roles:** doctor, nurse, and pharmacist templates retain license validation. Medicine doctors retain department selection.

Names are normalized and checked for duplicates. Database uniqueness plus a transaction advisory lock handles concurrent additions. Creation endpoints require an active authenticated administrator session, are rate limited, and record the creator and creation time. Direct Supabase anonymous/authenticated access is revoked and RLS is enabled.

New role names are display classifications, not authentication roles. Staff registration sends a catalog ID; the backend resolves and verifies its specialization and canonical access template. Account creation and classification assignment commit together. Login tokens and dashboard routing continue to use the existing canonical role. New role/specialization labels appear in Staff Records. Existing staff roles are not migrated.

Mappings are immutable through this feature. It does not add role renaming, deletion, permission editing, or migration of existing staff accounts. The existing dedicated account-role workflow remains responsible for role changes.

Deploy `manual_migration_staff_registration_catalog.sql` before exposing the frontend. The migration contains only schema changes and is automatically applied by the existing backend schema bootstrap. Deploy the backend first, then promote the frontend. No mobile authentication protocol change is required.
