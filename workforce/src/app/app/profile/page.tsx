import type { Metadata } from "next";

import { LogoutButton } from "@/components/LogoutButton";
import { ProfileForm } from "@/components/ProfileForm";
import { BuildingIcon, InfoIcon, MapPinIcon } from "@/components/icons";
import { employeeDisplayName, employeeInitials, requireEmployee } from "@/lib/auth";
import { EMPLOYEE_STATUS_LABELS, EMPLOYMENT_TYPE_LABELS } from "@/lib/domain";
import { formatISODateMedium } from "@/lib/time";

export const metadata: Metadata = { title: "My Profile" };

export default async function ProfilePage() {
  const session = await requireEmployee("/app/profile");
  const { employee } = session;

  const name = employeeDisplayName(employee);
  const locationTimezone =
    employee.primaryLocation?.timezone ?? employee.organization.timezone;
  const hireDate = employee.hireDate
    ? formatISODateMedium(employee.hireDate.toISOString().slice(0, 10))
    : "—";

  const locations = employee.locations
    .map((entry) => ({
      id: entry.locationId,
      name: entry.location.name,
      isPrimary: entry.isPrimary || entry.locationId === employee.primaryLocationId,
    }))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));

  return (
    <div className="page">
      <section className="profile-hero">
        <span className="avatar" aria-hidden>
          {employeeInitials(employee)}
        </span>
        <div>
          <h1>{name}</h1>
          <p>
            {employee.position?.name ?? "Team member"}
            {employee.department ? ` · ${employee.department.name}` : ""}
          </p>
        </div>
        <div className="profile-chips">
          <span className="badge">{EMPLOYMENT_TYPE_LABELS[employee.employmentType] ?? employee.employmentType}</span>
          <span className="badge">{EMPLOYEE_STATUS_LABELS[employee.status] ?? employee.status}</span>
          <span className="badge">{employee.employeeCode}</span>
        </div>
      </section>

      <section className="card" aria-labelledby="employment-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="employment-heading">
              Employment information
            </h2>
            <p className="card-subtitle">Maintained by your organization</p>
          </div>
          <BuildingIcon style={{ width: 18, height: 18, color: "var(--text-faint)" }} />
        </div>
        <div className="card-body">
          <dl className="detail-list">
            <div className="detail-row">
              <dt>Organization</dt>
              <dd>{employee.organization.name}</dd>
            </div>
            <div className="detail-row">
              <dt>Employee ID</dt>
              <dd>{employee.employeeCode}</dd>
            </div>
            <div className="detail-row">
              <dt>Primary location</dt>
              <dd>{employee.primaryLocation?.name ?? "—"}</dd>
            </div>
            {locations.length > 1 ? (
              <div className="detail-row">
                <dt>Authorized locations</dt>
                <dd>
                  {locations.map((location, index) => (
                    <span key={location.id}>
                      {index > 0 ? ", " : ""}
                      {location.name}
                      {location.isPrimary ? " (primary)" : ""}
                    </span>
                  ))}
                </dd>
              </div>
            ) : null}
            <div className="detail-row">
              <dt>Department</dt>
              <dd>{employee.department?.name ?? "—"}</dd>
            </div>
            <div className="detail-row">
              <dt>Position</dt>
              <dd>{employee.position?.name ?? "—"}</dd>
            </div>
            <div className="detail-row">
              <dt>Employment type</dt>
              <dd>{EMPLOYMENT_TYPE_LABELS[employee.employmentType] ?? employee.employmentType}</dd>
            </div>
            <div className="detail-row">
              <dt>Employment status</dt>
              <dd>{EMPLOYEE_STATUS_LABELS[employee.status] ?? employee.status}</dd>
            </div>
            <div className="detail-row">
              <dt>Joined</dt>
              <dd>{hireDate}</dd>
            </div>
            <div className="detail-row">
              <dt>Manager</dt>
              <dd>
                {employee.manager
                  ? `${employee.manager.firstName} ${employee.manager.lastName}`
                  : "Not assigned"}
                {employee.manager?.email ? (
                  <span className="tiny muted" style={{ display: "block", fontWeight: 500 }}>
                    {employee.manager.email}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="detail-row">
              <dt>Location time zone</dt>
              <dd>{locationTimezone}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="card" aria-labelledby="personal-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="personal-heading">
              My details
            </h2>
            <p className="card-subtitle">These fields are yours to keep up to date</p>
          </div>
        </div>
        <div className="card-body stack">
          <dl className="detail-list">
            <div className="detail-row">
              <dt>Sign-in email</dt>
              <dd>{session.user.email}</dd>
            </div>
          </dl>
          <ProfileForm
            phone={employee.phone}
            email={employee.email}
            displayTimezone={employee.displayTimezone}
            locationTimezone={locationTimezone}
          />
        </div>
      </section>

      <section className="card" aria-labelledby="photo-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="photo-heading">
              Profile photo
            </h2>
            <p className="card-subtitle">Initials are shown until photo storage is enabled</p>
          </div>
        </div>
        <div className="card-body">
          <div className="alert">
            <InfoIcon />
            <span>
              This deployment has no file storage configured, so profile photos cannot be uploaded yet. Your initials
              avatar is used across the app.
            </span>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="restricted-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="restricted-heading">
              Restricted fields
            </h2>
            <p className="card-subtitle">Managed by your organization</p>
          </div>
        </div>
        <div className="card-body">
          <div className="alert">
            <InfoIcon />
            <span>
              Employment status, position, department, location assignments, permissions and compensation can only be
              changed by an authorized administrator. Contact your manager if something here is wrong.
            </span>
          </div>
          <div className="row wrap" style={{ marginTop: 12, gap: 8 }}>
            <span className="badge">Status · {EMPLOYEE_STATUS_LABELS[employee.status] ?? employee.status}</span>
            <span className="badge">Position · {employee.position?.name ?? "—"}</span>
            <span className="badge">
              <MapPinIcon style={{ width: 12, height: 12 }} />
              {employee.primaryLocation?.name ?? "No location"}
            </span>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="session-heading">
        <div className="card-body row-between wrap">
          <div>
            <p className="card-title" id="session-heading">
              Session
            </p>
            <p className="card-subtitle">Signed in as {session.user.email}</p>
          </div>
          <LogoutButton />
        </div>
      </section>
    </div>
  );
}
