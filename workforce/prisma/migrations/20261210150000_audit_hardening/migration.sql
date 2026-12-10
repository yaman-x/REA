-- Audit hardening: the application checks below were read-then-write and could
-- both pass under concurrent requests. These partial unique indexes make the
-- database the real guard.

-- One open (not clocked out) attendance session per employee.
CREATE UNIQUE INDEX "AttendanceRecord_one_open_per_employee"
  ON "AttendanceRecord" ("employeeId")
  WHERE "clockOutAt" IS NULL;

-- One active (not ended) break per attendance session.
CREATE UNIQUE INDEX "AttendanceBreak_one_active_per_session"
  ON "AttendanceBreak" ("attendanceId")
  WHERE "endedAt" IS NULL;
