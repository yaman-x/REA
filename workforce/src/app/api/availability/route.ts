import { ApiError, assert, jsonOk, readJsonObject, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";

type DayPayload = {
  dayOfWeek: number;
  isAvailable: boolean;
  startMinute: number | null;
  endMinute: number | null;
};

function invalid(message: string): never {
  throw new ApiError(400, message, "validation_failed");
}

function parseDay(value: unknown): DayPayload {
  if (!value || typeof value !== "object") invalid("Invalid availability entry.");
  const entry = value as Record<string, unknown>;

  const dayOfWeek = entry.dayOfWeek;
  if (typeof dayOfWeek !== "number" || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    invalid("Invalid day of week.");
  }

  const isAvailable = entry.isAvailable === true;
  const startMinute = entry.startMinute == null ? null : Number(entry.startMinute);
  const endMinute = entry.endMinute == null ? null : Number(entry.endMinute);

  if (isAvailable) {
    if (startMinute === null || endMinute === null) {
      invalid("Available days need a start and end time.");
    }
    if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute >= 1440) {
      invalid("Start time is invalid.");
    }
    if (!Number.isInteger(endMinute) || endMinute <= 0 || endMinute > 1440) {
      invalid("End time is invalid.");
    }
    if (startMinute >= endMinute) {
      invalid("End time must be after the start time.");
    }
  }

  return {
    dayOfWeek,
    isAvailable,
    startMinute: isAvailable ? startMinute : null,
    endMinute: isAvailable ? endMinute : null,
  };
}

export const PUT = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);

  assert(Array.isArray(body.days), 400, "Expected a list of availability days.", "validation_failed");
  const rawDays = body.days as unknown[];
  assert(rawDays.length === 7, 400, "Availability must cover all seven days.", "validation_failed");

  const days = rawDays.map(parseDay);
  assert(
    new Set(days.map((day) => day.dayOfWeek)).size === 7,
    400,
    "Each day of the week must appear once.",
    "validation_failed",
  );

  await prisma.$transaction([
    prisma.availability.deleteMany({ where: { employeeId: session.employee.id } }),
    prisma.availability.createMany({
      data: days.map((day) => ({
        employeeId: session.employee.id,
        dayOfWeek: day.dayOfWeek,
        isAvailable: day.isAvailable,
        startMinute: day.startMinute,
        endMinute: day.endMinute,
      })),
    }),
  ]);

  return jsonOk({
    saved: true,
    days: days.length,
    message: "Availability saved. Your manager will see it the next time schedules are built.",
  });
});
