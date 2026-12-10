import {
  assert,
  assertISODate,
  jsonOk,
  readJsonObject,
  requireApiEmployee,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { prisma } from "@/lib/db";
import { compareISODate, daysBetweenISO } from "@/lib/time";

export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);

  const date = body.date;
  assertISODate(date, "Choose a valid date.");
  assert(
    compareISODate(date, session.today) >= 0,
    400,
    "Exceptions can only be added for today or a future date.",
    "validation_failed",
  );
  assert(
    daysBetweenISO(session.today, date) <= 365,
    400,
    "Exceptions can be added at most a year ahead.",
    "validation_failed",
  );

  const isAvailable = body.isAvailable === true;
  const startMinute = body.startMinute == null ? null : Number(body.startMinute);
  const endMinute = body.endMinute == null ? null : Number(body.endMinute);

  if (isAvailable && startMinute !== null && endMinute !== null) {
    assert(
      Number.isInteger(startMinute) && Number.isInteger(endMinute) && startMinute < endMinute,
      400,
      "End time must be after the start time.",
      "validation_failed",
    );
  }

  const note =
    body.note == null || body.note === "" ? null : requireString(body.note, "Note", { max: 200 });

  const saved = await prisma.availabilityException.upsert({
    where: { employeeId_date: { employeeId: session.employee.id, date } },
    create: {
      employeeId: session.employee.id,
      date,
      isAvailable,
      startMinute: isAvailable ? startMinute : null,
      endMinute: isAvailable ? endMinute : null,
      note,
    },
    update: {
      isAvailable,
      startMinute: isAvailable ? startMinute : null,
      endMinute: isAvailable ? endMinute : null,
      note,
    },
  });

  return jsonOk({ id: saved.id, date: saved.date }, 201);
});
