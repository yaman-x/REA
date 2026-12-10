import { assert, jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";

export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;

    const notification = await prisma.notification.findFirst({
      where: { id, employeeId: session.employee.id },
      select: { id: true, readAt: true },
    });

    assert(notification, 404, "That notification could not be found.", "not_found");

    if (!notification.readAt) {
      await prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } });
    }

    return jsonOk({ id: notification.id, read: true });
  },
);
