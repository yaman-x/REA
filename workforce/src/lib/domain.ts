/**
 * Canonical domain vocabulary.
 *
 * SQLite stores these values as plain strings, so every comparison in the
 * application goes through this module rather than ad-hoc literals.
 */

export const ROLES = {
  EMPLOYEE: "EMPLOYEE",
  MANAGER: "MANAGER",
  ADMIN: "ADMIN",
} as const;
export type Role = (typeof ROLES)[keyof typeof ROLES];

export const EMPLOYEE_STATUSES = {
  ACTIVE: "ACTIVE",
  ON_LEAVE: "ON_LEAVE",
  TERMINATED: "TERMINATED",
} as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[keyof typeof EMPLOYEE_STATUSES];

export const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Active",
  ON_LEAVE: "On leave",
  TERMINATED: "Inactive",
};

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  CONTRACT: "Contract",
  TEMPORARY: "Temporary",
};

export const SHIFT_STATUSES = {
  SCHEDULED: "SCHEDULED",
  CANCELLED: "CANCELLED",
} as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[keyof typeof SHIFT_STATUSES];

/** A shift is "completed" once its absolute end instant has passed. */
export type ShiftLifecycle = "upcoming" | "in_progress" | "completed" | "cancelled";

export const TIME_OFF_STATUSES = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export type TimeOffStatus = (typeof TIME_OFF_STATUSES)[keyof typeof TIME_OFF_STATUSES];

export const TIME_OFF_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** Only a pending request may be withdrawn by its owner. */
export const CANCELLABLE_TIME_OFF = new Set<string>([TIME_OFF_STATUSES.PENDING]);

export const TIME_OFF_ACTIONS = {
  APPROVE: "approve",
  REJECT: "reject",
} as const;
export type TimeOffAction = (typeof TIME_OFF_ACTIONS)[keyof typeof TIME_OFF_ACTIONS];

