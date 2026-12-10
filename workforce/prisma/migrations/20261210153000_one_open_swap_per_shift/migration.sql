-- Audit hardening: the "already has an open request" check in the API is a
-- read-then-write. Two simultaneous requests for the same shift could both
-- create an open row. These partial unique indexes make the database the guard.

CREATE UNIQUE INDEX "ShiftSwapRequest_one_open_per_shift"
  ON "ShiftSwapRequest" ("shiftId")
  WHERE "status" IN ('PENDING', 'ACCEPTED');

CREATE UNIQUE INDEX "ShiftSwapRequest_one_open_per_exchange"
  ON "ShiftSwapRequest" ("exchangeShiftId")
  WHERE "status" IN ('PENDING', 'ACCEPTED') AND "exchangeShiftId" IS NOT NULL;
