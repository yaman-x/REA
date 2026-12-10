import { jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { getNotifications } from "@/lib/queries";
import { isISODate } from "@/lib/time";

/** The caller's own notifications, paginated and filterable. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const url = new URL(request.url);
  const page = Math.max(1, Math.min(200, Number(url.searchParams.get("page") ?? "1") || 1));
  const type = url.searchParams.get("type") ?? undefined;
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  const data = await getNotifications(session, {
    filter: url.searchParams.get("filter") === "unread" ? "unread" : "all",
    page,
    perPage: 15,
    type: type && type !== "ALL" ? type : undefined,
    from: from && isISODate(from) ? from : undefined,
    to: to && isISODate(to) ? to : undefined,
  });

  return jsonOk({
    unread: data.unread,
    total: data.total,
    page: data.page,
    pageCount: data.pageCount,
    rows: data.rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      href: row.href,
      readAt: row.readAt,
      createdAt: row.createdAt,
      deliveryStatus: row.deliveryStatus,
    })),
  });
});
