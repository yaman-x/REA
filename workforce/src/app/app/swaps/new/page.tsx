import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/EmptyState";
import { SwapRequestForm } from "@/components/SwapRequestForm";
import { SwapIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { getSwapCreateData } from "@/lib/queries";
import { formatISODateLong, formatShiftRange } from "@/lib/time";

export const metadata: Metadata = { title: "Request a Shift Swap" };

export default async function NewSwapPage({
  searchParams,
}: {
  searchParams: Promise<{ shiftId?: string }>;
}) {
  const session = await requireEmployee("/app/swaps");
  const params = await searchParams;
  if (!params.shiftId) notFound();

  const data = await getSwapCreateData(session, params.shiftId);
  if (!data) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Request a shift swap</h1>
            <p className="page-subtitle">That shift cannot be offered right now.</p>
          </div>
        </div>
        <div className="card">
          <EmptyState
            icon={<SwapIcon />}
            title="Shift not available"
            text="The shift may be cancelled, finished, unpublished or already part of another open request."
          />
          <div className="card-body" style={{ paddingTop: 0 }}>
            <Link href="/app/swaps" className="button button-secondary">
              Back to shift swaps
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const shift = data.shift;
  const colleagues = data.colleagues.map((row) => ({
    id: row.id,
    name: row.name,
    positionName: row.positionName,
    locationName: row.locationName,
    exchangeShifts: row.exchangeShifts.map((exchange) => ({
      id: exchange.id,
      businessDate: exchange.businessDate,
      startAt: exchange.startAt.toISOString(),
      endAt: exchange.endAt.toISOString(),
      timezone: exchange.timezone,
      locationName: exchange.location.name,
    })),
  }));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Request a shift swap</h1>
          <p className="page-subtitle">
            {formatISODateLong(shift.businessDate)} ·{" "}
            {formatShiftRange(shift.startAt, shift.endAt, shift.timezone, shift.businessDate)}
          </p>
        </div>
        <Link href="/app/swaps" className="button button-secondary button-sm">
          Cancel
        </Link>
      </div>

      <SwapRequestForm
        shift={{
          id: shift.id,
          businessDate: shift.businessDate,
          startAt: shift.startAt.toISOString(),
          endAt: shift.endAt.toISOString(),
          timezone: shift.timezone,
          locationName: shift.location.name,
          positionName: shift.position?.name ?? null,
          departmentName: shift.department?.name ?? null,
        }}
        colleagues={colleagues}
        dateLabel={formatISODateLong(shift.businessDate)}
        timeLabel={formatShiftRange(shift.startAt, shift.endAt, shift.timezone, shift.businessDate)}
      />
    </div>
  );
}
