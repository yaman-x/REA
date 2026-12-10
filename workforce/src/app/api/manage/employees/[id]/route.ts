import { notFound, jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { updateEmployee } from "@/lib/employee-service";
import { prisma } from "@/lib/db";

const DETAIL_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  employmentType: true,
  status: true,
  hireDate: true,
  displayTimezone: true,
  primaryLocation: { select: { id: true, name: true, timezone: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  manager: { select: { id: true, firstName: true, lastName: true } },
  user: { select: { id: true, email: true, role: true } },
  locations: { select: { locationId: true, isPrimary: true } },
  availability: true,
  availabilityExceptions: { orderBy: { date: "asc" as const } },
} as const;

/** One employee, resolved by id and organization. */
export const GET = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const employee = await prisma.employee.findFirst({
      where: { id, organizationId: session.employee.organizationId },
      select: DETAIL_SELECT,
    });
    if (!employee) {
      notFound("That employee could not be found.");
    }
    return jsonOk(employee);
  },
);

/** Edit an employee. A foreign id returns 404 and changes nothing. */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const employee = await updateEmployee({
      organizationId: session.employee.organizationId,
      employeeId: id,
      body,
    });
    return jsonOk({ ...employee, message: "Employee updated." });
  },
);