export const TIME_OFF_EVENTS = {
  SUBMITTED: "SUBMITTED",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export type TimeOffEvent = (typeof TIME_OFF_EVENTS)[keyof typeof TIME_OFF_EVENTS];

export const TIME_OFF_EVENT_LABELS: Record<string, string> = {
  SUBMITTED: "Request submitted",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled by employee",
};

export const TIME_OFF_REVIEW_NOTE_MAX = 500;

/** How strictly availability constrains shift assignments. */
export const AVAILABILITY_ENFORCEMENT = {
  STRICT: "STRICT",
  WARN: "WARN",
  OFF: "OFF",
} as const;
export type AvailabilityEnforcement =
  (typeof AVAILABILITY_ENFORCEMENT)[keyof typeof AVAILABILITY_ENFORCEMENT];

export const AVAILABILITY_ENFORCEMENT_LABELS: Record<string, string> = {
  STRICT: "Block conflicting assignments",
  WARN: "Warn but allow assignments",
  OFF: "Do not check availability",
};

export const AVAILABILITY_ENFORCEMENT_HELP: Record<string, string> = {
  STRICT: "A manager cannot assign a shift that falls outside availability unless they record an override note.",
  WARN: "Conflicts are reported to managers, but assignments are still allowed.",
  OFF: "Availability is stored and shown, but the scheduler ignores it.",
};

export const AVAILABILITY_CHECK_STATUSES = {
  UNCHECKED: "UNCHECKED",
  OK: "OK",
  CONFLICT: "CONFLICT",
  OVERRIDDEN: "OVERRIDDEN",
} as const;
export type AvailabilityCheckStatus =
  (typeof AVAILABILITY_CHECK_STATUSES)[keyof typeof AVAILABILITY_CHECK_STATUSES];

export const AVAILABILITY_STATUS_LABELS: Record<string, string> = {
  UNCHECKED: "Not checked",
  OK: "Available",
  CONFLICT: "Availability conflict",
  OVERRIDDEN: "Manager override",
};

export const SWAP_TYPES = {
  GIVE_AWAY: "GIVE_AWAY",
  DIRECT_EXCHANGE: "DIRECT_EXCHANGE",
  MANAGER_REPLACEMENT: "MANAGER_REPLACEMENT",
} as const;
export type SwapType = (typeof SWAP_TYPES)[keyof typeof SWAP_TYPES];

export const SWAP_TYPE_LABELS: Record<string, string> = {
  GIVE_AWAY: "Give away",
  DIRECT_EXCHANGE: "Direct exchange",
  MANAGER_REPLACEMENT: "Manager replacement",
};

export const SWAP_EVENTS = {
  SUBMITTED: "SUBMITTED",
  ACCEPTED: "ACCEPTED",
  DECLINED: "DECLINED",
  CANCELLED: "CANCELLED",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
} as const;
export type SwapEvent = (typeof SWAP_EVENTS)[keyof typeof SWAP_EVENTS];

export const SWAP_EVENT_LABELS: Record<string, string> = {
  SUBMITTED: "Request submitted",
  ACCEPTED: "Replacement accepted",
  DECLINED: "Replacement declined",
  CANCELLED: "Request cancelled",
  APPROVED: "Manager approved and reassigned",
  REJECTED: "Manager rejected",
};

export const SWAP_STATUSES = {
  PENDING: "PENDING",
  ACCEPTED: "ACCEPTED",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export type SwapStatus = (typeof SWAP_STATUSES)[keyof typeof SWAP_STATUSES];

export const SWAP_STATUS_LABELS: Record<string, string> = {
  PENDING: "Awaiting response",
  ACCEPTED: "Awaiting manager",
  APPROVED: "Approved — completed",
  REJECTED: "Declined",
  CANCELLED: "Cancelled",
};

/** Approved requests have already reassigned the shift. */
export const COMPLETED_SWAP_STATUSES = new Set<string>([SWAP_STATUSES.APPROVED]);
export const OPEN_SWAP_STATUSES = [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] as const;

export const CANCELLABLE_SWAP = new Set<string>([SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED]);

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

/** Display state of one scheduled shift or attendance session. */
export const ATTENDANCE_STATUSES = {
  SCHEDULED: "SCHEDULED",
  NOT_CLOCKED_IN: "NOT_CLOCKED_IN",
  ON_TIME: "ON_TIME",
  LATE: "LATE",
  WORKING: "WORKING",
  ON_BREAK: "ON_BREAK",
  CLOCKED_OUT: "CLOCKED_OUT",
  EARLY_DEPARTURE: "EARLY_DEPARTURE",
  MISSED_CLOCK_IN: "MISSED_CLOCK_IN",
  MISSING_CLOCK_OUT: "MISSING_CLOCK_OUT",
  ABSENT: "ABSENT",
  PENDING_CORRECTION: "PENDING_CORRECTION",
  CORRECTED: "CORRECTED",
  TIME_OFF: "TIME_OFF",
  CANCELLED: "CANCELLED",
} as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[keyof typeof ATTENDANCE_STATUSES];

export const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  SCHEDULED: "Scheduled",
  NOT_CLOCKED_IN: "Not clocked in",
  ON_TIME: "On time",
  LATE: "Late arrival",
  WORKING: "Currently working",
  ON_BREAK: "On break",
  CLOCKED_OUT: "Clocked out",
  EARLY_DEPARTURE: "Early departure",
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSING_CLOCK_OUT: "Missing clock-out",
  ABSENT: "Absent",
  PENDING_CORRECTION: "Pending correction",
  CORRECTED: "Corrected",
  TIME_OFF: "Approved time off",
  CANCELLED: "Shift cancelled",
};

/** Statuses a manager should look at. */
export const ATTENDANCE_EXCEPTION_STATUSES = new Set<string>([
  ATTENDANCE_STATUSES.LATE,
  ATTENDANCE_STATUSES.EARLY_DEPARTURE,
  ATTENDANCE_STATUSES.MISSED_CLOCK_IN,
  ATTENDANCE_STATUSES.MISSING_CLOCK_OUT,
  ATTENDANCE_STATUSES.ABSENT,
  ATTENDANCE_STATUSES.NOT_CLOCKED_IN,
  ATTENDANCE_STATUSES.PENDING_CORRECTION,
]);

export const BREAK_TYPES = {
  PAID: "paid",
  UNPAID: "unpaid",
} as const;

export const ATTENDANCE_SOURCES = {
  WEB: "WEB",
  KIOSK: "KIOSK",
  IMPORT: "IMPORT",
  CORRECTION: "CORRECTION",
} as const;

export const ATTENDANCE_VERIFICATION_MODES = {
  NONE: "NONE",
  LOCATION: "LOCATION",
} as const;
export type AttendanceVerificationMode =
  (typeof ATTENDANCE_VERIFICATION_MODES)[keyof typeof ATTENDANCE_VERIFICATION_MODES];

export const ATTENDANCE_VERIFICATION_LABELS: Record<string, string> = {
  NONE: "No location check",
  LOCATION: "Employee selects their work location",
};

export const ATTENDANCE_VERIFICATION_HELP: Record<string, string> = {
  NONE: "Clock and break actions only need the signed-in employee. No location data is collected.",
  LOCATION: "The employee chooses one of their assigned locations when clocking in. The server rejects locations they are not assigned to. GPS is never requested.",
};

export const CORRECTION_FIELDS = {
  CLOCK_IN: "CLOCK_IN",
  CLOCK_OUT: "CLOCK_OUT",
  BREAK_START: "BREAK_START",
  BREAK_END: "BREAK_END",
} as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[keyof typeof CORRECTION_FIELDS];

export const CORRECTION_FIELD_LABELS: Record<string, string> = {
  CLOCK_IN: "Clock-in time",
  CLOCK_OUT: "Clock-out time",
  BREAK_START: "Break start time",
  BREAK_END: "Break end time",
};

export const CORRECTION_REASONS = {
  FORGOT_PUNCH: "FORGOT_PUNCH",
  WRONG_TIME: "WRONG_TIME",
  SYSTEM_ERROR: "SYSTEM_ERROR",
  OTHER: "OTHER",
} as const;
export type CorrectionReason = (typeof CORRECTION_REASONS)[keyof typeof CORRECTION_REASONS];

export const CORRECTION_REASON_LABELS: Record<string, string> = {
  FORGOT_PUNCH: "I forgot to record the punch",
  WRONG_TIME: "The recorded time is wrong",
  SYSTEM_ERROR: "The app or terminal did not work",
  OTHER: "Other reason",
};

export const CORRECTION_STATUSES = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[keyof typeof CORRECTION_STATUSES];

export const CORRECTION_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

export const CORRECTION_EVENTS = {
  SUBMITTED: "SUBMITTED",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
} as const;

export const CORRECTION_EVENT_LABELS: Record<string, string> = {
  SUBMITTED: "Correction requested",
  APPROVED: "Correction approved and applied",
  REJECTED: "Correction rejected",
};

export const CORRECTION_NOTE_MAX = 500;

/** Defaults used only when an organization has no attendance policy row yet. */
export const ATTENDANCE_POLICY_DEFAULTS = {
  earlyClockInMinutes: 15,
  graceMinutes: 5,
  earlyDepartureGraceMinutes: 5,
  missedClockInMinutes: 45,
  missingClockOutMinutes: 90,
  absenceAfterMinutes: 240,
  verificationMode: ATTENDANCE_VERIFICATION_MODES.NONE,
} as const;

export const NOTIFICATION_TYPES = {
  SHIFT_ASSIGNED: "SHIFT_ASSIGNED",
  SCHEDULE_PUBLISHED: "SCHEDULE_PUBLISHED",
  SHIFT_CHANGED: "SHIFT_CHANGED",
  SHIFT_CANCELLED: "SHIFT_CANCELLED",
  TIME_OFF_APPROVED: "TIME_OFF_APPROVED",
  TIME_OFF_REJECTED: "TIME_OFF_REJECTED",
  SWAP_UPDATE: "SWAP_UPDATE",
  ANNOUNCEMENT: "ANNOUNCEMENT",
  ATTENDANCE: "ATTENDANCE",
  ATTENDANCE_CLOCK_IN: "ATTENDANCE_CLOCK_IN",
  ATTENDANCE_CLOCK_OUT: "ATTENDANCE_CLOCK_OUT",
  ATTENDANCE_CORRECTION: "ATTENDANCE_CORRECTION",
  ATTENDANCE_EXCEPTION: "ATTENDANCE_EXCEPTION",
  TIMESHEET_APPROVED: "TIMESHEET_APPROVED",
  TIMESHEET_REJECTED: "TIMESHEET_REJECTED",
  TIMESHEET_FLAGGED: "TIMESHEET_FLAGGED",
  SHIFT_REMINDER: "SHIFT_REMINDER",
  ATTENDANCE_LATE: "ATTENDANCE_LATE",
  ATTENDANCE_MISSING_CLOCK_OUT: "ATTENDANCE_MISSING_CLOCK_OUT",
  TIME_OFF_SUBMITTED: "TIME_OFF_SUBMITTED",
  SWAP_REQUESTED: "SWAP_REQUESTED",
} as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  SHIFT_ASSIGNED: "Shift assigned",
  SCHEDULE_PUBLISHED: "Schedule published",
  SHIFT_CHANGED: "Shift changed",
  SHIFT_CANCELLED: "Shift cancelled",
  TIME_OFF_APPROVED: "Time off approved",
  TIME_OFF_REJECTED: "Time off rejected",
  SWAP_UPDATE: "Shift swap",
  ANNOUNCEMENT: "Announcement",
  ATTENDANCE: "Attendance",
  ATTENDANCE_CLOCK_IN: "Clocked in",
  ATTENDANCE_CLOCK_OUT: "Clocked out",
  ATTENDANCE_CORRECTION: "Attendance correction",
  ATTENDANCE_EXCEPTION: "Attendance alert",
  TIMESHEET_APPROVED: "Timesheet approved",
  TIMESHEET_REJECTED: "Timesheet rejected",
  TIMESHEET_FLAGGED: "Timesheet flag",
  SHIFT_REMINDER: "Shift reminder",
  ATTENDANCE_LATE: "Late clock-in",
  ATTENDANCE_MISSING_CLOCK_OUT: "Missing clock-out",
  TIME_OFF_SUBMITTED: "Time-off request",
  SWAP_REQUESTED: "Swap request",
};

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Business weeks run Monday → Sunday throughout the platform. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const DISPLAY_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "Europe/London",
  "Europe/Berlin",
  "Australia/Sydney",
] as const;

export const TIME_OFF_NOTE_MAX = 500;

export function shiftLifecycle(
  shift: { startAt: Date; endAt: Date; status: string },
  now: Date,
): ShiftLifecycle {
  if (shift.status === SHIFT_STATUSES.CANCELLED) return "cancelled";
  if (shift.endAt.getTime() <= now.getTime()) return "completed";
  if (shift.startAt.getTime() <= now.getTime()) return "in_progress";
  return "upcoming";
}

export const LIFECYCLE_LABELS: Record<ShiftLifecycle, string> = {
  upcoming: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};
