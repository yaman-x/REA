import { assert, jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";

export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;

    const existing = await prisma.availabilityException.findFirst({
      where: { id, employeeId: session.employee.id },
      select: { id: true },
    });

    assert(existing, 404, "That exception could not be found.", "not_found");

    await prisma.availabilityException.delete({ where: { id: existing.id } });
    return jsonOk({ deleted: true });
  },
);
