import type { ReactNode } from "react";

import { requireManager } from "@/lib/auth";

/**
 * Every page below /app/manage requires a MANAGER or ADMIN session. Employees
 * are redirected to their own dashboard before any manager data is loaded.
 */
export default async function ManagerLayout({ children }: { children: ReactNode }) {
  await requireManager("/app/manage");
  return <>{children}</>;
}
