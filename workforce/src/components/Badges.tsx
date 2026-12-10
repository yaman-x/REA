import {
  ATTENDANCE_STATUS_LABELS,
  AVAILABILITY_STATUS_LABELS,
  CORRECTION_STATUS_LABELS,
  LIFECYCLE_LABELS,
  SWAP_STATUS_LABELS,
  TIME_OFF_STATUS_LABELS,
  type ShiftLifecycle,
} from "@/lib/domain";
import { TIMESHEET_STATUS_LABELS } from "@/lib/timesheet";

const TIMESHEET_CLASS: Record<string, string> = {
  DRAFT: "badge",
  PENDING_REVIEW: "badge badge-warning",
  APPROVED: "badge badge-success",
  REJECTED: "badge badge-danger",
};

export function TimesheetStatusBadge({ status }: { status: string }) {
  return (
    <span className={TIMESHEET_CLASS[status] ?? "badge"}>
      {TIMESHEET_STATUS_LABELS[status] ?? status}
    </span>
  );
}

const LIFECYCLE_CLASS: Record<ShiftLifecycle, string> = {
  upcoming: "badge badge-primary",
  in_progress: "badge badge-success",
  completed: "badge",
  cancelled: "badge badge-danger",
};

export function ShiftStatusBadge({ lifecycle }: { lifecycle: ShiftLifecycle }) {
  return (
    <span className={LIFECYCLE_CLASS[lifecycle]}>
      {lifecycle === "in_progress" ? <span className="badge-dot" /> : null}
      {LIFECYCLE_LABELS[lifecycle]}
    </span>
  );
}

const REQUEST_CLASS: Record<string, string> = {
  PENDING: "badge badge-warning",
  APPROVED: "badge badge-success",
  ACCEPTED: "badge badge-info",
  REJECTED: "badge badge-danger",
  CANCELLED: "badge",
};

export function TimeOffStatusBadge({ status }: { status: string }) {
  return (
    <span className={REQUEST_CLASS[status] ?? "badge"}>{TIME_OFF_STATUS_LABELS[status] ?? status}</span>
  );
}

export function SwapStatusBadge({ status }: { status: string }) {
  return <span className={REQUEST_CLASS[status] ?? "badge"}>{SWAP_STATUS_LABELS[status] ?? status}</span>;
}

const AVAILABILITY_CLASS: Record<string, string> = {
  OK: "badge badge-success",
  CONFLICT: "badge badge-danger",
  OVERRIDDEN: "badge badge-warning",
  UNCHECKED: "badge",
};

const ATTENDANCE_CLASS: Record<string, string> = {
  SCHEDULED: "badge",
  NOT_CLOCKED_IN: "badge badge-warning",
  ON_TIME: "badge badge-success",
  LATE: "badge badge-warning",
  WORKING: "badge badge-success",
  ON_BREAK: "badge badge-info",
  CLOCKED_OUT: "badge",
  EARLY_DEPARTURE: "badge badge-warning",
  MISSED_CLOCK_IN: "badge badge-danger",
  MISSING_CLOCK_OUT: "badge badge-danger",
  ABSENT: "badge badge-danger",
  PENDING_CORRECTION: "badge badge-info",
  CORRECTED: "badge badge-primary",
  TIME_OFF: "badge badge-info",
  CANCELLED: "badge",
};

export function AttendanceStatusBadge({ status }: { status: string }) {
  return (
    <span className={ATTENDANCE_CLASS[status] ?? "badge"}>
      {status === "WORKING" || status === "ON_BREAK" ? <span className="badge-dot" /> : null}
      {ATTENDANCE_STATUS_LABELS[status] ?? status}
    </span>
  );
}

const CORRECTION_CLASS: Record<string, string> = {
  PENDING: "badge badge-warning",
  APPROVED: "badge badge-success",
  REJECTED: "badge badge-danger",
  CANCELLED: "badge",
};

export function CorrectionStatusBadge({ status }: { status: string }) {
  return (
    <span className={CORRECTION_CLASS[status] ?? "badge"}>
      {CORRECTION_STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function AvailabilityStatusBadge({ status }: { status: string }) {
  return (
    <span className={AVAILABILITY_CLASS[status] ?? "badge"}>
      {AVAILABILITY_STATUS_LABELS[status] ?? status}
    </span>
  );
}
