import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { createEmployee, listEmployees } from "@/lib/employee-service";

/** Manager list of the organization's employees with filters and paging. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") ?? "1");
  const perPage = Number(url.searchParams.get("perPage") ?? "50");
  const data = await listEmployees(session.employee.organizationId, {
    status: url.searchParams.get("status") ?? undefined,
    locationId: url.searchParams.get("locationId") ?? undefined,
    departmentId: url.searchParams.get("departmentId") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    page: Number.isFinite(page) ? page : 1,
    perPage: Number.isFinite(perPage) ? perPage : 50,
  });
  return jsonOk(data);
});

/** Create an employee. New accounts are opt-in and never created silently. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const result = await createEmployee({
    organizationId: session.employee.organizationId,
    body,
  });
  return jsonOk(
    {
      ...result.employee,
      loginCreated: result.loginCreated,
      message: result.loginCreated
        ? "Employee created with a sign-in account."
        : "Employee created.",
    },
    201,
  );
});
