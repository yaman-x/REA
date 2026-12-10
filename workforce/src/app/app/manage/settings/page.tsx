import type { Metadata } from "next";

import { ManagerTabs } from "@/components/ManagerTabs";
import { SchedulingPolicyForm } from "@/components/SchedulingPolicyForm";
import { InfoIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { getSchedulingPolicy } from "@/lib/queries";

export const metadata: Metadata = { title: "Scheduling Rules" };

export default async function ManagerSettingsPage() {
  const session = await requireManager("/app/manage/settings");
  const policy = await getSchedulingPolicy(session.employee.organizationId);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Scheduling rules</h1>
          <p className="page-subtitle">How availability and approved leave constrain assignments.</p>
        </div>
      </div>

      <ManagerTabs />

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Availability policy</h2>
            <p className="card-subtitle">Applies to every shift check in {session.organizationName}</p>
          </div>
        </div>
        <div className="card-body">
          <SchedulingPolicyForm
            policy={{
              availabilityEnforcement: policy.availabilityEnforcement,
              allowOverride: policy.allowOverride,
              requireOverrideNote: policy.requireOverrideNote,
              timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
              minimumStaffPerDay: policy.minimumStaffPerDay,
              minimumRestMinutes: policy.minimumRestMinutes,
              maxWeeklyMinutes: policy.maxWeeklyMinutes,
            }}
          />
        </div>
      </section>

      <div className="alert alert-info">
        <InfoIcon />
        <span>
          These rules are stored per organization. A company with several locations can therefore use different
          enforcement settings by using a separate organization. Changes apply to the next shift check; existing
          override notes stay valid only until the employee&apos;s availability changes.
        </span>
      </div>
    </div>
  );
}
