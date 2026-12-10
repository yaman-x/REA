import { jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";

export const POST = withErrorHandling(async () => {
  const session = await requireApiEmployee();

  const result = await prisma.notification.updateMany({
    where: {
      employeeId: session.employee.id,
      organizationId: session.employee.organizationId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  return jsonOk({ updated: result.count });
});
