import type { Metadata } from "next";
import Link from "next/link";

import { TimesheetStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { PayPeriodForm } from "@/components/PayPeriodForm";
import { PeriodStatusButton, RecalculateButton } from "@/components/TimesheetActions";
import { TimesheetPolicyForm } from "@/components/TimesheetPolicyForm";
import { ChartIcon, ClockIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { getManagerTimesheets, listOvertimePolicies } from "@/lib/timesheet-service";
import {
  BREAK_DEDUCTION_RULE_LABELS,
  OVERNIGHT_RULE_LABELS,
  ROUNDING_RULE_LABELS,
  TIMESHEET_STATUSES,
} from "@/lib/timesheet";
import { formatDuration, formatISODateMedium, formatISODateShort } from "@/lib/time";

export const metadata: Metadata = { title: "Timesheets" };

const STATUS_TABS = [
  { key: "", label: "All" },
  { key: TIMESHEET_STATUSES.DRAFT, label: "Draft" },
  { key: TIMESHEET_STATUSES.PENDING_REVIEW, label: "Pending review" },
  { key: TIMESHEET_STATUSES.APPROVED, label: "Approved" },
  { key: TIMESHEET_STATUSES.REJECTED, label: "Rejected" },
];

export default async function ManagerTimesheetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireManager("/app/manage/timesheets");
  const params = await searchParams;

  const [data, policies] = await Promise.all([
    getManagerTimesheets(session, {
      payPeriodId: params.payPeriodId,
      employeeId: params.employeeId,
      status: params.status,
    }),
    listOvertimePolicies(session),
  ]);

  const period = data.selectedPeriod;
  const exportHref = period
    ? `/api/manage/timesheets/export?payPeriodId=${period.id}&format=csv`
    : undefined;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Timesheets</h1>
          <p className="page-subtitle">
            Calculated hours for {session.organizationName}. Review, correct, approve and export.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8, alignItems: "flex-start" }}>
          {period ? <RecalculateButton payPeriodId={period.id} closed={period.status === "CLOSED"} /> : null}
          {exportHref ? (
            <a href={exportHref} className="button button-secondary button-sm">
              Export approved CSV
            </a>
          ) : null}
        </div>
      </div>

      <ManagerTabs />

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Pending review</p>
          <p className="stat-value">{data.summary.pending}</p>
          <p className="stat-hint">{data.summary.drafts} drafts not yet reviewed</p>
        </div>
        <div className="stat">
          <p className="stat-label">Approved</p>
          <p className="stat-value">{data.summary.approved}</p>
          <p className="stat-hint">{data.summary.rejected} rejected</p>
        </div>
        <div className="stat">
          <p className="stat-label">Exceptions</p>
          <p className="stat-value">{data.summary.missing}</p>
          <p className="stat-hint">missing clock-out · {data.summary.flagged} employee flags</p>
        </div>
        <div className="stat">
          <p className="stat-label">Regular / overtime</p>
          <p className="stat-value" style={{ fontSize: 22 }}>
            {formatDuration(data.summary.totalRegularMinutes)}
          </p>
          <p className="stat-hint">{formatDuration(data.summary.totalOvertimeMinutes)} overtime</p>
        </div>
      </div>

      <section className="card" aria-labelledby="queue-heading">
        <div className="card-body stack">
          <div>
            <h2 className="card-title" id="queue-heading">
              Pay period
            </h2>
            <p className="card-subtitle">
              Filter the queue. Closing a period blocks edits and recalculation until it is reopened.
            </p>
          </div>

          <form method="get" className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor="payPeriodId">
                Pay period
              </label>
              <select id="payPeriodId" name="payPeriodId" className="input" defaultValue={period?.id ?? ""}>
                {data.periods.map((row) => (
                  <option key={row.id} value={row.id}>
                    {formatISODateMedium(row.startDate)} – {formatISODateMedium(row.endDate)}
                    {row.status === "CLOSED" ? " (closed)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor="employeeId">
                Employee
              </label>
              <select id="employeeId" name="employeeId" className="input" defaultValue={params.employeeId ?? ""}>
                <option value="">All employees</option>
                {data.employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.firstName} {employee.lastName} ({employee.employeeCode})
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor="status">
                Status
              </label>
              <select id="status" name="status" className="input" defaultValue={params.status ?? ""}>
                {STATUS_TABS.map((tab) => (
                  <option key={tab.key} value={tab.key}>
                    {tab.label}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="button button-primary button-sm">
              Apply
            </button>
            {period ? <PeriodStatusButton payPeriodId={period.id} status={period.status} /> : null}
          </form>

          {!period ? (
            <EmptyState
              icon={<ChartIcon />}
              title="No pay period yet"
              text="Create a pay period below, then recalculate from attendance."
            />
          ) : period.status === "CLOSED" ? (
            <p className="inline-note">This pay period is closed. Reopen it to edit or recalculate entries.</p>
          ) : null}
        </div>
      </section>

      {period ? (
        <section className="card" aria-labelledby="entries-heading">
          <div className="card-body stack">
            <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
              <div>
                <h2 className="card-title" id="entries-heading">
                  Entries
                </h2>
                <p className="card-subtitle">
                  {formatISODateMedium(period.startDate)} – {formatISODateMedium(period.endDate)} ·{" "}
                  {data.entries.length} row{data.entries.length === 1 ? "" : "s"}
                </p>
              </div>
              <Link href="/app/manage/attendance" className="button button-ghost button-sm">
                Open attendance
              </Link>
            </div>

            {data.entries.length === 0 ? (
              <EmptyState
                icon={<ClockIcon />}
                title="No timesheet entries"
                text="Press “Recalculate from attendance” to build entries for this period."
              />
            ) : (
              <div className="stack-sm">
                {data.entries.map((entry) => (
                  <Link
                    key={entry.id}
                    href={`/app/manage/timesheets/${entry.id}`}
                    className="card"
                    style={{ boxShadow: "none", textDecoration: "none", color: "inherit" }}
                  >
                    <div className="card-body stack-sm">
                      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                        <div>
                          <p className="card-title" style={{ fontSize: 15 }}>
                            {entry.employee.firstName} {entry.employee.lastName} ·{" "}
                            {formatISODateShort(entry.businessDate)}
                          </p>
                          <p className="card-subtitle">
                            Regular {formatDuration(entry.regularMinutes)} · OT{" "}
                            {formatDuration(entry.overtimeMinutes)} · Break{" "}
                            {formatDuration(entry.breakMinutesDeducted)} · v{entry.calculationVersion}
                          </p>
                        </div>
                        <TimesheetStatusBadge status={entry.status} />
                      </div>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {entry.missingPunchFlag ? <span className="badge badge-danger">Missing clock-out</span> : null}
                        {entry.longGapFlag ? <span className="badge badge-warning">Long gap</span> : null}
                        {entry.employeeFlagNote ? <span className="badge badge-info">Employee flag</span> : null}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      <div className="dashboard-grid">
        <section className="card" aria-labelledby="period-create-heading">
          <div className="card-body stack">
            <div>
              <h2 className="card-title" id="period-create-heading">
                New pay period
              </h2>
              <p className="card-subtitle">Dates are inclusive and use the organization timezone.</p>
            </div>
            <PayPeriodForm />
          </div>
        </section>

        <section className="card" aria-labelledby="policy-heading">
          <div className="card-body stack">
            <div>
              <h2 className="card-title" id="policy-heading">
                Overtime policy versions
              </h2>
              <p className="card-subtitle">
                Each entry stores the policy version it used, so a mid-period change stays traceable.
              </p>
            </div>

            {policies.length > 0 ? (
              <div className="stack-sm">
                {policies.map((policy) => (
                  <div key={policy.id} className="stack-sm" style={{ borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                    <p className="card-title" style={{ fontSize: 14 }}>
                      {policy.name}
                    </p>
                    <p className="tiny muted">
                      From {policy.effectiveFrom.toISOString().slice(0, 10)}
                      {policy.effectiveTo ? ` to ${policy.effectiveTo.toISOString().slice(0, 10)}` : ""} ·{" "}
                      {policy.dailyThresholdMinutes != null
                        ? `${(policy.dailyThresholdMinutes / 60).toFixed(2).replace(/\.00$/, "")}h daily`
                        : "no daily threshold"}{" "}
                      ·{" "}
                      {policy.weeklyThresholdMinutes != null
                        ? `${(policy.weeklyThresholdMinutes / 60).toFixed(2).replace(/\.00$/, "")}h weekly`
                        : "no weekly threshold"}{" "}
                      · ×{policy.multiplier}
                    </p>
                    <p className="tiny muted">
                      {ROUNDING_RULE_LABELS[policy.roundingRule]} · {policy.graceMinutes} min grace ·{" "}
                      {BREAK_DEDUCTION_RULE_LABELS[policy.breakDeductionRule]} ·{" "}
                      {OVERNIGHT_RULE_LABELS[policy.overnightBusinessDateRule]}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="inline-note">No policy yet. Create one before calculating timesheets.</p>
            )}

            <details>
              <summary className="button button-secondary button-sm" style={{ display: "inline-flex" }}>
                Add a policy version
              </summary>
              <div style={{ marginTop: 12 }}>
                <TimesheetPolicyForm />
              </div>
            </details>
          </div>
        </section>
      </div>
    </div>
  );
}
