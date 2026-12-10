-- Phase 15 follow-up: the database, not the API, guarantees that one employee
-- cannot hold two scheduled shifts that overlap in time.
--
-- Prisma stores DateTime as TIMESTAMP(3) holding UTC instants, so `tsrange`
-- (timestamp without time zone) is the correct, IMMUTABLE span type here.
-- `tstzrange` would need a STABLE timestamp-to-timestamptz cast and PostgreSQL
-- rejects it in an index expression.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Shift"
  ADD CONSTRAINT "shift_employee_no_overlap"
  EXCLUDE USING gist (
    "employeeId" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  ) WHERE (status = 'SCHEDULED');

ALTER TABLE "Shift"
  ADD CONSTRAINT "shift_ends_after_start"
  CHECK ("endAt" > "startAt");
