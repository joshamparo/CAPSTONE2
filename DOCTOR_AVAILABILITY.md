# Doctor availability

Weekly clinic hours are the only schedule source. Admin selects a doctor and edits
one schedule shared by onsite and online consultations. Doctor Secretary manages
the same schedule for their linked doctor. Both consultation types consume the same
slot capacity. The existing `onsite` database key stores these shared hours; booking
records retain their actual consultation mode. Days without hours are unavailable.

## Safeguards

- Strict day, time, duration, capacity and boolean validation. A full slot must fit.
- Overlap prevention within the shared schedule; different doctors may
  use the same hours. Adjacent windows are allowed.
- Per-doctor database locks serialize schedule saves. Original rule IDs prevent
  an old browser tab from overwriting a newer save.
- Future appointments, pending requests and active video payment holds are checked
  before replacing hours. Conflicting saves return a date/time without patient data.
- Schedule changes and their before/after values are logged in the same transaction.
- Doctor/secretary permissions are resolved from authenticated identity.
- Database triggers apply schedule checks to new/rescheduled bookings, including
  direct app writes. Existing bookings and status-only changes are preserved.
- Availability includes appointments and pending requests. Failed reads do not
  advertise an empty booking list as free slots. Manila time controls past slots.

## Retired overrides

Blocked dates, weekly day-off overrides and date-specific windows are removed from
the web editors. Old authenticated read URLs return empty compatibility responses;
old mutation URLs return HTTP 410. The legacy tables remain for older app reads.

`manual_migration_weekly_doctor_schedule.sql` archives override records into an
access-restricted table, clears the live overrides, and rejects new override writes.
It does not delete or reschedule appointments. Apply explicitly with
`node scripts/apply-weekly-doctor-schedule.js`; the ordinary schema bootstrap skips
DML migrations. The application script records the migration checksum.

The mobile app's existing availability and booking URLs are retained. Its legacy
blocked-date reads see no active blocks after migration. Native app source/build
is not modified. Physical therapist video bookings retain their separate existing
configuration because their accounts are not in the doctors schedule table.

## Rollout

Deploy only the reviewed production snapshots; the working branch contains separate
shared-booking experiments. Apply the archive/guard migration, deploy the backend,
then promote the matching frontend. No weekly hours are fabricated. The corrective
`manual_migration_unified_doctor_hours.sql` makes both consultation types use existing
clinic hours; apply with `node scripts/apply-unified-doctor-hours.js`. Superseded
per-mode rows are archived. There is no separate teleconsult setup.

Validation for this change: syntax/JSX parsing and production build. Automated tests
and a real patient payment or staff login walkthrough are not included.
