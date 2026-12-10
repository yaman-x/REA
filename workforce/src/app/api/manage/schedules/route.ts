import { ApiError, assertISODate, jsonOk, readJsonObject, requireApiManager, requireString, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { startOfWeekISO } from "@/lib/time";

/** Manager list of schedules for the organization, newest week first. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const locationId = url.searchParams.get("locationId");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  const schedules = await prisma.schedule.findMany({
    where: {
      organizationId: session.employee.organizationId,
      ...(locationId ? { locationId } : {}),
      ...(from || to
        ? {
            weekStart: {
              ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
              ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    },
    select: {
      id: true,
      weekStart: true,
      status: true,
      publishedAt: true,
      location: { select: { id: true, name: true, timezone: true } },
      _count: { select: { shifts: true } },
    },
    orderBy: { weekStart: "desc" },
    take: 60,
  });

  return jsonOk({ schedules });
});

/** Create a draft schedule for one location and week (Monday). */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const organizationId = session.employee.organizationId;
  const locationId = requireString(body.locationId, "Location", { max: 100 });
  const weekStartInput = body.weekStart ?? body.weekStartDate;
  assertISODate(weekStartInput, "Week start must be YYYY-MM-DD.");

  const location = await prisma.location.findFirst({
    where: { id: locationId, organizationId },
    select: { id: true, name: true },
  });
  if (!location) throw new ApiError(404, "That location could not be found.", "not_found");

  const weekStart = startOfWeekISO(weekStartInput);
  try {
    const schedule = await prisma.schedule.create({
      data: {
        organizationId,
        locationId: location.id,
        weekStart: new Date(`${weekStart}T00:00:00.000Z`),
        status: "DRAFT",
      },
      select: {
        id: true,
        weekStart: true,
        status: true,
        publishedAt: true,
        location: { select: { id: true, name: true, timezone: true } },
      },
    });
    return jsonOk({ ...schedule, message: "Draft schedule created." }, 201);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code: string }).code === "P2002") {
      throw new ApiError(409, "That location already has a schedule for this week.", "duplicate_schedule");
    }
    throw error;
  }
});
