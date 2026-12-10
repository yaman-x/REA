import {
  assert,
  assertExists,
  assertISODate,
  jsonOk,
  readJsonObject,
  requireApiEmployee,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { prisma } from "@/lib/db";
import { NOTIFICATION_TYPES, TIME_OFF_EVENTS, TIME_OFF_NOTE_MAX, TIME_OFF_STATUSES } from "@/lib/domain";
import { notifyManagers, processNotificationQueue } from "@/lib/notifications";
import { compareISODate, daysBetweenISO } from "@/lib/time";

export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);

  const typeId = requireString(body.typeId, "Request type", { max: 60 });
  const startDate = body.startDate;
  const endDate = body.endDate;

  assertISODate(startDate, "Choose a valid start date.");
  assertISODate(endDate, "Choose a valid end date.");
  assert(
    compareISODate(startDate, endDate) <= 0,
    400,
    "The end date must be on or after the start date.",
    "validation_failed",
  );
  assert(
    daysBetweenISO(startDate, endDate) <= 60,
    400,
    "A single request can cover at most 60 days.",
    "validation_failed",
  );
  assert(
    compareISODate(endDate, session.today) >= 0,
    400,
    "Time-off requests cannot end in the past.",
    "validation_failed",
  );

  const note = body.note == null || body.note === "" ? null : requireString(body.note, "Note", { max: TIME_OFF_NOTE_MAX });

  const type = await prisma.timeOffType.findFirst({
    where: { id: typeId, organizationId: session.employee.organizationId },
  });
  assertExists(type, 400, "That request type is not available.", "invalid_type");

  const overlap = await prisma.timeOffRequest.findFirst({
    where: {
      employeeId: session.employee.id,
      status: { in: [TIME_OFF_STATUSES.PENDING, TIME_OFF_STATUSES.APPROVED] },
      startDate: { lte: endDate },
      endDate: { gte: startDate },
    },
    select: { id: true, startDate: true, endDate: true, status: true },
  });

  if (overlap) {
    assert(
      false,
      409,
      `You already have a ${overlap.status.toLowerCase()} request covering ${overlap.startDate} – ${overlap.endDate}.`,
      "overlapping_request",
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const record = await tx.timeOffRequest.create({
      data: {
      organizationId: session.employee.organizationId,
      employeeId: session.employee.id,
      typeId: type.id,
      startDate,
      endDate,
      note,
      status: TIME_OFF_STATUSES.PENDING,
      events: {
        create: {
          action: TIME_OFF_EVENTS.SUBMITTED,
          actorName: `${session.employee.firstName} ${session.employee.lastName}`.trim(),
          actorRole: session.user.role,
          note,
        },
      },
    },
      include: { type: { select: { name: true } } },
    });

    await notifyManagers(tx, session.employee.organizationId, {
      type: NOTIFICATION_TYPES.TIME_OFF_SUBMITTED,
      title: "New time-off request",
      body: `${session.employee.firstName} ${session.employee.lastName} requested ${type.name} for ${startDate}${
        startDate === endDate ? "" : ` – ${endDate}`
      }.`,
      href: "/app/manage/time-off",
      relatedEntityType: "TIME_OFF",
      relatedEntityId: record.id,
      version: "submitted",
    });

    return record;
  });

  await processNotificationQueue({ limit: 20 });

  return jsonOk(
    {
      id: created.id,
      status: created.status,
      typeName: created.type.name,
      startDate: created.startDate,
      endDate: created.endDate,
    },
    201,
  );
});
